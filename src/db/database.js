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
    createdAtFormatted: formatTimestamp(row.created_at)
  };
}

function buildFilterClause({ search = '', category = '' } = {}) {
  const conditions = [];
  const params = [];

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

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { whereSql, params };
}

/**
 * Initialize SQLite database and return submission data access methods.
 * @param {string} dbPath
 * @param {object} [options]
 * @param {object[]} [options.initialSubmissions] Submissions to add if the database is empty
 */
export function createDatabase(dbPath, { initialSubmissions = [] } = {}) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(`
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
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_submissions_created_at
      ON submissions (created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_submissions_category
      ON submissions (category);
  `);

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
      created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const selectByRefStmt = db.prepare(`
    SELECT * FROM submissions WHERE reference = ?
  `);

  const deleteByRefStmt = db.prepare(`
    DELETE FROM submissions WHERE reference = ?
  `);

  const totalCountStmt = db.prepare(`
    SELECT COUNT(*) AS count FROM submissions
  `);

  const categoryCountsStmt = db.prepare(`
    SELECT category, COUNT(*) AS count
    FROM submissions
    GROUP BY category
  `);

  function createSubmission(data) {
    const createdAt = new Date().toISOString();
    let reference = generateReference();

    // Retry on rare reference collision
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const existing = selectByRefStmt.get(reference);
      if (!existing) {
        break;
      }
      reference = generateReference();
    }

    insertStmt.run(
      reference,
      data.fullName,
      data.email,
      data.contactPreference,
      data.phoneNumber || '',
      data.category,
      data.eventDate,
      data.summary,
      JSON.stringify(data.topics || []),
      data.declarationConfirmed ? 1 : 0,
      createdAt
    );

    return getSubmissionByReference(reference);
  }

  function getSubmissionByReference(reference) {
    const row = selectByRefStmt.get(reference);
    return mapSubmissionRow(row);
  }

  function listSubmissions({ search = '', category = '', limit = 100, offset = 0 } = {}) {
    const { whereSql, params } = buildFilterClause({ search, category });
    const stmt = db.prepare(`
      SELECT * FROM submissions
      ${whereSql}
      ORDER BY id DESC
      LIMIT ? OFFSET ?
    `);
    const rows = stmt.all(...params, limit, offset);
    return rows.map(mapSubmissionRow);
  }

  function countSubmissions({ search = '', category = '' } = {}) {
    const { whereSql, params } = buildFilterClause({ search, category });
    const stmt = db.prepare(`SELECT COUNT(*) AS count FROM submissions ${whereSql}`);
    const row = stmt.get(...params);
    return row ? Number(row.count) : 0;
  }

  function deleteSubmissionByReference(reference) {
    const result = deleteByRefStmt.run(reference);
    return result.changes > 0;
  }

  function getStats() {
    const totalRow = totalCountStmt.get();
    const categoryRows = categoryCountsStmt.all();
    const byCategory = {};
    for (const row of categoryRows) {
      byCategory[row.category] = Number(row.count);
    }

    return {
      total: totalRow ? Number(totalRow.count) : 0,
      byCategory
    };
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
      'declaration_confirmed'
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
        item.declarationConfirmed ? 'yes' : 'no'
      ].map(escapeCsvCell);
      lines.push(row.join(','));
    }

    return lines.join('\r\n');
  }

  function close() {
    db.close();
  }

  if (initialSubmissions.length) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (totalCountStmt.get().count === 0) {
        for (const submission of initialSubmissions) {
          createSubmission(submission);
        }
      }
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      close();
      throw error;
    }
  }

  return {
    createSubmission,
    getSubmissionByReference,
    listSubmissions,
    countSubmissions,
    deleteSubmissionByReference,
    getStats,
    exportSubmissionsCsv,
    close
  };
}
