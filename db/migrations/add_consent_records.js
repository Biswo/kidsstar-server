// ============================================================
// KidsStar — Consent Records DB Migration
// server/db/migrations/add_consent_records.js
// ============================================================
const Database = require('better-sqlite3');
const path = require('path');

const DB_PATH = process.env.DB_PATH || './kidsstar_v2.db';
const db = new Database(path.resolve(DB_PATH));
db.pragma('journal_mode = WAL');

const CURRENT_POLICY_VERSION = 'v1.0';

// Create consent_records table
db.exec(`
  CREATE TABLE IF NOT EXISTS consent_records (
    id               TEXT PRIMARY KEY,
    family_id        TEXT NOT NULL,
    parent_id        TEXT NOT NULL,
    kid_id           TEXT,
    consent_type     TEXT NOT NULL,
    policy_version   TEXT NOT NULL,
    given_at         TEXT NOT NULL,
    ip_address       TEXT,
    user_agent       TEXT,
    revoked_at       TEXT,
    revoked_reason   TEXT,
    FOREIGN KEY (family_id) REFERENCES families(id),
    FOREIGN KEY (parent_id) REFERENCES users(id),
    FOREIGN KEY (kid_id)    REFERENCES kids(id)
  );
  CREATE INDEX IF NOT EXISTS idx_consent_parent ON consent_records(parent_id);
  CREATE INDEX IF NOT EXISTS idx_consent_kid    ON consent_records(kid_id);
  CREATE INDEX IF NOT EXISTS idx_consent_family ON consent_records(family_id);
`);
console.log('✅ consent_records table ready');

// Add accepted_policy_version to families
try {
  db.exec(`ALTER TABLE families ADD COLUMN accepted_policy_version TEXT;`);
  console.log('✅ Added accepted_policy_version to families table');
} catch (e) {
  if (e.message.includes('duplicate column')) {
    console.log('ℹ️  accepted_policy_version already exists — skipped');
  } else throw e;
}

// Add coppa_applies to kids
try {
  db.exec(`ALTER TABLE kids ADD COLUMN coppa_applies INTEGER DEFAULT 0;`);
  console.log('✅ Added coppa_applies to kids table');
} catch (e) {
  if (e.message.includes('duplicate column')) {
    console.log('ℹ️  coppa_applies already exists — skipped');
  } else throw e;
}

// Seed current policy version into admin_settings
const exists = db.prepare(
  `SELECT id FROM admin_settings WHERE key = 'current_policy_version'`
).get();
if (!exists) {
  db.prepare(
    `INSERT INTO admin_settings (id, key, value, created_at)
     VALUES (lower(hex(randomblob(16))), 'current_policy_version', ?, datetime('now'))`
  ).run(CURRENT_POLICY_VERSION);
  console.log(`✅ Set current_policy_version = ${CURRENT_POLICY_VERSION}`);
} else {
  console.log('ℹ️  current_policy_version already in admin_settings — skipped');
}

// Add POST /privacy/accept-policy support column
try {
  db.exec(`ALTER TABLE families ADD COLUMN policy_accepted_at TEXT;`);
  console.log('✅ Added policy_accepted_at to families');
} catch (e) {
  if (!e.message.includes('duplicate column')) throw e;
}

console.log('\n✅ Migration complete. Tables: consent_records');
db.close();
