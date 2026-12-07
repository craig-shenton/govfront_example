import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';
import { DEFAULT_COLLECTION_ID, SECOND_COLLECTION_ID } from '../src/db/database.js';
import { demoSubmissions } from '../src/db/demoSubmissions.js';

function getPageHeader(html) {
  return html.match(/<header\b[^>]*class="[^"]*\bgovuk-header\b[^"]*"[^>]*>[\s\S]*?<\/header>/)?.[0] || '';
}

function createHttpClient(baseUrl) {
  let cookieHeader = '';
  let csrfToken;

  async function request(pathname, { method = 'GET', form = null, sendToken = true } = {}) {
    const headers = {};
    if (cookieHeader) {
      headers.Cookie = cookieHeader;
    }

    let body;
    if (form) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      const params = new URLSearchParams();
      if (sendToken && csrfToken) {
        params.set('csrfToken', csrfToken);
      }
      for (const [key, value] of Object.entries(form)) {
        if (Array.isArray(value)) {
          for (const item of value) {
            params.append(key, item);
          }
        } else if (value !== undefined && value !== null) {
          params.append(key, String(value));
        }
      }
      body = params.toString();
    }

    const response = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers,
      body,
      redirect: 'manual'
    });

    const setCookie = response.headers.getSetCookie?.() || [];
    if (setCookie.length > 0) {
      cookieHeader = setCookie.map((raw) => raw.split(';')[0]).join('; ');
    }

    const text = await response.text();
    const tokenField = text.match(/<input\b[^>]*\bname="csrfToken"[^>]*>/)?.[0];
    const nextToken = tokenField?.match(/\bvalue="([^"]+)"/)?.[1];
    if (nextToken) {
      csrfToken = nextToken;
    }
    return {
      status: response.status,
      headers: response.headers,
      location: response.headers.get('location'),
      text
    };
  }

  async function signIn(provider, accountId) {
    const page = await request(`/sign-in/${provider}`);
    assert.equal(page.status, 200);
    assert.match(page.text, /name="csrfToken"/);
    const result = await request(`/sign-in/${provider}`, { method: 'POST', form: { accountId } });
    assert.equal(result.status, 302);
    await request(result.location);
    // The new session's sign-out token is now on the account page.
    const account = await request('/account');
    assert.equal(account.status, 200);
    assert.match(account.text, /name="csrfToken"/);
    return result;
  }

  async function signOut() {
    const result = await request('/sign-out', { method: 'POST', form: {} });
    assert.equal(result.status, 302);
    assert.equal(result.location, '/');
  }

  return { request, signIn, signOut };
}

async function startApp(options = {}) {
  const { app, db } = createApp({
    dbPath: ':memory:',
    sessionSecret: 'integration-test-session',
    ...options
  });
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
  } catch (error) {
    db.close();
    throw error;
  }
  return {
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    db,
    close: async () => {
      await new Promise((resolve) => server.close(resolve));
      db.close();
    }
  };
}

