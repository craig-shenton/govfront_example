import crypto from 'node:crypto';
import express from 'express';
import { exposeCsrfToken, requireAccount, requireCsrfToken } from '../auth/access.js';
import { DEFAULT_COLLECTION_ID } from '../db/database.js';

const providers = [
  { id: 'nhs', label: 'NHS staff', description: 'Simulate signing in as a healthcare worker.' },
  { id: 'civil-service', label: 'Civil Service', description: 'Simulate signing in with a Civil Service account.' },
  { id: 'administration', label: 'Administration and review', description: 'Try a fictional reviewer or administrator account.' }
];

function replaceSession(req, next, { workspaceId, accountId }, done) {
  req.session.regenerate((error) => {
    if (error) return next(error);
    if (workspaceId) req.session.workspaceId = workspaceId;
    if (accountId) req.session.accountId = accountId;
    return req.session.save((saveError) => saveError ? next(saveError) : done());
  });
}

export function createAuthRoutes(db, { isolateDemo, initialSubmissions }) {
  const router = express.Router();

  router.get('/account', requireAccount, (req, res) => {
    const provider = providers.find(({ id }) => id === req.access.account.provider);
    const drafts = req.session.collectionDrafts || {};
    const hasAnswers = (draft) => Boolean(draft?.ownerAccountId === req.access.account.id && Object.keys(draft.answers).length);
    res.render('auth/account.njk', {
      pageTitle: 'Your account',
      currentSection: 'account',
      signInRoute: provider?.label,
      hasDraft: Object.values(drafts).some(hasAnswers),
      hasDefaultDraft: hasAnswers(drafts[`collection:${DEFAULT_COLLECTION_ID}`])
    });
  });

  router.get('/sign-in', (_req, res) => {
    res.render('auth/sign-in.njk', { pageTitle: 'Sign in to the demo', currentSection: 'sign-in', providers });
  });

  function showAccounts(req, res, provider, errors = {}) {
    exposeCsrfToken(req, res);
    return res.render('auth/sign-in.njk', {
      pageTitle: 'Choose a demo account',
      currentSection: 'sign-in',
      provider,
      accounts: db.listDemoAccounts(provider.id),
      ...errors
    });
  }

  router.param('provider', (req, _res, next, id) => {
    req.demoProvider = providers.find((provider) => provider.id === id);
    return next(req.demoProvider ? undefined : 'route');
  });

  router.get('/sign-in/:provider', (req, res) => showAccounts(req, res, req.demoProvider));
  router.post('/sign-in/:provider', requireCsrfToken, (req, res, next) => {
    const provider = req.demoProvider;
    const accountId = typeof req.body.accountId === 'string' ? req.body.accountId : '';
    const account = accountId ? db.getDemoAccount(accountId) : null;
    if (!account || account.provider !== provider.id) {
      const text = 'Select a demo account from this list';
      return showAccounts(req, res.status(400), provider, {
        accountError: text,
        errorSummary: [{ text, href: '#accountId' }]
      });
    }

    let workspaceId = req.session.workspaceId;
    if (isolateDemo && !workspaceId) {
      workspaceId = crypto.randomUUID();
      db.seedDemoWorkspace(workspaceId, initialSubmissions);
    }
    const roles = db.getCollectionRoles(account.id, DEFAULT_COLLECTION_ID, isolateDemo ? workspaceId : null);
    const target = roles.includes('reviewer') ? '/submissions' : '/';
    return replaceSession(req, next, { accountId: account.id, workspaceId }, () => res.redirect(target));
  });

  router.post('/sign-out', requireAccount, requireCsrfToken, (req, res, next) => {
    // A fresh session clears the account and draft, but keeps this visitor's demo data.
    const workspaceId = req.session.workspaceId;
    return replaceSession(req, next, { workspaceId }, () => res.redirect('/'));
  });

  return router;
}
