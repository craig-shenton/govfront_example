import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  CONTACT_PREFERENCES,
  SUBMISSION_CATEGORIES,
  TOPIC_OPTIONS,
  formatGovUkDate,
  formatTimestamp,
  getOptionLabel
} from '../constants/formOptions.js';
import { demoAccounts } from './demoAccounts.js';
import { demoDisruptionAnswers } from './demoSubmissions.js';
import {
  DEFAULT_COLLECTION_ID,
  SECOND_COLLECTION_ID,
  createCollectionStore,
  initializeCollectionTables,
  seedCollections
} from './collections.js';

export { COLLECTION_ROLES, DEFAULT_COLLECTION_ID, SECOND_COLLECTION_ID } from './collections.js';

function generateReference() {
  const now = new Date();
  const yy = String(now.getUTCFullYear()).slice(-2);
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(now.getUTCDate()).padStart(2, '0');
  const suffix = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `DC-${yy}${mm}${dd}-${suffix}`;
}

function escapeCsvCell(value) {
  const str = value == null ? '' : String(value);
  const safeStr = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safeStr)) {
    return `"${safeStr.replaceAll('"', '""')}"`;
  }
  return safeStr;
}

function mapSubmissionRow(row) {
  if (!row) {
    return null;
  }

  let topics = [];
  try {
    topics = JSON.parse(row.topics_json);
  } catch {
    topics = [];
  }

  const contactLabel = getOptionLabel(CONTACT_PREFERENCES, row.contact_preference);
  const contactDisplay =
    row.contact_preference === 'phone' && row.phone_number
      ? `${contactLabel} (${row.phone_number})`
      : contactLabel;

  return {
    id: row.id,
    reference: row.reference,
    fullName: row.full_name,
    email: row.email,
    contactPreference: row.contact_preference,
    contactPreferenceDisplay: contactDisplay,
    phoneNumber: row.phone_number || '',
    category: row.category,
    categoryLabel: getOptionLabel(SUBMISSION_CATEGORIES, row.category),
    eventDate: row.event_date,
    eventDateFormatted: formatGovUkDate(row.event_date),
    summary: row.summary,
    topics,
    topicLabels: topics.map((topic) => getOptionLabel(TOPIC_OPTIONS, topic)),
    declarationConfirmed: Boolean(row.declaration_confirmed),
    createdAt: row.created_at,
    createdAtFormatted: formatTimestamp(row.created_at),
    collectionVersionId: row.collection_version_id,
    answers: row.answers_json ? JSON.parse(row.answers_json) : null
  };
}

function legacyAnswers(data) {
  const [eventDateYear = '', eventDateMonth = '', eventDateDay = ''] = (data.eventDate || '').split('-');
  return {
    'personal-details': {
      fullName: data.fullName,
      email: data.email,
      contactPreference: data.contactPreference,
      phoneNumber: data.phoneNumber || ''
    },
    'submission-details': {
      category: data.category,
      eventDateDay,
      eventDateMonth,
      eventDateYear,
      eventDate: data.eventDate,
      summary: data.summary
    },
    preferences: {
      topics: data.topics || [],
      declarationConfirmed: Boolean(data.declarationConfirmed)
    }
  };
}

function buildFilterClause({
  collectionId = DEFAULT_COLLECTION_ID,
  workspaceId = null,
  ownerAccountId,
  search = '',
  category = ''
} = {}) {
  const conditions = ['collection_id = ?', 'workspace_id IS ?'];
  const params = [collectionId, workspaceId];

  if (ownerAccountId !== undefined) {
    conditions.push('owner_account_id IS ?');
    params.push(ownerAccountId);
  }

  const trimmedSearch = search.trim();
  if (trimmedSearch) {
    const likeTerm = `%${trimmedSearch}%`;
    conditions.push('(reference LIKE ? OR full_name LIKE ? OR email LIKE ? OR summary LIKE ?)');
    params.push(likeTerm, likeTerm, likeTerm, likeTerm);
  }

  const trimmedCategory = category.trim();
  if (trimmedCategory) {
    conditions.push('category = ?');
    params.push(trimmedCategory);
  }

  return { whereSql: `WHERE ${conditions.join(' AND ')}`, params };
}

