import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../src/app.js';

function createHttpClient(baseUrl) {
  let cookieHeader = '';

  async function request(pathname, { method = 'GET', form = null } = {}) {
    const headers = {};
    if (cookieHeader) {
      headers.Cookie = cookieHeader;
    }

    let body;
    if (form) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      const params = new URLSearchParams();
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
    return {
      status: response.status,
      headers: response.headers,
      location: response.headers.get('location'),
      text
    };
  }

  return { request };
}

describe('GOV.UK Data Collection App integration', () => {
  let server;
  let db;
  let baseUrl;

  before(async () => {
    const created = createApp({
      dbPath: ':memory:',
      sessionSecret: 'test-session-secret'
    });
    db = created.db;

    await new Promise((resolve) => {
      server = created.app.listen(0, '127.0.0.1', () => {
        const address = server.address();
        baseUrl = `http://127.0.0.1:${address.port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    db.close();
  });

  it('serves the start page and GOV.UK Frontend static assets', async () => {
    const client = createHttpClient(baseUrl);
    const startRes = await client.request('/');
    assert.equal(startRes.status, 200);
    assert.match(startRes.text, /Submit a data collection report/);
    assert.match(startRes.text, /govuk-button--start/);

    const cssRes = await client.request('/stylesheets/main.css');
    assert.equal(cssRes.status, 200);
    assert.match(cssRes.text, /govuk-/);

    const jsRes = await client.request('/assets/govuk-frontend.min.js');
    assert.equal(jsRes.status, 200);
  });

  it('redirects away from check-your-answers when steps are incomplete', async () => {
    const client = createHttpClient(baseUrl);
    const res = await client.request('/check-your-answers');
    assert.equal(res.status, 302);
    assert.equal(res.location, '/questions/personal-details');
  });

  it('renders GOV.UK error summary on invalid step 1 submission', async () => {
    const client = createHttpClient(baseUrl);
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

    // Submissions list & filter
    const listRes = await client.request('/submissions');
    assert.equal(listRes.status, 200);
    assert.match(listRes.text, /Jordan A\. Patel/);
    assert.match(listRes.text, new RegExp(reference));

    const filteredRes = await client.request(`/submissions?search=${encodeURIComponent(reference)}`);
    assert.equal(filteredRes.status, 200);
    assert.match(filteredRes.text, /Showing <strong>1<\/strong> of <strong>1<\/strong>/);

    // Detail view
    const detailRes = await client.request(`/submissions/${reference}`);
    assert.equal(detailRes.status, 200);
    assert.match(detailRes.text, /Jordan A\. Patel/);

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

    // Delete submission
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