describe('GOV.UK Data Collection App integration', () => {
  let app;
  let baseUrl;

  before(async () => {
    app = await startApp();
    baseUrl = app.baseUrl;
  });

  after(async () => {
    await app?.close();
  });

  it('serves the start page and GOV.UK Frontend static assets', async () => {
    const client = createHttpClient(baseUrl);
    const startRes = await client.request('/');
    assert.equal(startRes.status, 200);
    assert.match(startRes.text, /Submit a data collection report/);
    assert.match(getPageHeader(startRes.text), /href="\/sign-in"/);
    assert.doesNotMatch(startRes.text, /href="\/submissions(?:"|\/)/);

    const cssRes = await client.request('/stylesheets/main.css');
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.text, /govuk-/);

    const jsRes = await client.request('/assets/govuk-frontend.min.js');
    assert.equal(jsRes.status, 200);
  });

  it('requires sign-in for direct links and submissions actions', async () => {
    const client = createHttpClient(baseUrl);
    const chooser = await client.request('/sign-in');
    assert.equal(chooser.status, 200);
    for (const provider of ['nhs', 'civil-service', 'administration']) {
      assert.match(chooser.text, new RegExp(`href="/sign-in/${provider}"`));
    }

    for (const path of [
      '/account', '/questions/personal-details', '/check-your-answers', '/confirmation/example',
      '/submissions', '/submissions/example', '/submissions/export.csv', '/submissions/export.json'
    ]) {
      const result = await client.request(path);
      assert.equal(result.status, 302, path);
      assert.equal(result.location, '/sign-in', path);
    }

    for (const path of ['/questions/personal-details', '/check-your-answers', '/submissions/example/delete']) {
      const result = await client.request(path, { method: 'POST', form: {} });
      assert.equal(result.status, 302, path);
      assert.equal(result.location, '/sign-in', path);
    }
  });

  it('rejects sign-in without CSRF protection or with an account from another route', async () => {
    const client = createHttpClient(baseUrl);
    const page = await client.request('/sign-in/nhs');
    assert.equal(page.status, 200);
    assert.match(page.text, /value="nhs-reporter"/);
    assert.match(page.text, /<label\b[^>]*>\s*NHS contributor\s*<\/label>/);
    assert.match(page.text, /Username: nhs-reporter\b/);
    assert.doesNotMatch(page.text, /value="admin"/);

    const missingToken = await client.request('/sign-in/nhs', {
      method: 'POST', form: { accountId: 'nhs-reporter' }, sendToken: false
    });
    assert.equal(missingToken.status, 403);
    const wrongRoute = await client.request('/sign-in/nhs', {
      method: 'POST', form: { accountId: 'admin' }
    });
    assert.equal(wrongRoute.status, 400);
    assert.equal((await client.request('/submissions')).location, '/sign-in');
  });

  it('enforces the collection grant for a signed-in account and hides unavailable actions', async () => {
    const client = createHttpClient(baseUrl);
    assert.equal((await client.signIn('civil-service', 'civil-service-unassigned')).location, '/');
    const home = await client.request('/');
    assert.equal(home.status, 200);
    assert.doesNotMatch(home.text, /href="\/(submissions|questions\/personal-details)"/);
    assert.match(getPageHeader(home.text), /href="\/account"/);
    const account = await client.request('/account');
    assert.equal(account.status, 200);
    assert.doesNotMatch(account.text, /href="\/(submissions|questions\/personal-details)"/);

    for (const path of ['/questions/personal-details', '/submissions', '/submissions/export.csv']) {
      assert.equal((await client.request(path)).status, 403, path);
    }
    assert.equal((await client.request('/check-your-answers', { method: 'POST', form: {} })).status, 403);
  });

  it('links the signed-in username in the header to account details and role actions', async () => {
    const client = createHttpClient(baseUrl);
    await client.signIn('nhs', 'nhs-reporter');

    const home = await client.request('/');
    const signedInHeader = getPageHeader(home.text);
    assert.match(signedInHeader, /href="\/account"[^>]*>\s*nhs-reporter\b/);
    assert.doesNotMatch(signedInHeader, /href="\/sign-in"|action="\/sign-out"/);

    const account = await client.request('/account');
    assert.equal(account.status, 200);
    assert.match(account.text, /<h1\b[^>]*>\s*Your account\s*<\/h1>/);
    assert.match(account.text, /<dd\b[^>]*>\s*nhs-reporter\s*<\/dd>/);
    assert.match(account.text, /<dd\b[^>]*>\s*NHS contributor\s*<\/dd>/);
    assert.match(account.text, /NHS staff/);
    assert.match(account.text, /href="\/questions\/personal-details"/);
    assert.doesNotMatch(account.text, /href="\/submissions"/);
    assert.match(account.text, /href="\/sign-in"[^>]*>\s*Switch demo account/i);
    assert.match(account.text, /<form\b(?=[^>]*\bmethod="post")(?=[^>]*\baction="\/sign-out")/);

    await client.signIn('administration', 'reviewer');
    const reviewer = await client.request('/account');
    assert.match(getPageHeader(reviewer.text), /href="\/account"[^>]*>\s*reviewer\b/);
    assert.match(reviewer.text, /<dd\b[^>]*>\s*Reviewer\s*<\/dd>/);
    assert.match(reviewer.text, /<main\b[^>]*>[\s\S]*?href="\/submissions"[\s\S]*?<\/main>/);
    assert.doesNotMatch(reviewer.text, /href="\/questions\/personal-details"/);

    await client.signOut();
    const signedOut = await client.request('/');
    assert.match(getPageHeader(signedOut.text), /href="\/sign-in"/);
    assert.equal((await client.request('/account')).location, '/sign-in');
  });

  it('requires CSRF protection on sign-out and clears an in-progress draft when signing out', async () => {
    const client = createHttpClient(baseUrl);
    await client.signIn('nhs', 'nhs-reporter');
    assert.equal((await client.request('/questions/personal-details', {
      method: 'POST',
      form: { fullName: 'Private Draft', email: 'draft@example.com', contactPreference: 'email' }
    })).status, 302);
    assert.match((await client.request('/questions/personal-details')).text, /Private Draft/);

    const missingToken = await client.request('/sign-out', { method: 'POST', form: {}, sendToken: false });
    assert.equal(missingToken.status, 403);
    assert.match((await client.request('/questions/personal-details')).text, /Private Draft/);

    await client.signOut();
    assert.equal((await client.request('/questions/personal-details')).location, '/sign-in');
    await client.signIn('nhs', 'nhs-reporter');
    assert.doesNotMatch((await client.request('/questions/personal-details')).text, /Private Draft/);
  });

  it('redirects away from check-your-answers when steps are incomplete', async () => {
    const client = createHttpClient(baseUrl);
    await client.signIn('nhs', 'nhs-reporter');
    const res = await client.request('/check-your-answers');
    assert.equal(res.status, 302);
    assert.equal(res.location, '/questions/personal-details');
  });

  it('renders GOV.UK error summary on invalid step 1 submission', async () => {
    const client = createHttpClient(baseUrl);
    await client.signIn('nhs', 'nhs-reporter');
    const res = await client.request('/questions/personal-details', {
      method: 'POST',
      form: {
        fullName: '',
        email: 'bad-email',
        contactPreference: 'phone',
        phoneNumber: ''
      }
    });

    assert.equal(res.status, 400);
    assert.match(res.text, /govuk-error-summary/);
    assert.match(res.text, /Enter your full name/);
    assert.match(res.text, /Enter your telephone number/);
  });

  it('renders GOV.UK error summaries for invalid step 2 and step 3 submissions and handles 404s', async () => {
    const client = createHttpClient(baseUrl);
    await client.signIn('nhs', 'nhs-reporter');

    await client.request('/questions/personal-details', {
      method: 'POST',
      form: {
        fullName: 'Sam Lee',
        email: 'sam.lee@example.gov.uk',
        contactPreference: 'email'
      }
    });

    const badStep2 = await client.request('/questions/submission-details', {
      method: 'POST',
      form: {
        category: '',
        'eventDate-day': '31',
        'eventDate-month': '02',
        'eventDate-year': '2026',
        summary: 'short'
      }
    });
    assert.equal(badStep2.status, 400);
    assert.match(badStep2.text, /govuk-error-summary/);
    assert.match(badStep2.text, /The date must be a real date/);

    await client.request('/questions/submission-details', {
      method: 'POST',
      form: {
        category: 'general-enquiry',
        'eventDate-day': '12',
        'eventDate-month': '11',
        'eventDate-year': '2026',
        summary: 'Detailed observation about form navigation.'
      }
    });

    const badStep3 = await client.request('/questions/preferences', {
      method: 'POST',
      form: {}
    });
    assert.equal(badStep3.status, 400);
    assert.match(badStep3.text, /govuk-error-summary/);
    assert.match(badStep3.text, /Select at least one topic area/);

    const notFound = await client.request('/does-not-exist');
    assert.equal(notFound.status, 404);
    assert.match(notFound.text, /Page not found/);
  });

  it('completes the full multi-step flow, supports change links, persists to SQLite, and exports CSV/JSON', async () => {
    const client = createHttpClient(baseUrl);
    await client.signIn('nhs', 'nhs-reporter');

    // Step 1
    const step1 = await client.request('/questions/personal-details', {
      method: 'POST',
      form: {
        fullName: 'Jordan Patel',
        email: 'jordan.patel@example.gov.uk',
        contactPreference: 'email'
      }
    });
    assert.equal(step1.status, 302);
    assert.equal(step1.location, '/questions/submission-details');

    // Step 2
    const step2 = await client.request('/questions/submission-details', {
      method: 'POST',
      form: {
        category: 'service-feedback',
        'eventDate-day': '10',
        'eventDate-month': '11',
        'eventDate-year': '2026',
        summary: 'Users completed the new registration form faster with fewer errors.'
      }
    });
    assert.equal(step2.status, 302);
    assert.equal(step2.location, '/questions/preferences');

    // Step 3
    const step3 = await client.request('/questions/preferences', {
      method: 'POST',
      form: {
        topics: ['accessibility', 'processing-times'],
        declarationConfirmed: 'yes'
      }
    });
    assert.equal(step3.status, 302);
    assert.equal(step3.location, '/check-your-answers');

    // Check your answers
    const checkPage = await client.request('/check-your-answers');
    assert.equal(checkPage.status, 200);
    assert.match(checkPage.text, /Jordan Patel/);
    assert.match(checkPage.text, /10 November 2026/);
    assert.match(checkPage.text, /Accessibility and usability/);

    // Edit via Change link (?returnTo=check-your-answers)
    const editStep1 = await client.request('/questions/personal-details', {
      method: 'POST',
      form: {
        returnTo: 'check-your-answers',
        fullName: 'Jordan A. Patel',
        email: 'jordan.patel@example.gov.uk',
        contactPreference: 'email'
      }
    });
    assert.equal(editStep1.status, 302);
    assert.equal(editStep1.location, '/check-your-answers');

    // Final submit
    const submitRes = await client.request('/check-your-answers', {
      method: 'POST',
      form: {}
    });
    assert.equal(submitRes.status, 302);
    assert.match(submitRes.location, /^\/confirmation\/DC-\d{6}-[0-9A-F]{4}$/);

    const reference = submitRes.location.split('/').pop();

    const confirmRes = await client.request(submitRes.location);
    assert.equal(confirmRes.status, 200);
    assert.match(confirmRes.text, /Submission complete/);
    assert.match(confirmRes.text, new RegExp(reference));

    const otherContributor = createHttpClient(baseUrl);
    await otherContributor.signIn('civil-service', 'civil-service-reporter');
    assert.equal((await otherContributor.request(submitRes.location)).status, 404);
    assert.equal((await client.request('/submissions')).status, 403);
    assert.equal((await client.request(`/submissions/${reference}`)).status, 403);
    await client.signOut();
    assert.equal((await client.request(submitRes.location)).status, 302);

    await client.signIn('administration', 'reviewer');

    // Submissions list & filter
    const listRes = await client.request('/submissions');
    assert.equal(listRes.status, 200);
    assert.match(listRes.text, /Jordan A\. Patel/);
    assert.match(listRes.text, new RegExp(reference));
    assert.match(listRes.text, /href="\/submissions"/);
    assert.doesNotMatch(listRes.text, /\/submissions\/export\./);
    assert.doesNotMatch(listRes.text, /Start submission/);

    const filteredRes = await client.request(`/submissions?search=${encodeURIComponent(reference)}`);
    assert.equal(filteredRes.status, 200);
    assert.match(filteredRes.text, /Showing <strong>1<\/strong> of <strong>1<\/strong>/);

    // Detail view
    const detailRes = await client.request(`/submissions/${reference}`);
    assert.equal(detailRes.status, 200);
    assert.match(detailRes.text, /Jordan A\. Patel/);
    assert.doesNotMatch(detailRes.text, /action="[^"]*\/delete"/);
    for (const extension of ['csv', 'json']) {
      assert.equal((await client.request(`/submissions/export.${extension}`)).status, 403);
    }
    assert.equal((await client.request(`/submissions/${reference}/delete`, { method: 'POST' })).status, 403);
    assert.equal((await client.request(submitRes.location)).status, 403);

    await client.signOut();
    await client.signIn('administration', 'export-reviewer');
    assert.match((await client.request('/submissions')).text, /\/submissions\/export\.json/);

    // CSV export
    const csvRes = await client.request('/submissions/export.csv');
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.headers.get('content-type'), /text\/csv/);
    assert.match(csvRes.text, /reference,created_at,full_name/);
    assert.match(csvRes.text, /Jordan A\. Patel/);

    // JSON export
    const jsonRes = await client.request('/submissions/export.json');
    assert.equal(jsonRes.status, 200);
    const parsed = JSON.parse(jsonRes.text);
    assert.equal(parsed.count, 1);
    assert.equal(parsed.submissions[0].reference, reference);
    assert.equal((await client.request(`/submissions/${reference}/delete`, { method: 'POST' })).status, 403);

    await client.signOut();
    await client.signIn('administration', 'admin');

    // Delete submission
    const adminDetail = await client.request(`/submissions/${reference}`);
    assert.match(adminDetail.text, /action="[^"]*\/delete"/);
    const unverifiedDelete = await client.request(`/submissions/${reference}/delete`, {
      method: 'POST', form: {}, sendToken: false
    });
    assert.equal(unverifiedDelete.status, 403);
    const deleteRes = await client.request(`/submissions/${reference}/delete`, {
      method: 'POST',
      form: {}
    });
    assert.equal(deleteRes.status, 302);
    assert.equal(deleteRes.location, `/submissions?deleted=${encodeURIComponent(reference)}`);

    const afterDeleteRes = await client.request(`/submissions/${reference}`);
    assert.equal(afterDeleteRes.status, 404);
  });
});