function runTransaction(db, work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function initializeSchema(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS collections (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      display_name TEXT NOT NULL,
      description TEXT NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS demo_workspaces (
      id TEXT PRIMARY KEY
    ) STRICT;

    CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      reference TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      contact_preference TEXT NOT NULL,
      phone_number TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL,
      event_date TEXT NOT NULL,
      summary TEXT NOT NULL,
      topics_json TEXT NOT NULL,
      declaration_confirmed INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      collection_id TEXT NOT NULL DEFAULT '${DEFAULT_COLLECTION_ID}' REFERENCES collections(id),
      owner_account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
      workspace_id TEXT,
      collection_version_id INTEGER REFERENCES collection_versions(id),
      answers_json TEXT CHECK (answers_json IS NULL OR json_valid(answers_json)),
      submission_key TEXT
    );
  `);
  initializeCollectionTables(db);

  db.prepare('INSERT INTO collections (id, name) VALUES (?, ?) ON CONFLICT(id) DO NOTHING')
    .run(DEFAULT_COLLECTION_ID, 'Submit Data Collection Report');

  const columns = new Set(db.prepare('PRAGMA table_info(submissions)').all().map(column => column.name));
  if (!columns.has('collection_id')) {
    db.exec(`ALTER TABLE submissions ADD COLUMN collection_id TEXT NOT NULL
      DEFAULT '${DEFAULT_COLLECTION_ID}' REFERENCES collections(id)`);
  }
  if (!columns.has('owner_account_id')) {
    db.exec('ALTER TABLE submissions ADD COLUMN owner_account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL');
  }
  if (!columns.has('workspace_id')) {
    db.exec('ALTER TABLE submissions ADD COLUMN workspace_id TEXT');
  }
  if (!columns.has('collection_version_id')) {
    db.exec('ALTER TABLE submissions ADD COLUMN collection_version_id INTEGER REFERENCES collection_versions(id)');
  }
  if (!columns.has('answers_json')) {
    db.exec('ALTER TABLE submissions ADD COLUMN answers_json TEXT CHECK (answers_json IS NULL OR json_valid(answers_json))');
  }
  if (!columns.has('submission_key')) {
    db.exec('ALTER TABLE submissions ADD COLUMN submission_key TEXT');
  }

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_submissions_created_at
      ON submissions (created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_submissions_category
      ON submissions (category);

    CREATE INDEX IF NOT EXISTS idx_submissions_scope
      ON submissions (collection_id, workspace_id, id DESC);

    CREATE UNIQUE INDEX IF NOT EXISTS idx_submissions_submission_key
      ON submissions (submission_key) WHERE submission_key IS NOT NULL;
  `);

  const insertAccount = db.prepare(`
    INSERT INTO accounts (id, provider, display_name, description)
    VALUES (?, ?, ?, ?) ON CONFLICT(id) DO NOTHING
  `);
  const updateAccountLabels = db.prepare('UPDATE accounts SET display_name = ?, description = ? WHERE id = ?');
  const insertGrant = db.prepare('INSERT INTO collection_role_grants (account_id, collection_id, role) VALUES (?, ?, ?)');
  for (const { id, provider, displayName, description, roles } of demoAccounts) {
    // Do not restore grants if an existing account's access was changed.
    if (insertAccount.run(id, provider, displayName, description).changes) {
      for (const role of roles) {
        insertGrant.run(id, DEFAULT_COLLECTION_ID, role);
      }
    } else {
      updateAccountLabels.run(displayName, description, id);
    }
  }

  seedCollections(db);
  const unseededWorkspaces = db.prepare(`
    SELECT id FROM demo_workspaces
    WHERE (SELECT COUNT(*) FROM collection_instances
      WHERE workspace_key = demo_workspaces.id AND collection_id IN (?, ?)) < 2
  `).all(DEFAULT_COLLECTION_ID, SECOND_COLLECTION_ID);
  for (const { id } of unseededWorkspaces) {
    seedCollections(db, id);
  }

  const legacySubmissions = db.prepare(`
    SELECT submissions.*, collection_versions.id AS first_version_id
    FROM submissions
    JOIN collection_versions ON collection_versions.collection_id = submissions.collection_id
      AND collection_versions.workspace_key = COALESCE(submissions.workspace_id, '')
      AND collection_versions.number = 1
    WHERE submissions.collection_id = ? AND submissions.collection_version_id IS NULL
  `).all(DEFAULT_COLLECTION_ID);
  const migrateSubmission = db.prepare('UPDATE submissions SET collection_version_id = ?, answers_json = ? WHERE id = ?');
  for (const row of legacySubmissions) {
    migrateSubmission.run(row.first_version_id, JSON.stringify(legacyAnswers(mapSubmissionRow(row))), row.id);
  }
}

