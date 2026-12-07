import { randomUUID } from 'node:crypto';
import { demoAccounts } from './demoAccounts.js';

export const DEFAULT_COLLECTION_ID = 'data-collection-report';
export const SECOND_COLLECTION_ID = 'service-disruption-report';
export const COLLECTION_ROLES = ['contributor', 'reviewer', 'exporter', 'submission-manager', 'collection-admin'];

const seedDefinitions = [
  {
    id: DEFAULT_COLLECTION_ID,
    title: 'Submit a data collection report',
    description: 'Submit structured feedback, research findings, or data quality reports.',
    modules: ['personal-details', 'submission-details', 'preferences']
  },
  {
    id: SECOND_COLLECTION_ID,
    title: 'Service disruption report',
    description: 'Report a disruption to a health service and describe what happened.',
    modules: ['personal-details', 'disruption-details']
  }
];

function workspaceKey(workspaceId) {
  return workspaceId ?? '';
}

function now() {
  return new Date().toISOString();
}

function mapVersion(row) {
  if (!row) return null;
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    description: row.description,
    modules: JSON.parse(row.modules_json),
    revision: row.revision,
    publishedAt: row.published_at,
    publishedBy: row.published_by
  };
}

function validModules(modules) {
  return Array.isArray(modules) && new Set(modules).size === modules.length &&
    modules.every(module => typeof module === 'string' && module.trim());
}

