// KidsStar — PostgreSQL async wrapper v3.0
'use strict';
const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => console.error('[PG Pool error]', err.message));

function convertRow(row) {
  if (!row) return undefined;
  const out = {};
  for (const [k, v] of Object.entries(row)) {
    if (v instanceof Date) out[k] = v.toISOString();
    else if (typeof v === 'boolean') out[k] = v ? 1 : 0;
    else out[k] = v;
  }
  return out;
}

function convertSql(sql) {
  let i = 0;
  return sql.replace(/\?/g, () => `$${++i}`);
}

// Async db object — all methods return Promises
const db = {
  async run(sql, ...args) {
    const pgSql = convertSql(sql);
    const params = args.flat();
    try {
      const r = await pool.query(pgSql, params);
      return { changes: r.rowCount || 0 };
    } catch (e) {
      if (!e.message.includes('already exists') && !e.message.includes('duplicate')) {
        console.error('[DB run error]', e.message.slice(0, 120));
      }
      return { changes: 0 };
    }
  },

  async get(sql, ...args) {
    const pgSql = convertSql(sql) + (sql.toLowerCase().includes('limit') ? '' : ' LIMIT 1');
    const params = args.flat();
    try {
      const r = await pool.query(pgSql, params);
      return r.rows[0] ? convertRow(r.rows[0]) : undefined;
    } catch (e) {
      console.error('[DB get error]', e.message.slice(0, 120));
      return undefined;
    }
  },

  async all(sql, ...args) {
    const pgSql = convertSql(sql);
    const params = args.flat();
    try {
      const r = await pool.query(pgSql, params);
      return r.rows.map(convertRow);
    } catch (e) {
      console.error('[DB all error]', e.message.slice(0, 120));
      return [];
    }
  },

  async exec(sql) {
    const stmts = sql.split(';').map(s => s.trim()).filter(s => s.length > 0 && !s.startsWith('--'));
    for (const stmt of stmts) {
      await pool.query(stmt).catch(e => {
        if (!e.message.includes('already exists') && !e.message.includes('duplicate')) {
          console.error('[exec error]', e.message.slice(0, 80));
        }
      });
    }
  },

  pragma() {},
  query(sql, params) { return pool.query(convertSql(sql), params); },
  pool,
};

module.exports = db;
module.exports.getDb = () => db;
module.exports.pool = pool;
