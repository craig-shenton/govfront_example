import express from 'express';
import { requireCsrfToken, requirePermission } from '../auth/access.js';
import { formModules, renderFormStep } from '../collections/formModules.js';
import { formatTimestamp } from '../constants/formOptions.js';
import { DEFAULT_COLLECTION_ID } from '../db/database.js';

const editorBase = '/manage/collections';

const availableRoles = [
  { key: 'contributor', label: 'Submit reports' },
  { key: 'reviewer', label: 'View and filter submissions' },
  { key: 'exporter', label: 'Export submissions', hint: 'Also requires permission to view submissions.' },
  { key: 'submission-manager', label: 'Delete submissions', hint: 'Also requires permission to view submissions.' },
  { key: 'collection-admin', label: 'Manage this collection', hint: 'Edit, publish, archive and manage access.' }
];

const roleLabels = Object.fromEntries(availableRoles.map(({ key, label }) => [key, label]));
const auditLabels = { published: 'Version published', archived: 'Collection archived', 'access-changed': 'Access changed' };

function pathFor(collectionId) {
  return `${editorBase}/${encodeURIComponent(collectionId)}`;
}

function blankDraft() {
  return { title: '', description: '', modules: [] };
}

function activeVersion(collection) {
  return collection.draft ?? collection.published;
}

function fieldsAsArray(value) {
  if (value === undefined) return [];
  return Array.isArray(value) ? value : [value];
}

function knownUniqueKeys(keys, registry) {
  return keys.every(key => typeof key === 'string' && Object.hasOwn(registry, key)) &&
    new Set(keys).size === keys.length;
}

function describeModules(keys) {
  return keys.map(key => ({ key, title: formModules[key].title, description: formModules[key].description }));
}

function validateMetadata(values) {
  const errors = {};
  if (!values.title) errors.title = 'Enter a collection name';
  else if (values.title.length > 120) errors.title = 'Collection name must be 120 characters or fewer';
  if (values.description.length > 1000) errors.description = 'Description must be 1,000 characters or fewer';
  if (values.modules.length === 0) errors.moduleKey = 'Add at least one module';
  return errors;
}

function updateModuleOrder(modules, action, moduleKey) {
  if (action === 'add') {
    if (typeof moduleKey !== 'string' || !Object.hasOwn(formModules, moduleKey) || modules.includes(moduleKey)) {
      return 'Choose a module to add';
    }
    modules.push(moduleKey);
    return null;
  }

  const movement = /^(up|down|remove):(.+)$/.exec(action);
  if (!movement) return 'Choose a valid module action';
  const [, direction, key] = movement;
  const index = modules.indexOf(key);
  if (index === -1) return 'Choose a module in this collection';
  if (direction === 'remove') {
    modules.splice(index, 1);
    return null;
  }

  const target = index + (direction === 'up' ? -1 : 1);
  if (target < 0 || target >= modules.length) return 'Choose a valid position for this module';
  [modules[index], modules[target]] = [modules[target], modules[index]];
  return null;
}

function expectVersion(body) {
  if (body.versionId === undefined && body.revision === undefined) return undefined;
  if (![body.versionId, body.revision].every(value => typeof value === 'string' && /^\d+$/.test(value))) return null;
  const id = Number(body.versionId);
  const revision = Number(body.revision);
  return Number.isSafeInteger(id) && id > 0 && Number.isSafeInteger(revision) ? { id, revision } : null;
}

function errorPage(res, status, heading, message, backLinkHref = editorBase) {
  return res.status(status).render('error.njk', {
    pageTitle: heading,
    heading,
    message,
    backLinkHref,
    currentSection: 'manage-collections'
  });
}

function redirectWithNotice(req, res, path, message) {
  req.session.collectionEditorNotice = { path, message };
  return res.redirect(path);
}

function takeNotice(req, path) {
  const notice = req.session.collectionEditorNotice;
  if (notice?.path !== path) return null;
  delete req.session.collectionEditorNotice;
  return notice.message;
}