it('keeps grants, receipts, and reviewer actions scoped to the current collection', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'govfront-collection-test-'));
  const dbPath = join(temp, 'submissions.sqlite');
  let app;
  try {
    app = await startApp({ dbPath });
    const setupDb = new DatabaseSync(dbPath);
    try {
      setupDb.prepare('INSERT INTO collections (id, name) VALUES (?, ?)').run('other-collection', 'Other collection');
      setupDb.prepare('INSERT INTO collection_role_grants (account_id, collection_id, role) VALUES (?, ?, ?)')
        .run('civil-service-unassigned', 'other-collection', 'contributor');
    } finally {
      setupDb.close();
    }
    const { reference } = app.db.createSubmission(demoSubmissions[0], {
      collectionId: 'other-collection', ownerAccountId: 'nhs-reporter'
    });

    const contributor = createHttpClient(app.baseUrl);
    await contributor.signIn('civil-service', 'civil-service-unassigned');
    assert.equal((await contributor.request('/questions/personal-details')).status, 403);
    await contributor.signOut();
    await contributor.signIn('nhs', 'nhs-reporter');
    assert.equal((await contributor.request(`/confirmation/${reference}`)).status, 404);

    const admin = createHttpClient(app.baseUrl);
    await admin.signIn('administration', 'admin');
    assert.equal((await admin.request(`/submissions/${reference}`)).status, 404);
    assert.equal((await admin.request(`/submissions/${reference}/delete`, { method: 'POST', form: {} })).status, 404);
    const exported = await admin.request('/submissions/export.json?collectionId=other-collection');
    assert.equal(JSON.parse(exported.text).count, 0);
    assert.ok(app.db.getSubmissionByReference(reference, { collectionId: 'other-collection' }));
  } finally {
    await app?.close();
    rmSync(temp, { recursive: true, force: true });
  }
});

