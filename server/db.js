// All database work. One table: every refresh attempt is one row.
// The "latest" figures are simply the newest good row per account.

const SCHEMA = `
CREATE TABLE IF NOT EXISTS readings (
  id           BIGSERIAL PRIMARY KEY,
  label        TEXT        NOT NULL,
  install_id   TEXT        NOT NULL,
  read_at      TIMESTAMPTZ NOT NULL,
  received_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  status       TEXT        NOT NULL CHECK (status IN ('ok', 'error')),
  reason       TEXT,
  method       TEXT,
  five_pct     SMALLINT,
  five_reset   TIMESTAMPTZ,
  week_pct     SMALLINT,
  week_reset   TIMESTAMPTZ,
  model_name   TEXT,
  model_pct    SMALLINT,
  model_reset  TIMESTAMPTZ,
  duet_usd     NUMERIC(10, 2)
);
CREATE INDEX IF NOT EXISTS readings_label_read_at ON readings (label, read_at DESC, id DESC);
`;

const COLUMNS = `id, label, read_at, status, reason, method, five_pct, five_reset, week_pct, week_reset,
  model_name, model_pct, model_reset, duet_usd`;

export async function migrate(pool) {
  await pool.query(SCHEMA);
}

/** Saves one reading (already validated). */
export async function insertReading(pool, r) {
  await pool.query(
    `INSERT INTO readings (label, install_id, read_at, status, reason, method,
       five_pct, five_reset, week_pct, week_reset, model_name, model_pct, model_reset, duet_usd)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
    [r.label, r.installId, r.readAt, r.status, r.reason, r.method,
      r.fiveHour?.percent ?? null, r.fiveHour?.resetsAt ?? null,
      r.weekly?.percent ?? null, r.weekly?.resetsAt ?? null,
      r.modelWeekly?.name ?? null, r.modelWeekly?.percent ?? null, r.modelWeekly?.resetsAt ?? null,
      r.duetCreditUsd],
  );
}

/**
 * True when another extension install has sent under this label in the last
 * 30 days, which means two Chrome profiles use the same account name.
 */
export async function labelUsedByOtherInstall(pool, label, installId) {
  const { rows } = await pool.query(
    `SELECT 1 FROM readings
      WHERE label = $1 AND install_id <> $2 AND received_at > now() - interval '30 days'
      LIMIT 1`,
    [label, installId],
  );
  return rows.length > 0;
}

function toApi(row) {
  if (!row) return null;
  const iso = (d) => (d ? new Date(d).toISOString() : null);
  return {
    id: Number(row.id),
    label: row.label,
    readAt: iso(row.read_at),
    status: row.status,
    reason: row.reason,
    method: row.method,
    fiveHour: row.five_pct === null ? null : { percent: row.five_pct, resetsAt: iso(row.five_reset) },
    weekly: row.week_pct === null ? null : { percent: row.week_pct, resetsAt: iso(row.week_reset) },
    modelWeekly: row.model_pct === null ? null
      : { name: row.model_name, percent: row.model_pct, resetsAt: iso(row.model_reset) },
    duetCreditUsd: row.duet_usd === null ? null : Number(row.duet_usd),
  };
}

/** Latest good reading and latest attempt for every account, oldest account first. */
export async function latestState(pool) {
  const { rows: labels } = await pool.query(
    `SELECT label, MIN(received_at) AS first_seen FROM readings GROUP BY label ORDER BY first_seen, label`,
  );
  const accounts = [];
  for (const { label } of labels) {
    const lastOk = await pool.query(
      `SELECT ${COLUMNS} FROM readings WHERE label = $1 AND status = 'ok'
        ORDER BY read_at DESC, id DESC LIMIT 1`, [label]);
    const lastAttempt = await pool.query(
      `SELECT ${COLUMNS} FROM readings WHERE label = $1
        ORDER BY read_at DESC, id DESC LIMIT 1`, [label]);
    accounts.push({ label, last: toApi(lastOk.rows[0]), attempt: toApi(lastAttempt.rows[0]) });
  }
  return accounts;
}

/** One page of history, newest first. label = null means all accounts. */
export async function history(pool, { label = null, limit = 20, offset = 0 } = {}) {
  const where = label ? 'WHERE label = $1' : '';
  const params = label ? [label] : [];
  const total = await pool.query(`SELECT COUNT(*)::int AS n FROM readings ${where}`, params);
  const page = await pool.query(
    `SELECT ${COLUMNS} FROM readings ${where}
      ORDER BY read_at DESC, id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
    [...params, limit, offset],
  );
  return { total: total.rows[0].n, rows: page.rows.map(toApi) };
}
