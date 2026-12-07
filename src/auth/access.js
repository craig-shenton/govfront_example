import crypto from 'node:crypto';
import { DEFAULT_COLLECTION_ID } from '../db/database.js';

function collectionPermissions(roles) {
  const canReview = roles.includes('reviewer');
  return {
    canSubmit: roles.includes('contributor'),
    canReview,
    canExport: canReview && roles.includes('exporter'),
    canDelete: canReview && roles.includes('submission-manager')
  };
}

export function attachAccess(db, { isolateDemo }) {
  return (req, res, next) => {
    const workspaceId = isolateDemo ? req.session.workspaceId : null;
    const account = req.session.accountId && (!isolateDemo || workspaceId)
      ? db.getDemoAccount(req.session.accountId)
      : null;
    const roles = account ? db.getCollectionRoles(account.id, DEFAULT_COLLECTION_ID, workspaceId) : [];
    const permissions = {
      ...collectionPermissions(roles),
      canCreateCollections: roles.includes('collection-admin'),
      canManageCollections: Boolean(account && db.canManageAnyCollection(account.id, workspaceId))
    };

    req.access = { account, permissions, scope: { collectionId: DEFAULT_COLLECTION_ID, workspaceId } };
    res.locals.currentAccount = account;
    res.locals.permissions = permissions;
    res.locals.collectionBasePath = '';
    if (account) {
      exposeCsrfToken(req, res);
    }
    res.set('Cache-Control', 'no-store');
    next();
  };
}

export function selectCollection(db) {
  return (req, res, next) => requireAccount(req, res, () => {
    const collectionId = req.params.collectionId;
    const { account, scope } = req.access;
    if (!db.getCollection(collectionId, scope.workspaceId)) {
      return res.status(404).render('error.njk', {
        pageTitle: 'Collection not found',
        heading: 'Collection not found',
        message: 'Check the link or go to Collections to see the collections available to you.'
      });
    }
    const roles = db.getCollectionRoles(account.id, collectionId, scope.workspaceId);
    req.access.scope = { ...scope, collectionId };
    req.access.permissions = { ...req.access.permissions, ...collectionPermissions(roles) };
    res.locals.permissions = req.access.permissions;
    res.locals.collectionBasePath = `/collections/${encodeURIComponent(collectionId)}`;
    return next();
  });
}

function forbidden(res, message) {
  return res.status(403).render('error.njk', {
    pageTitle: 'Access denied',
    heading: 'Access denied',
    message
  });
}

export function requireAccount(req, res, next) {
  if (!req.access.account) {
    return res.redirect('/sign-in');
  }
  return next();
}

export function requirePermission(permission) {
  return (req, res, next) => requireAccount(req, res, () => {
    if (!req.access.permissions[permission]) {
      return forbidden(res, 'Your demo account does not have permission to do this.');
    }
    return next();
  });
}

export function exposeCsrfToken(req, res) {
  req.session.csrfToken ??= crypto.randomBytes(32).toString('hex');
  res.locals.csrfToken = req.session.csrfToken;
}

export function requireCsrfToken(req, res, next) {
  const expected = req.session.csrfToken;
  const submitted = req.body?.csrfToken;
  if (typeof submitted !== 'string' || !/^[0-9a-f]{64}$/.test(submitted) || !expected ||
      !crypto.timingSafeEqual(Buffer.from(submitted, 'hex'), Buffer.from(expected, 'hex'))) {
    return forbidden(res, 'This form has expired. Go back, reload the page and try again.');
  }
  return next();
}
