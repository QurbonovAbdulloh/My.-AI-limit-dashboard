// Starts the dashboard: checks settings, prepares the database, listens.

import pg from 'pg';
import { loadConfig } from './config.js';
import { migrate } from './db.js';
import { createApp } from './app.js';

let config;
try {
  config = loadConfig();
} catch (e) {
  console.error(`[start] ${e.message}`);
  process.exit(1);
}

const pool = new pg.Pool({
  connectionString: config.databaseUrl,
  ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
  max: 5,
});

try {
  await migrate(pool);
} catch (e) {
  console.error(`[start] Could not prepare the database: ${e.message}`);
  process.exit(1);
}

const app = createApp({ config, pool });
app.listen(config.port, () => console.log(`[start] AI limit dashboard listening on port ${config.port}`));

process.on('SIGTERM', async () => { await pool.end().catch(() => {}); process.exit(0); });
