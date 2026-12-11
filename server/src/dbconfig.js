// Connection settings for PostgreSQL - a local server or a hosted one such as Supabase.
// Either DATABASE_URL (a full connection string) or DB_HOST / DB_PORT / DB_USER / DB_PASSWORD / DB_NAME.
const fs = require('fs');
require('dotenv').config();

const isHosted = (url) => /supabase\.(co|com)|pooler\./i.test(url || '');

function sslFor(url) {
  const mode = String(process.env.DB_SSL || '').toLowerCase();
  if (mode === 'false' || mode === 'off') return undefined;
  if (process.env.DB_SSL_CA) return { ca: fs.readFileSync(process.env.DB_SSL_CA, 'utf8') }; // full certificate check
  if (mode === 'true' || mode === 'require' || isHosted(url)) return { rejectUnauthorized: false }; // encrypted
  return undefined;
}

// url: a connection string (defaults to DATABASE_URL); without one the DB_* variables are used
function pgConfig(url = process.env.DATABASE_URL, { database } = {}) {
  let cfg;
  if (url) {
    const port = (url.match(/@[^/]+:(\d+)\//) || [])[1];
    if (port === '6543') {
      throw new Error('This app needs a session connection: use the Supabase "Session pooler" (port 5432) or the "Direct connection" string, not the Transaction pooler (port 6543). Every school uses its own schema and that needs a session.');
    }
    cfg = { connectionString: url };
  } else {
    cfg = {
      host: process.env.DB_HOST || 'localhost',
      port: +(process.env.DB_PORT || 5432),
      user: process.env.DB_USER || 'postgres',
      password: process.env.DB_PASSWORD || 'postgres',
      database: database || process.env.DB_NAME || 'school_db',
    };
  }
  const ssl = sslFor(url);
  if (ssl) cfg.ssl = ssl;
  return cfg;
}

// all dates ("today", due dates ...) are worked out in the school's time zone, not in the database server's (Supabase runs in UTC)
const TIMEZONE = process.env.DB_TIMEZONE || 'Asia/Kolkata';
const setTimezone = (client) => client.query(`SELECT set_config('TimeZone', $1, false)`, [TIMEZONE]);

module.exports = { pgConfig, setTimezone, TIMEZONE, isHosted };
