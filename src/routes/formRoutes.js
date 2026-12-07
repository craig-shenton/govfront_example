import { randomUUID } from 'node:crypto';
import express from 'express';
import { requireCsrfToken, requirePermission } from '../auth/access.js';
import { formModules, getAnswerSections, renderFormStep } from '../collections/formModules.js';

const requireContributor = requirePermission('canSubmit');

function draftKey(collectionId) {
  return `collection:${collectionId}`;
}

function findDraft(req) {
  const { collectionId, workspaceId } = req.access.scope;
  const draft = req.session.collectionDrafts?.[draftKey(collectionId)];
  return draft?.ownerAccountId === req.access.account.id && draft.workspaceId === workspaceId
    ? draft
    : null;
}

function startDraft(req, version) {
  const { collectionId, workspaceId } = req.access.scope;
  const draft = {
    ownerAccountId: req.access.account.id,
    workspaceId,
    versionId: version.id,
    submissionKey: randomUUID(),
    answers: {}
  };
  req.session.collectionDrafts ??= {};
  req.session.collectionDrafts[draftKey(collectionId)] = draft;
  return draft;
}

function pathsFor(base) {
  return {
    start: base || '/',
    step: key => `${base}/questions/${key}`,
    review: `${base}/check-your-answers`,
    receipt: reference => `${base}/confirmation/${encodeURIComponent(reference)}`,
    submissions: `${base}/submissions`
  };
}

function renderError(res, status, heading, message) {
  return res.status(status).render('error.njk', { pageTitle: heading, heading, message });
}

function missingCollection(res) {
  return renderError(res, 404, 'Collection not found', 'There is no published form available for this collection.');
}

function staleForm(res) {
  return renderError(res, 409, 'The form has changed', 'Return to the collection start page and open the form again.');
}

function firstIncomplete(version, draft) {
  return version.modules.find(key => !draft || !Object.hasOwn(draft.answers, key));
}

function legacySubmissionData(answers) {
  const main = answers['submission-details'] || answers['disruption-details'];
  return {
    fullName: '',
    email: '',
    contactPreference: '',
    category: '',
    eventDate: '',
    summary: '',
    ...answers['personal-details'],
    ...main,
    ...answers.preferences
  };
}

