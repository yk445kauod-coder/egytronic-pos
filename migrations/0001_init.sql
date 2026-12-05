-- One row per synced item. `data` holds the whole record as JSON.
CREATE TABLE IF NOT EXISTS records (
  entity TEXT NOT NULL,
  id TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  device_id TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  server_seq INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (entity, id)
);
CREATE INDEX IF NOT EXISTS records_seq ON records (server_seq);
-- Invoice numbers must be unique across the whole shop (the database enforces it).
CREATE UNIQUE INDEX IF NOT EXISTS records_invoice_number ON records (json_extract(data, '$.number')) WHERE entity = 'invoices';
CREATE INDEX IF NOT EXISTS records_refund_invoice ON records (json_extract(data, '$.invoice_id')) WHERE entity = 'refunds';

CREATE TABLE IF NOT EXISTS meta (
  k TEXT PRIMARY KEY,
  v INTEGER NOT NULL
);
INSERT OR IGNORE INTO meta (k, v) VALUES ('seq', 0);

CREATE TABLE IF NOT EXISTS backups (
  id TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  chunks INTEGER NOT NULL,
  records INTEGER NOT NULL,
  bytes INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS backup_chunks (
  backup_id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY (backup_id, idx)
);
CREATE TABLE IF NOT EXISTS audit (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  staff_id TEXT,
  action TEXT NOT NULL,
  detail TEXT
);
CREATE INDEX IF NOT EXISTS audit_login ON audit (action, staff_id, at);