it('keeps hosted demo records separate across browsers and preserves a workspace across role switches', async () => {
  const app = await startApp({ isolateDemo: true, initialSubmissions: [demoSubmissions[0]] });
  try {
    const first = createHttpClient(app.baseUrl);
    const second = createHttpClient(app.baseUrl);
    await first.signIn('administration', 'admin');
    await second.signIn('administration', 'admin');

    const firstExport = JSON.parse((await first.request('/submissions/export.json')).text);
    const secondExport = JSON.parse((await second.request('/submissions/export.json')).text);
    assert.equal(firstExport.count, 1);
    assert.equal(secondExport.count, 1);
    const { reference } = firstExport.submissions[0];
    assert.notEqual(secondExport.submissions[0].reference, reference);
    assert.equal((await second.request(`/submissions/${reference}`)).status, 404);
    assert.equal((await second.request(`/submissions/${reference}/delete`, { method: 'POST', form: {} })).status, 404);
    const searched = await second.request(`/submissions/export.json?search=${encodeURIComponent(reference)}`);
    assert.equal(JSON.parse(searched.text).count, 0);

    await first.signOut();
    await first.signIn('administration', 'reviewer');
    assert.equal((await first.request(`/submissions/${reference}`)).status, 200);
  } finally {
    await app.close();
  }
});

