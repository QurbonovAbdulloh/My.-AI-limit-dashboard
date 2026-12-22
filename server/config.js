// Reads settings from environment variables (Railway > Variables).
// The app refuses to start when a required one is missing, so a
// half-configured deploy never runs without a password.

const REQUIRED = ['DASHBOARD_PASSWORD', 'EXTENSION_KEY', 'SESSION_SECRET', 'DATABASE_URL'];

export function loadConfig(env = process.env) {
  const missing = REQUIRED.filter((name) => !env[name] || !String(env[name]).trim());
  if (missing.length) {
    const msg = `Missing environment variables: ${missing.join(', ')}. ` +
      'Add them in Railway > your service > Variables (see .env.example).';
    throw new Error(msg);
  }
  if (env.EXTENSION_KEY.length < 24) {
    throw new Error('EXTENSION_KEY is too short. Use at least 24 random characters.');
  }
  if (env.SESSION_SECRET.length < 24) {
    throw new Error('SESSION_SECRET is too short. Use at least 24 random characters.');
  }
  return {
    password: env.DASHBOARD_PASSWORD,
    extensionKey: env.EXTENSION_KEY,
    sessionSecret: env.SESSION_SECRET,
    databaseUrl: env.DATABASE_URL,
    port: Number(env.PORT) || 3000,
    // Railway's Postgres needs TLS from outside its private network; inside it, not.
    databaseSsl: env.DATABASE_SSL === 'true',
  };
}