/**
 * Initialize SQLite database and return submission data access methods.
 * @param {string} dbPath
 * @param {object} [options]
 * @param {object[]} [options.initialSubmissions] Submissions to add if the default collection is empty
 */
export function createDatabase(dbPath, { initialSubmissions = [] } = {}) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
    // SQLite can add a foreign key column with a non-null default only while enforcement is off.
    db.exec('PRAGMA foreign_keys = OFF;');
    runTransaction(db, () => {
      initializeSchema(db);
      if (db.prepare('PRAGMA foreign_key_check').get()) {
        throw new Error('Database migration would leave an invalid foreign key');
      }
    });
    db.exec('PRAGMA foreign_keys = ON;');
  } catch (error) {
    db.close();
    throw error;
  }

  const collections = createCollectionStore(db, work => runTransaction(db, work));

  const insertStmt = db.prepare(`
    INSERT INTO submissions (
      reference,
      full_name,
      email,
      contact_preference,
      phone_number,
      category,
      event_date,
      summary,
      topics_json,
      declaration_confirmed,
      created_at,
      collection_id,
      owner_account_id,
      workspace_id,
      collection_version_id,
      answers_json,
      submission_key
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT DO NOTHING
  `);

  const accountFields = 'id, provider, display_name AS displayName, description';
  const accountStmt = db.prepare(`SELECT ${accountFields} FROM accounts WHERE id = ?`);
  const providerAccountsStmt = db.prepare(`SELECT ${accountFields} FROM accounts WHERE provider = ? ORDER BY rowid`);
  const insertWorkspaceStmt = db.prepare('INSERT INTO demo_workspaces (id) VALUES (?) ON CONFLICT(id) DO NOTHING');
  const findSubmittedDraft = db.prepare(`
    SELECT * FROM submissions WHERE submission_key = ? AND collection_id = ? AND workspace_id IS ?
      AND owner_account_id IS ? AND collection_version_id IS ?
  `);

  function createSubmission(data, {
    collectionId = DEFAULT_COLLECTION_ID,
    workspaceId = null,
    ownerAccountId = null,
    collectionVersionId,
    answers,
    submissionKey = null
  } = {}) {
    const version = collectionVersionId === undefined
      ? collections.getCollection(collectionId, workspaceId)?.published
      : collections.getCollectionVersion(collectionId, collectionVersionId, workspaceId);
    if (collectionVersionId !== undefined && !version) {
      throw new Error('Submission must reference a published version of its collection');
    }
    const versionId = version?.id ?? null;
    const submissionAnswers = answers ?? (collectionId === DEFAULT_COLLECTION_ID && version?.number === 1 ? legacyAnswers(data) : null);
    const answersJson = submissionAnswers === null ? null : JSON.stringify(submissionAnswers);
    const createdAt = new Date().toISOString();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const reference = generateReference();
      const result = insertStmt.run(
        reference,
        data.fullName ?? '',
        data.email ?? '',
        data.contactPreference ?? '',
        data.phoneNumber || '',
        data.category ?? '',
        data.eventDate ?? '',
        data.summary ?? '',
        JSON.stringify(data.topics || []),
        data.declarationConfirmed ? 1 : 0,
        createdAt,
        collectionId,
        ownerAccountId,
        workspaceId,
        versionId,
        answersJson,
        submissionKey
      );
      if (result.changes) {
        return getSubmissionByReference(reference, { collectionId, workspaceId, ownerAccountId });
      }
      if (submissionKey) {
        const existing = findSubmittedDraft.get(submissionKey, collectionId, workspaceId, ownerAccountId, versionId);
        if (existing) return mapSubmissionRow(existing);
      }
    }
    throw new Error('Could not generate a unique submission reference');
  }

  function getSubmissionByReference(reference, scope) {
    const { whereSql, params } = buildFilterClause(scope);
    const row = db.prepare(`SELECT * FROM submissions ${whereSql} AND reference = ?`).get(...params, reference);
    return mapSubmissionRow(row);
  }

  function listSubmissions({ limit = 100, offset = 0, ...filters } = {}) {
    const { whereSql, params } = buildFilterClause(filters);
    const stmt = db.prepare(`
      SELECT * FROM submissions
      ${whereSql}
      ORDER BY id DESC
      LIMIT ? OFFSET ?
    `);
    const rows = stmt.all(...params, limit, offset);
    return rows.map(mapSubmissionRow);
  }

  function countSubmissions(filters) {
    const { whereSql, params } = buildFilterClause(filters);
    const stmt = db.prepare(`SELECT COUNT(*) AS count FROM submissions ${whereSql}`);
    const row = stmt.get(...params);
    return row ? Number(row.count) : 0;
  }

  function deleteSubmissionByReference(reference, scope) {
    const { whereSql, params } = buildFilterClause(scope);
    const result = db.prepare(`DELETE FROM submissions ${whereSql} AND reference = ?`).run(...params, reference);
    return result.changes > 0;
  }

  function getStats(scope) {
    const { whereSql, params } = buildFilterClause(scope);
    const categoryRows = db.prepare(`
      SELECT category, COUNT(*) AS count FROM submissions ${whereSql} GROUP BY category
    `).all(...params);
    const byCategory = {};
    let total = 0;
    for (const row of categoryRows) {
      byCategory[row.category] = Number(row.count);
      total += Number(row.count);
    }

    return { total, byCategory };
  }

  function exportSubmissionsCsv(filters = {}) {
    const items = listSubmissions({ ...filters, limit: 10000, offset: 0 });
    const headers = [
      'reference',
      'created_at',
      'full_name',
      'email',
      'contact_preference',
      'phone_number',
      'category',
      'event_date',
      'topics',
      'summary',
      'declaration_confirmed',
      'collection_version_id',
      'answers_json'
    ];

    const lines = [headers.join(',')];
    for (const item of items) {
      const row = [
        item.reference,
        item.createdAt,
        item.fullName,
        item.email,
        item.contactPreference,
        item.phoneNumber,
        item.category,
        item.eventDate,
        item.topics.join('; '),
        item.summary,
        item.declarationConfirmed ? 'yes' : 'no',
        item.collectionVersionId,
        item.answers ? JSON.stringify(item.answers) : ''
      ].map(escapeCsvCell);
      lines.push(row.join(','));
    }

    return lines.join('\r\n');
  }

  function close() {
    db.close();
  }

  function seedDemoWorkspace(workspaceId, submissions) {
    if (!workspaceId) {
      throw new Error('A demo workspace ID is required');
    }
    runTransaction(db, () => {
      if (insertWorkspaceStmt.run(workspaceId).changes) {
        seedCollections(db, workspaceId);
        for (const submission of submissions) {
          createSubmission(submission, { workspaceId });
        }
        createSubmission({ ...demoDisruptionAnswers['personal-details'], ...demoDisruptionAnswers['disruption-details'] }, {
          collectionId: SECOND_COLLECTION_ID,
          workspaceId,
          answers: demoDisruptionAnswers
        });
      }
    });
  }

  if (initialSubmissions.length) {
    try {
      runTransaction(db, () => {
        if (countSubmissions() === 0) {
          for (const submission of initialSubmissions) {
            createSubmission(submission);
          }
        }
      });
    } catch (error) {
      close();
      throw error;
    }
  }

  return {
    ...collections,
    createSubmission,
    getSubmissionByReference,
    listSubmissions,
    countSubmissions,
    deleteSubmissionByReference,
    getStats,
    exportSubmissionsCsv,
    getDemoAccount: accountId => accountStmt.get(accountId) || null,
    listDemoAccounts: provider => providerAccountsStmt.all(provider),
    seedDemoWorkspace,
    close
  };
}