it('migrates old submissions to the original published version without changing their reference or answers', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'govfront-version-migration-'));
  const dbPath = join(temp, 'submissions.sqlite');
  let app;
  try {
    const legacy = new DatabaseSync(dbPath);
    try {
      legacy.exec(`
        CREATE TABLE submissions (
          id INTEGER PRIMARY KEY AUTOINCREMENT, reference TEXT NOT NULL UNIQUE,
          full_name TEXT NOT NULL, email TEXT NOT NULL, contact_preference TEXT NOT NULL,
          phone_number TEXT NOT NULL DEFAULT '', category TEXT NOT NULL, event_date TEXT NOT NULL,
          summary TEXT NOT NULL, topics_json TEXT NOT NULL, declaration_confirmed INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL
        );
        INSERT INTO submissions (reference, full_name, email, contact_preference, category, event_date,
          summary, topics_json, created_at) VALUES (
          'LEGACY-001', 'Legacy reporter', 'legacy@example.com', 'email', 'service-feedback', '2025-11-12',
          'An existing report to preserve.', '["accessibility"]', '2025-11-14T11:45:00.000Z'
        );
      `);
    } finally {
      legacy.close();
    }
    app = await startApp({ dbPath });
    const collection = app.db.getCollection(DEFAULT_COLLECTION_ID);
    const submission = app.db.getSubmissionByReference('LEGACY-001');
    assert.equal(collection.published.number, 1);
    assert.equal(submission.collectionVersionId, collection.published.id);
    assert.equal(submission.createdAt, '2025-11-14T11:45:00.000Z');
    assert.equal(submission.answers['personal-details'].email, 'legacy@example.com');
    assert.equal(submission.answers['submission-details'].summary, 'An existing report to preserve.');
    assert.deepEqual(submission.answers.preferences.topics, ['accessibility']);

    const reviewer = createHttpClient(app.baseUrl);
    await reviewer.signIn('administration', 'reviewer');
    const detail = await reviewer.request('/submissions/LEGACY-001');
    assert.equal(detail.status, 200);
    assert.match(detail.text, /Version 1/);
    assert.match(detail.text, /An existing report to preserve/);
    await app.close();
    app = await startApp({ dbPath });
    assert.equal(app.db.getCollection(DEFAULT_COLLECTION_ID).published.id, collection.published.id);
    assert.equal(app.db.countSubmissions(), 1);
  } finally {
    await app?.close();
    rmSync(temp, { recursive: true, force: true });
  }
});

