// A small stand-in for the Cloudflare D1 binding, backed by Node's built-in SQLite.
// It implements the parts the Worker uses: prepare, bind, all, first, run and batch.
// batch runs its statements in one transaction, like D1 does.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MIGRATIONS = join(ROOT, 'migrations');

function conv(v) {
  if (v === undefined) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return v;
}

class Stmt {
  constructor(db, sql, params = []) {
    this.db = db;
    this.sql = sql;
    this.params = params;
  }
  bind(...args) {
    return new Stmt(this.db, this.sql, args.map(conv));
  }
  all() {
    const rows = this.db.prepare(this.sql).all(...this.params);
    return { results: rows, success: true, meta: {} };
  }
  first(col) {
    const row = this.db.prepare(this.sql).get(...this.params);
    if (!row) return null;
    if (col) return row[col] === undefined ? null : row[col];
    return row;
  }
  run() {
    const r = this.db.prepare(this.sql).run(...this.params);
    return { results: [], success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) } };
  }
}

export function makeDb(file = ':memory:') {
  const db = new DatabaseSync(file);
  db.exec('PRAGMA foreign_keys = ON');
  for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith('.sql')).sort()) {
    db.exec(readFileSync(join(MIGRATIONS, f), 'utf8'));
  }
  return {
    raw: db,
    prepare(sql) {
      return new Stmt(db, sql);
    },
    async batch(stmts) {
      db.exec('BEGIN');
      try {
        const out = stmts.map((s) => s.run());
        db.exec('COMMIT');
        return out;
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    async exec(sql) {
      db.exec(sql);
    },
    close() {
      db.close();
    },
  };
}

export function makeEnv({ file, secret = 'test-session-secret-not-real' } = {}) {
  return { DB: makeDb(file), SESSION_SECRET: secret };
}