export function createFormRoutes(db) {
  const router = express.Router();
  router.use(['/questions', '/check-your-answers', '/confirmation'], requireContributor);

  function getCollection(req) {
    const { collectionId, workspaceId } = req.access.scope;
    return db.getCollection(collectionId, workspaceId);
  }

  function getVersion(req, versionId) {
    const { collectionId, workspaceId } = req.access.scope;
    return db.getCollectionVersion(collectionId, versionId, workspaceId);
  }

  function showStart(req, res, next) {
    const paths = pathsFor(req.baseUrl);
    const { account, permissions } = req.access;

    if (req.baseUrl && !permissions.canSubmit && !permissions.canReview) {
      return requireContributor(req, res, next);
    }

    // Anonymous visitors see generic copy, not editable metadata from the local workspace.
    const collection = account && (permissions.canSubmit || permissions.canReview) ? getCollection(req) : null;
    if (req.baseUrl && !collection?.published) return missingCollection(res);

    const draft = permissions.canSubmit ? findDraft(req) : null;
    const draftVersion = draft ? getVersion(req, draft.versionId) : null;
    const version = draftVersion || collection?.published;
    const firstModule = version?.modules[0];
    const formHref = draftVersion
      ? paths.review
      : firstModule && !collection.archivedAt ? paths.step(firstModule) : '';
    const moduleTitles = (version?.modules || [])
      .filter(key => Object.hasOwn(formModules, key))
      .map(key => formModules[key].title);

    return res.render('start.njk', {
      pageTitle: 'Start',
      currentSection: 'form',
      version,
      moduleTitles,
      formHref,
      hasDraft: Boolean(draftVersion),
      archived: Boolean(collection?.archivedAt),
      submissionsHref: paths.submissions
    });
  }

  router.get(['/', '/start'], showStart);

  function loadJourney(req, res, next) {
    const collection = getCollection(req);
    if (!collection?.published) return missingCollection(res);

    const draft = findDraft(req);
    if (collection.archivedAt && !draft) {
      return renderError(res, 410, 'This collection is closed', 'This collection no longer accepts new reports.');
    }
    const version = draft ? getVersion(req, draft.versionId) : collection.published;
    if (!version) return staleForm(res);
    if (!version.modules.length || version.modules.some(key => !Object.hasOwn(formModules, key))) {
      return next(new Error('Published collection has invalid form modules'));
    }

    req.journey = { version, draft };
    return next();
  }

  function checkPostedVersion(req, res, next) {
    const posted = req.body?.collectionVersion;
    // Legacy requests may omit this field. Values sent by a rendered form must still match its version.
    if (posted !== undefined && posted !== String(req.journey.version.number)) return staleForm(res);
    return next();
  }

  function loadStep(req, res, next) {
    const moduleKey = req.params.moduleKey;
    const paths = pathsFor(req.baseUrl);
    const { version, draft } = req.journey;
    const index = version.modules.indexOf(moduleKey);
    if (index < 0) {
      return renderError(res, 404, 'Question not found', 'This question is not part of this version of the collection.');
    }
    const missingEarlier = version.modules.slice(0, index).find(key => !draft || !Object.hasOwn(draft.answers, key));
    if (missingEarlier) return res.redirect(paths.step(missingEarlier));

    const returnTarget = req.method === 'POST' ? req.body?.returnTo : req.query.returnTo;
    const returnTo = returnTarget === 'check-your-answers' ? returnTarget : '';
    req.moduleStep = { moduleKey, index, paths, returnTo };
    req.journey.draft = draft || startDraft(req, version);
    return next();
  }

  function showStep(req, res, result) {
    const { moduleKey, index, paths, returnTo } = req.moduleStep;
    const { draft, version } = req.journey;
    const previous = index > 0 ? paths.step(version.modules[index - 1]) : paths.start;
    return renderFormStep(res, {
      ...result,
      moduleKey,
      position: index + 1,
      total: version.modules.length,
      collectionTitle: version.title,
      versionNumber: version.number,
      formAction: paths.step(moduleKey),
      backLinkHref: returnTo ? paths.review : previous,
      returnTo,
      values: result?.values || draft.answers[moduleKey]
    });
  }

  router.get('/questions/:moduleKey', loadJourney, loadStep, (req, res) => showStep(req, res));
  router.post('/questions/:moduleKey', requireCsrfToken, loadJourney, checkPostedVersion, loadStep, (req, res) => {
    const { moduleKey, index, paths, returnTo } = req.moduleStep;
    const { draft, version } = req.journey;
    const result = formModules[moduleKey].validate(req.body);
    if (!result.isValid) return showStep(req, res.status(400), result);

    draft.answers[moduleKey] = result.values;
    const nextKey = version.modules[index + 1];
    return res.redirect(returnTo || !nextKey ? paths.review : paths.step(nextKey));
  });

  router.get('/check-your-answers', loadJourney, (req, res) => {
    const paths = pathsFor(req.baseUrl);
    const { version, draft } = req.journey;
    const missing = firstIncomplete(version, draft);
    if (missing) return res.redirect(paths.step(missing));

    const sections = getAnswerSections(version, draft.answers).map(section => ({
      ...section,
      changeHref: `${paths.step(section.moduleKey)}?returnTo=check-your-answers`
    }));

    return res.render('check-your-answers.njk', {
      pageTitle: 'Check your answers',
      currentSection: 'form',
      backLinkHref: paths.step(version.modules.at(-1)),
      formAction: paths.review,
      version,
      sections
    });
  });

  router.post('/check-your-answers', requireCsrfToken, loadJourney, checkPostedVersion, (req, res) => {
    const paths = pathsFor(req.baseUrl);
    const { version, draft } = req.journey;
    const missing = firstIncomplete(version, draft);
    if (missing) return res.redirect(paths.step(missing));

    const submission = db.createSubmission(legacySubmissionData(draft.answers), {
      ...req.access.scope,
      ownerAccountId: req.access.account.id,
      collectionVersionId: version.id,
      answers: draft.answers,
      submissionKey: draft.submissionKey
    });

    delete req.session.collectionDrafts[draftKey(req.access.scope.collectionId)];
    return res.redirect(paths.receipt(submission.reference));
  });

  router.get('/confirmation/:reference', (req, res) => {
    const submission = db.getSubmissionByReference(req.params.reference, {
      ...req.access.scope,
      ownerAccountId: req.access.account.id
    });
    if (!submission) {
      return renderError(res, 404, 'Submission not found', 'We could not find a submission matching that reference number.');
    }
    const paths = pathsFor(req.baseUrl);
    const version = getVersion(req, submission.collectionVersionId);

    return res.render('confirmation.njk', {
      pageTitle: 'Submission complete',
      currentSection: 'form',
      submission,
      version,
      startHref: paths.start,
      submissionsHref: paths.submissions,
      archived: Boolean(getCollection(req)?.archivedAt)
    });
  });

  return router;
}