it('lets admins publish reordered modules, preserves a draft across publication, and audits access and archive', async () => {
  const app = await startApp();
  try {
    const operator = createHttpClient(app.baseUrl);
    const reporter = createHttpClient(app.baseUrl);
    const reviewer = createHttpClient(app.baseUrl);
    await operator.signIn('administration', 'admin');
    await reporter.signIn('nhs', 'nhs-reporter');
    await reviewer.signIn('administration', 'reviewer');
    assert.equal((await reviewer.request('/manage/collections')).status, 403);

    const directory = await reporter.request('/collections');
    assert.match(directory.text, /Service disruption report/);
    const second = await reporter.request(`/collections/${SECOND_COLLECTION_ID}/questions/disruption-details`);
    assert.equal(second.status, 302);
    assert.equal(second.location, `/collections/${SECOND_COLLECTION_ID}/questions/personal-details`);
    assert.match((await reporter.request(`/collections/${SECOND_COLLECTION_ID}/start`)).text, /Service disruption report/);

    const editor = '/manage/collections';
    const manager = await operator.request(editor);
    assert.equal(manager.status, 200);
    assert.match(manager.text, /Create a collection/);
    assert.match(manager.text, /Service disruption report/);
    const invalid = await operator.request(editor, {
      method: 'POST', form: { title: 'Invalid modules', modules: ['unknown-module'] }
    });
    assert.equal(invalid.status, 400);
    const created = await operator.request(editor, {
      method: 'POST', form: {
        title: 'Ward safety report', description: 'A fictional ward safety collection.',
        modules: ['personal-details', 'submission-details']
      }
    });
    assert.equal(created.status, 302);
    const editPath = created.location;
    const id = editPath.split('/').at(-1);
    const collectPath = `/collections/${id}`;
    const edits = {
      title: 'Ward safety report', description: 'An updated fictional ward safety collection.',
      modules: ['personal-details', 'submission-details']
    };
    const reordered = await operator.request(`${editPath}/draft`, {
      method: 'POST', form: { ...edits, action: 'down:personal-details' }
    });
    assert.equal(reordered.status, 200);
    const order = [...reordered.text.matchAll(/name="modules"[^>]*value="([^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(order, ['submission-details', 'personal-details']);
    assert.equal((await operator.request(`${editPath}/draft`, {
      method: 'POST', form: { ...edits, modules: order, action: 'save' }
    })).status, 302);
    assert.equal(app.db.getCollection(id).published, null);

    const preview = await operator.request(`${editPath}/preview/submission-details`);
    assert.equal(preview.status, 200);
    assert.match(preview.text, /Submission details/);
    assert.doesNotMatch(preview.text, /method="post"/);
    const savedDraft = app.db.getCollection(id).draft;
    const previewOverview = await operator.request(`${editPath}/preview`);
    assert.match(previewOverview.text, /Publish version 1/);
    const publishForm = { versionId: savedDraft.id, revision: savedDraft.revision };
    assert.equal((await operator.request(`${editPath}/publish`, {
      method: 'POST', form: { ...publishForm, revision: savedDraft.revision + 1 }
    })).status, 409);
    assert.equal((await operator.request(`${editPath}/publish`, { method: 'POST', form: publishForm })).status, 302);
    assert.equal((await reporter.request(`${collectPath}/start`)).status, 403);
    assert.equal((await operator.request(`${collectPath}/submissions`)).status, 403);
    const access = await operator.request(`${editPath}/access`);
    assert.equal(access.status, 200);
    assert.match(access.text, /nhs-reporter/);
    assert.equal((await operator.request(`${editPath}/access/nhs-reporter`)).status, 200);
    assert.equal((await operator.request(`${editPath}/access/nhs-reporter`, {
      method: 'POST', form: { previousRoles: '', roles: ['contributor'] }
    })).status, 302);
    assert.equal((await operator.request(`${editPath}/access/reviewer`, {
      method: 'POST', form: { roles: ['reviewer'] }
    })).status, 302);
    const firstVersion = app.db.getCollection(id).published;
    assert.deepEqual(firstVersion.modules, order);

    const step = await reporter.request(`${collectPath}/questions/submission-details`);
    assert.equal(step.status, 200);
    const saved = await reporter.request(`${collectPath}/questions/submission-details`, {
      method: 'POST', form: {
        category: 'service-feedback', summary: 'The paper checklist was helpful for the fictional ward.',
        'eventDate-day': '12', 'eventDate-month': '11', 'eventDate-year': '2025'
      }
    });
    assert.equal(saved.location, `${collectPath}/questions/personal-details`);

    assert.equal((await operator.request(`${editPath}/draft`, {
      method: 'POST', form: { ...edits, title: 'Ward disruption report', modules: ['disruption-details'] }
    })).status, 302);
    assert.equal((await operator.request(`${editPath}/publish`, { method: 'POST', form: {} })).status, 302);
    assert.equal(app.db.getCollection(id).published.number, 2);

    const secondReporter = createHttpClient(app.baseUrl);
    await secondReporter.signIn('nhs', 'nhs-reporter');
    assert.equal((await secondReporter.request(`${collectPath}/questions/disruption-details`)).status, 200);

    assert.equal((await reporter.request(`${collectPath}/questions/personal-details`, {
      method: 'POST', form: { fullName: 'Demo NHS reporter', email: 'reporter@example.com', contactPreference: 'email' }
    })).location, `${collectPath}/check-your-answers`);
    const review = await reporter.request(`${collectPath}/check-your-answers`);
    assert.match(review.text, /paper checklist/);
    const submitted = await reporter.request(`${collectPath}/check-your-answers`, { method: 'POST', form: {} });
    assert.match(submitted.location, new RegExp(`^${collectPath}/confirmation/`));
    const reference = submitted.location.split('/').at(-1);
    const record = app.db.getSubmissionByReference(reference, { collectionId: id });
    assert.equal(record.collectionVersionId, firstVersion.id);
    assert.deepEqual(Object.keys(record.answers).sort(), ['personal-details', 'submission-details']);
    assert.equal((await reporter.request(submitted.location)).status, 200);
    const detail = await reviewer.request(`${collectPath}/submissions/${reference}`);
    assert.equal(detail.status, 200);
    assert.match(detail.text, /Ward safety report[^\n]*Version 1/);
    assert.match(detail.text, /paper checklist/);

    assert.equal((await operator.request(`${editPath}/archive`)).status, 200);
    assert.equal((await operator.request(`${editPath}/archive`, { method: 'POST', form: {} })).status, 302);
    const newVisitor = createHttpClient(app.baseUrl);
    await newVisitor.signIn('nhs', 'nhs-reporter');
    assert.equal((await newVisitor.request(`${collectPath}/questions/disruption-details`)).status, 410);
    assert.equal((await reviewer.request(`${collectPath}/submissions/${reference}`)).status, 200);

    const disruption = await secondReporter.request(`${collectPath}/questions/disruption-details`, {
      method: 'POST', form: {
        collectionVersion: '2', serviceName: 'Demo appointments service', impact: 'significant',
        summary: 'A fictional disruption delayed some bookings.',
        'eventDate-day': '12', 'eventDate-month': '11', 'eventDate-year': '2025'
      }
    });
    assert.equal(disruption.location, `${collectPath}/check-your-answers`);
    const disruptionReceipt = await secondReporter.request(disruption.location, {
      method: 'POST', form: { collectionVersion: '2' }
    });
    assert.match(disruptionReceipt.location, new RegExp(`^${collectPath}/confirmation/`));
    const disruptionReference = disruptionReceipt.location.split('/').at(-1);
    const disruptionDetails = await reviewer.request(`${collectPath}/submissions/${disruptionReference}`);
    assert.equal(disruptionDetails.status, 200);
    assert.match(disruptionDetails.text, /Ward disruption report[^\n]*Version 2/);
    assert.match(disruptionDetails.text, /Demo appointments service/);

    const audit = app.db.listCollectionAudit(id);
    assert.equal(audit.filter((event) => event.action === 'published' && event.actorId === 'admin').length, 2);
    assert.ok(audit.some((event) => event.actorId === 'admin' && event.details.includes('nhs-reporter')));
    assert.ok(audit.some((event) => event.action === 'archived' && event.actorId === 'admin'));
  } finally {
    await app.close();
  }
});

it('keeps collection edits and access grants within one hosted browser workspace', async () => {
  const app = await startApp({ isolateDemo: true });
  try {
    const first = createHttpClient(app.baseUrl);
    const second = createHttpClient(app.baseUrl);
    await first.signIn('administration', 'admin');
    await second.signIn('administration', 'admin');
    const editor = '/manage/collections';
    const created = await first.request(editor, {
      method: 'POST', form: { title: 'Private demo collection', modules: ['disruption-details'] }
    });
    assert.equal(created.status, 302);
    const privatePath = created.location;
    assert.equal((await second.request(privatePath)).status, 404);
    assert.equal((await second.request(`${privatePath}/access/nhs-reporter`, {
      method: 'POST', form: { roles: ['contributor'] }
    })).status, 404);

    const sharedId = `${editor}/${DEFAULT_COLLECTION_ID}`;
    const saved = await first.request(`${sharedId}/draft`, {
      method: 'POST', form: { title: 'A different browser title', modules: ['disruption-details'] }
    });
    assert.equal(saved.status, 302);
    assert.equal((await first.request(`${sharedId}/publish`, { method: 'POST', form: {} })).status, 302);
    assert.doesNotMatch((await second.request(sharedId)).text, /A different browser title/);
  } finally {
    await app.close();
  }
});