export function initializeCollectionTables(db) {
  const grantColumns = db.prepare('PRAGMA table_info(collection_role_grants)').all();
  const migrateGrants = grantColumns.length > 0 && !grantColumns.some(column => column.name === 'workspace_key');
  if (migrateGrants) {
    db.exec('ALTER TABLE collection_role_grants RENAME TO legacy_collection_role_grants');
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS collection_role_grants (
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
      role TEXT NOT NULL,
      workspace_key TEXT NOT NULL DEFAULT '',
      PRIMARY KEY (account_id, collection_id, workspace_key, role)
    ) STRICT;

    CREATE TABLE IF NOT EXISTS collection_instances (
      collection_id TEXT NOT NULL REFERENCES collections(id),
      workspace_key TEXT NOT NULL,
      archived_at TEXT,
      PRIMARY KEY (collection_id, workspace_key)
    ) STRICT;

    CREATE INDEX IF NOT EXISTS idx_collection_instances_workspace
      ON collection_instances (workspace_key, collection_id);

    CREATE TABLE IF NOT EXISTS collection_versions (
      id INTEGER PRIMARY KEY,
      collection_id TEXT NOT NULL,
      workspace_key TEXT NOT NULL,
      number INTEGER NOT NULL CHECK (number >= 1),
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      modules_json TEXT NOT NULL CHECK (json_valid(modules_json)),
      revision INTEGER NOT NULL DEFAULT 0,
      published_at TEXT,
      published_by TEXT REFERENCES accounts(id),
      UNIQUE (collection_id, workspace_key, number),
      FOREIGN KEY (collection_id, workspace_key) REFERENCES collection_instances(collection_id, workspace_key)
    ) STRICT;

    CREATE UNIQUE INDEX IF NOT EXISTS idx_collection_draft
      ON collection_versions (collection_id, workspace_key) WHERE published_at IS NULL;

    CREATE TABLE IF NOT EXISTS collection_audit (
      id INTEGER PRIMARY KEY,
      collection_id TEXT NOT NULL,
      workspace_key TEXT NOT NULL,
      action TEXT NOT NULL,
      actor_id TEXT NOT NULL REFERENCES accounts(id),
      created_at TEXT NOT NULL,
      details TEXT NOT NULL,
      FOREIGN KEY (collection_id, workspace_key) REFERENCES collection_instances(collection_id, workspace_key)
    ) STRICT;

    CREATE INDEX IF NOT EXISTS idx_collection_audit_scope
      ON collection_audit (collection_id, workspace_key, id DESC);
  `);

  if (migrateGrants) {
    db.exec(`
      INSERT INTO collection_role_grants (account_id, collection_id, role)
        SELECT account_id, collection_id, role FROM legacy_collection_role_grants;
      DROP TABLE legacy_collection_role_grants;
    `);
  }
}

export function seedCollections(db, workspaceId = null) {
  const key = workspaceKey(workspaceId);
  const insertCollection = db.prepare('INSERT OR IGNORE INTO collections (id, name) VALUES (?, ?)');
  const insertInstance = db.prepare('INSERT OR IGNORE INTO collection_instances (collection_id, workspace_key) VALUES (?, ?)');
  const insertVersion = db.prepare(`
    INSERT INTO collection_versions (collection_id, workspace_key, number, title, description, modules_json, published_at)
    VALUES (?, ?, 1, ?, ?, ?, ?)
  `);
  const insertGrant = db.prepare(`
    INSERT OR IGNORE INTO collection_role_grants (account_id, collection_id, workspace_key, role)
    VALUES (?, ?, ?, ?)
  `);

  for (const { id, title, description, modules } of seedDefinitions) {
    insertCollection.run(id, title);
    if (!insertInstance.run(id, key).changes) continue;

    insertVersion.run(id, key, title, description, JSON.stringify(modules), now());
    // Local grants for the original collection already exist and may have been changed.
    if (id === DEFAULT_COLLECTION_ID && key === '') continue;
    for (const account of demoAccounts) {
      for (const role of account.roles) insertGrant.run(account.id, id, key, role);
    }
  }
}

export function createCollectionStore(db, transaction) {
  const getInstance = db.prepare('SELECT archived_at FROM collection_instances WHERE collection_id = ? AND workspace_key = ?');
  const listInstances = db.prepare('SELECT collection_id FROM collection_instances WHERE workspace_key = ? ORDER BY collection_id');
  const findDraft = db.prepare('SELECT * FROM collection_versions WHERE collection_id = ? AND workspace_key = ? AND published_at IS NULL');
  const findPublished = db.prepare(`
    SELECT * FROM collection_versions WHERE collection_id = ? AND workspace_key = ? AND published_at IS NOT NULL
    ORDER BY number DESC LIMIT 1
  `);
  const findVersion = db.prepare('SELECT * FROM collection_versions WHERE collection_id = ? AND workspace_key = ? AND id = ? AND published_at IS NOT NULL');
  const insertDraft = db.prepare(`
    INSERT INTO collection_versions (collection_id, workspace_key, number, title, description, modules_json)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const updateDraft = db.prepare(`
    UPDATE collection_versions SET title = ?, description = ?, modules_json = ?, revision = revision + 1
    WHERE id = ? AND published_at IS NULL
  `);
  const markPublished = db.prepare('UPDATE collection_versions SET published_at = ?, published_by = ? WHERE id = ? AND published_at IS NULL');
  const markArchived = db.prepare('UPDATE collection_instances SET archived_at = ? WHERE collection_id = ? AND workspace_key = ? AND archived_at IS NULL');
  const addAudit = db.prepare(`
    INSERT INTO collection_audit (collection_id, workspace_key, action, actor_id, created_at, details)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  const getAudit = db.prepare(`
    SELECT action, actor_id AS actorId, created_at AS createdAt, details FROM collection_audit
    WHERE collection_id = ? AND workspace_key = ? ORDER BY id DESC
  `);
  const getAccounts = db.prepare('SELECT id, provider, display_name AS displayName, description FROM accounts ORDER BY rowid');
  const accountExists = db.prepare('SELECT 1 FROM accounts WHERE id = ?');
  const selectGrants = db.prepare(`
    SELECT role FROM collection_role_grants WHERE account_id = ? AND collection_id = ? AND workspace_key = ? ORDER BY role
  `);
  const insertGrant = db.prepare('INSERT INTO collection_role_grants (account_id, collection_id, workspace_key, role) VALUES (?, ?, ?, ?)');
  const deleteGrants = db.prepare('DELETE FROM collection_role_grants WHERE account_id = ? AND collection_id = ? AND workspace_key = ?');
  const countAdmins = db.prepare(`
    SELECT COUNT(*) AS count FROM collection_role_grants
    WHERE collection_id = ? AND workspace_key = ? AND role = 'collection-admin'
  `);
  const insertCollection = db.prepare('INSERT INTO collections (id, name) VALUES (?, ?)');
  const insertInstance = db.prepare('INSERT INTO collection_instances (collection_id, workspace_key) VALUES (?, ?)');
  const findManagedInstance = db.prepare(`
    SELECT 1 FROM collection_role_grants AS grants
    JOIN collection_instances AS instances USING (collection_id, workspace_key)
    WHERE grants.account_id = ? AND grants.workspace_key = ? AND grants.role = 'collection-admin' LIMIT 1
  `);

  function getCollection(id, workspaceId = null) {
    const key = workspaceKey(workspaceId);
    const instance = getInstance.get(id, key);
    if (!instance) return null;
    return {
      id,
      archivedAt: instance.archived_at,
      draft: mapVersion(findDraft.get(id, key)),
      published: mapVersion(findPublished.get(id, key))
    };
  }

  function getCollectionRoles(accountId, collectionId = DEFAULT_COLLECTION_ID, workspaceId = null) {
    return selectGrants.all(accountId, collectionId, workspaceKey(workspaceId)).map(row => row.role);
  }

  function createCollection(workspaceId, { title, description = '', modules }, actorId) {
    if (typeof title !== 'string' || !title.trim() || !validModules(modules)) return null;
    const id = randomUUID();
    const key = workspaceKey(workspaceId);
    return transaction(() => {
      insertCollection.run(id, title);
      insertInstance.run(id, key);
      insertDraft.run(id, key, 1, title, description, JSON.stringify(modules));
      insertGrant.run(actorId, id, key, 'collection-admin');
      return getCollection(id, workspaceId);
    });
  }

  function saveCollectionDraft(id, workspaceId, { title, description = '', modules, expectedVersionId, expectedRevision }) {
    if (typeof title !== 'string' || !title.trim() || !validModules(modules)) return null;
    const key = workspaceKey(workspaceId);
    return transaction(() => {
      const instance = getCollection(id, workspaceId);
      if (!instance || instance.archivedAt) return null;

      const { draft, published } = instance;
      const source = draft || published;
      if ((expectedVersionId !== undefined && source?.id !== expectedVersionId) ||
          (expectedRevision !== undefined && source?.revision !== expectedRevision)) return null;

      const modulesJson = JSON.stringify(modules);
      if (draft) {
        updateDraft.run(title, description, modulesJson, draft.id);
      } else {
        insertDraft.run(id, key, (published?.number ?? 0) + 1, title, description, modulesJson);
      }
      return getCollection(id, workspaceId);
    });
  }

  function publishCollection(id, workspaceId, actorId, expectedDraft) {
    const key = workspaceKey(workspaceId);
    return transaction(() => {
      const instance = getCollection(id, workspaceId);
      const draft = instance?.draft;
      if (!draft || instance.archivedAt || !validModules(draft.modules) || !draft.modules.length ||
          (expectedDraft && (draft.id !== expectedDraft.id || draft.revision !== expectedDraft.revision))) return null;
      const date = now();
      markPublished.run(date, actorId, draft.id);
      addAudit.run(id, key, 'published', actorId, date, `Published version ${draft.number}.`);
      return getCollection(id, workspaceId);
    });
  }

  function archiveCollection(id, workspaceId, actorId) {
    const key = workspaceKey(workspaceId);
    return transaction(() => {
      const date = now();
      if (markArchived.run(date, id, key).changes) {
        addAudit.run(id, key, 'archived', actorId, date, 'Archived the collection.');
      }
      return getCollection(id, workspaceId);
    });
  }

  function setCollectionRoles(id, workspaceId, accountId, roles, actorId, expectedRoles) {
    const key = workspaceKey(workspaceId);
    if (!Array.isArray(roles) || roles.some(role => !COLLECTION_ROLES.includes(role))) return false;
    const next = [...new Set(roles)].sort();
    return transaction(() => {
      if (!getInstance.get(id, key) || !accountExists.get(accountId)) return false;
      const previous = getCollectionRoles(accountId, id, workspaceId);
      if (expectedRoles !== undefined && (!Array.isArray(expectedRoles) ||
          previous.join() !== [...new Set(expectedRoles)].sort().join())) return false;
      if (previous.join() === next.join()) return true;
      if (previous.includes('collection-admin') && !next.includes('collection-admin') && countAdmins.get(id, key).count < 2) {
        return false;
      }

      deleteGrants.run(accountId, id, key);
      for (const role of next) insertGrant.run(accountId, id, key, role);
      const describe = grants => grants.length ? grants.join(', ') : 'no roles';
      addAudit.run(id, key, 'access-changed', actorId, now(), `${accountId}: ${describe(previous)} → ${describe(next)}`);
      return true;
    });
  }

  return {
    getCollection,
    listCollections: (workspaceId = null) => listInstances.all(workspaceKey(workspaceId))
      .map(row => getCollection(row.collection_id, workspaceId)),
    getCollectionVersion: (id, versionId, workspaceId = null) => Number.isSafeInteger(versionId)
      ? mapVersion(findVersion.get(id, workspaceKey(workspaceId), versionId))
      : null,
    canManageAnyCollection: (accountId, workspaceId = null) => Boolean(findManagedInstance.get(accountId, workspaceKey(workspaceId))),
    createCollection,
    saveCollectionDraft,
    publishCollection,
    archiveCollection,
    getCollectionRoles,
    setCollectionRoles,
    listCollectionAudit: (id, workspaceId = null) => getAudit.all(id, workspaceKey(workspaceId)),
    listCollectionAccess: (id, workspaceId = null) => getInstance.get(id, workspaceKey(workspaceId))
      ? getAccounts.all().map(account => ({ ...account, roles: getCollectionRoles(account.id, id, workspaceId) }))
      : []
  };
}