export function createCollectionEditorRoutes(db) {
  const router = express.Router();

  router.use(requirePermission('canManageCollections'));
  router.use((req, res, next) => req.method === 'POST' ? requireCsrfToken(req, res, next) : next());

  function actor(req) {
    return req.access.account.id;
  }

  function workspace(req) {
    return req.access.scope.workspaceId;
  }

  function render(req, res, name, locals) {
    res.locals.currentSection = 'manage-collections';
    return res.render(`collections/editor/${name}.njk`, {
      editorBase,
      editorPath: req.collection ? pathFor(req.collection.id) : editorBase,
      ...locals
    });
  }

  router.param('collectionId', (req, res, next, collectionId) => {
    const collection = db.getCollection(collectionId, workspace(req));
    if (!collection) {
      return errorPage(res, 404, 'Collection not found', 'This collection is not available in your workspace.');
    }
    if (!db.getCollectionRoles(actor(req), collection.id, workspace(req)).includes('collection-admin')) {
      return errorPage(res, 403, 'Access denied', 'You do not have permission to manage this collection.');
    }
    req.collection = collection;
    return next();
  });

  router.get('/', (req, res) => {
    const collections = db.listCollections(workspace(req))
      .filter(({ id }) => db.getCollectionRoles(actor(req), id, workspace(req)).includes('collection-admin'))
      .map(collection => ({
        ...collection,
        title: activeVersion(collection)?.title ?? 'Untitled collection',
        url: pathFor(collection.id)
      }));
    return render(req, res, 'index', { pageTitle: 'Manage collections', collections });
  });

  function renderDraft(req, res, values, errors = {}, source = req.collection && activeVersion(req.collection)) {
    const collection = req.collection;
    const editorPath = collection ? pathFor(collection.id) : editorBase;
    return render(req, res, 'edit', {
      pageTitle: collection ? (collection.archivedAt ? 'Archived collection' : 'Edit collection') : 'Create a collection',
      backLinkHref: editorBase,
      collection,
      source,
      notice: collection ? takeNotice(req, editorPath) : null,
      values,
      fieldErrors: errors,
      errorSummary: Object.entries(errors).map(([field, text]) => ({ href: `#${field}`, text })),
      selectedModules: describeModules(values.modules),
      availableModules: [
        { value: '', text: 'Choose a module' },
        ...Object.entries(formModules)
          .filter(([key]) => !values.modules.includes(key))
          .map(([key, module]) => ({ value: key, text: module.title }))
      ],
      audit: collection ? db.listCollectionAudit(collection.id, workspace(req)).map(entry => ({
        ...entry,
        label: auditLabels[entry.action] ?? entry.action,
        time: formatTimestamp(entry.createdAt)
      })) : []
    });
  }

  router.get('/new', requirePermission('canCreateCollections'), (req, res) => renderDraft(req, res, blankDraft()));
  router.get('/:collectionId', (req, res) => renderDraft(req, res, activeVersion(req.collection) ?? blankDraft()));

  function processDraft(req, res) {
    const collection = req.collection;
    const editorPath = collection ? pathFor(collection.id) : editorBase;
    if (collection?.archivedAt) {
      return errorPage(res, 409, 'Collection is archived', 'Archived collections cannot be edited.', editorPath);
    }

    const body = req.body ?? {};
    const token = expectVersion(body);
    if (collection && token === null) {
      return errorPage(res, 400, 'Invalid draft version', 'Open the collection editor and try again.', editorPath);
    }
    const source = token ?? (collection && activeVersion(collection));
    const modules = fieldsAsArray(body.modules);
    const values = {
      title: typeof body.title === 'string' ? body.title.trim() : '',
      description: typeof body.description === 'string' ? body.description.trim() : '',
      modules: [...new Set(modules.filter(key => typeof key === 'string' && Object.hasOwn(formModules, key)))]
    };
    if (!knownUniqueKeys(modules, formModules)) {
      return renderDraft(req, res.status(400), values, { moduleKey: 'Use each available module no more than once' }, source);
    }

    const action = body.action ?? 'save';
    if (action !== 'save') {
      const error = typeof action === 'string'
        ? updateModuleOrder(values.modules, action, body.moduleKey)
        : 'Choose a valid module action';
      if (error) return renderDraft(req, res.status(400), values, { moduleKey: error }, source);
      return renderDraft(req, res, values, {}, source);
    }

    const errors = validateMetadata(values);
    if (Object.keys(errors).length) return renderDraft(req, res.status(400), values, errors, source);
    const saved = collection
      ? db.saveCollectionDraft(collection.id, workspace(req), {
        ...values,
        expectedVersionId: source?.id,
        expectedRevision: source?.revision
      }, actor(req))
      : db.createCollection(workspace(req), values, actor(req));
    if (!saved) {
      return errorPage(res, 409, 'Draft has changed', 'Open the collection to review the latest draft before saving again.', editorPath);
    }
    return redirectWithNotice(req, res, pathFor(saved.id), collection ? 'Draft saved' : 'Collection created');
  }

  router.post('/', requirePermission('canCreateCollections'), processDraft);
  router.post('/:collectionId/draft', processDraft);

  router.get('/:collectionId/preview', (req, res) => {
    const version = activeVersion(req.collection);
    const editorPath = pathFor(req.collection.id);
    return render(req, res, 'preview', {
      pageTitle: 'Preview collection',
      backLinkHref: editorPath,
      collection: req.collection,
      version,
      modules: describeModules(version.modules)
    });
  });

  router.get('/:collectionId/preview/:moduleKey', (req, res) => {
    const version = activeVersion(req.collection);
    const position = version.modules.indexOf(req.params.moduleKey);
    const previewPath = `${pathFor(req.collection.id)}/preview`;
    if (position === -1) return errorPage(res, 404, 'Module not found', 'This module is not in the saved version.', previewPath);
    const nextModule = version.modules[position + 1];
    res.locals.currentSection = 'manage-collections';
    return renderFormStep(res, {
      moduleKey: req.params.moduleKey,
      position: position + 1,
      total: version.modules.length,
      collectionTitle: version.title,
      versionNumber: req.collection.draft ? undefined : version.number,
      preview: true,
      backLinkHref: previewPath,
      previewNextHref: nextModule ? `${previewPath}/${encodeURIComponent(nextModule)}` : null
    });
  });

  router.post('/:collectionId/publish', (req, res) => {
    const { id, draft } = req.collection;
    const editorPath = pathFor(id);
    const token = expectVersion(req.body ?? {});
    if (token === null) return errorPage(res, 400, 'Invalid draft version', 'Open the collection preview and try again.', editorPath);
    if (!draft || req.collection.archivedAt || !db.publishCollection(id, workspace(req), actor(req), token ?? draft)) {
      return errorPage(res, 409, 'Draft could not be published', 'The collection may have changed or been archived. Review the current draft before trying again.', editorPath);
    }
    return redirectWithNotice(req, res, editorPath, `Version ${draft.number} published`);
  });

  router.get('/:collectionId/archive', (req, res) => render(req, res, 'archive', {
    pageTitle: 'Archive collection',
    backLinkHref: pathFor(req.collection.id),
    title: activeVersion(req.collection).title,
    archivedAt: req.collection.archivedAt
  }));

  router.post('/:collectionId/archive', (req, res) => {
    const editorPath = pathFor(req.collection.id);
    if (!db.archiveCollection(req.collection.id, workspace(req), actor(req))) {
      return errorPage(res, 409, 'Collection could not be archived', 'Review the collection before trying again.', editorPath);
    }
    return redirectWithNotice(req, res, editorPath, 'Collection archived');
  });

  router.get('/:collectionId/access', (req, res) => {
    const editorPath = pathFor(req.collection.id);
    const accessPath = `${editorPath}/access`;
    const accounts = db.listCollectionAccess(req.collection.id, workspace(req)).map(account => ({
      ...account,
      url: `${accessPath}/${encodeURIComponent(account.id)}`,
      permissions: account.roles.map(role => roleLabels[role] ?? role).join(', ')
    }));
    return render(req, res, 'access', {
      pageTitle: 'Manage collection access',
      backLinkHref: editorPath,
      notice: takeNotice(req, accessPath),
      title: activeVersion(req.collection).title,
      accounts
    });
  });

  router.param('accountId', (req, res, next, id) => {
    const accounts = db.listCollectionAccess(req.collection.id, workspace(req));
    req.targetAccount = accounts.find(account => account.id === id);
    if (!req.targetAccount) return errorPage(res, 404, 'Account not found', 'This account is not available for this collection.', `${pathFor(req.collection.id)}/access`);
    req.numberOfCollectionAdmins = accounts.filter(account => account.roles.includes('collection-admin')).length;
    return next();
  });

  function renderRoleForm(req, res, roles, error, previousRoles = req.targetAccount.roles.join(',')) {
    const accessPath = `${pathFor(req.collection.id)}/access`;
    return render(req, res, 'edit-access', {
      pageTitle: 'Change collection access',
      backLinkHref: accessPath,
      title: activeVersion(req.collection).title,
      account: req.targetAccount,
      formAction: `${accessPath}/${encodeURIComponent(req.targetAccount.id)}`,
      previousRoles,
      roleOptions: availableRoles.map(({ key, label, hint }) => ({
        value: key,
        text: label,
        hint: hint ? { text: hint } : undefined,
        checked: roles.includes(key)
      })),
      roleError: error,
      errorSummary: error ? [{ text: error, href: '#roles' }] : []
    });
  }

  router.get('/:collectionId/access/:accountId', (req, res) => renderRoleForm(req, res, req.targetAccount.roles));

  router.post('/:collectionId/access/:accountId', (req, res) => {
    const { collection, targetAccount } = req;
    const accessPath = `${pathFor(collection.id)}/access`;
    const body = req.body ?? {};
    const roles = fieldsAsArray(body.roles);
    const previousRoles = body.previousRoles;
    const expectedRoles = typeof previousRoles === 'string' ? (previousRoles ? previousRoles.split(',') : []) : undefined;
    if (previousRoles !== undefined && (!expectedRoles || !knownUniqueKeys(expectedRoles, roleLabels))) {
      return errorPage(res, 400, 'Invalid access form', 'Open the account access form and try again.', accessPath);
    }

    let error;
    if (!knownUniqueKeys(roles, roleLabels)) {
      error = 'Select permissions from the list';
    } else if (!roles.includes('reviewer') && (roles.includes('exporter') || roles.includes('submission-manager'))) {
      error = 'Give this account permission to view submissions before granting export or deletion';
    } else if (targetAccount.roles.includes('collection-admin') && !roles.includes('collection-admin')) {
      if (collection.id === DEFAULT_COLLECTION_ID && targetAccount.id === actor(req)) {
        error = 'You cannot remove your own administrator access to the first collection';
      } else if (req.numberOfCollectionAdmins < 2) {
        error = 'This collection needs at least one administrator';
      }
    }
    if (error) return renderRoleForm(req, res.status(400), roles, error, previousRoles);

    if (!db.setCollectionRoles(collection.id, workspace(req), targetAccount.id, roles, actor(req), expectedRoles)) {
      return errorPage(res, 409, 'Access could not be saved', 'The account permissions may have changed. Open the form and review them before trying again.', accessPath);
    }
    if (targetAccount.id === actor(req) && !roles.includes('collection-admin')) return res.redirect(editorBase);
    return redirectWithNotice(req, res, accessPath, `Access saved for ${targetAccount.id}`);
  });

  return router;
}
