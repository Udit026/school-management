// Protection against password guessing: 10 wrong tries in 15 minutes locks that login (for that address) for a while.
// Kept in the database so it holds across all server instances.
const { pone, pquery } = require('./db');

const WINDOW_MIN = 15, MAX_FAILS = 10;

const loginKey = (scope, username, req) => `${scope}|${String(username || '').trim().toLowerCase()}|${req.ip || ''}`.slice(0, 300);

async function tooMany(key) {
  const f = await pone(`SELECT n, first_at > NOW() - make_interval(mins => $2) AS fresh FROM platform.login_failures WHERE key=$1`, [key, WINDOW_MIN]);
  return !!(f && f.fresh && f.n >= MAX_FAILS);
}

async function addFail(key) {
  await pquery(`INSERT INTO platform.login_failures (key) VALUES ($1)
    ON CONFLICT (key) DO UPDATE SET
      n = CASE WHEN platform.login_failures.first_at > NOW() - make_interval(mins => $2) THEN platform.login_failures.n + 1 ELSE 1 END,
      first_at = CASE WHEN platform.login_failures.first_at > NOW() - make_interval(mins => $2) THEN platform.login_failures.first_at ELSE NOW() END`, [key, WINDOW_MIN]);
  // tidy up old rows now and then
  if (Math.random() < 0.02) await pquery(`DELETE FROM platform.login_failures WHERE first_at < NOW() - make_interval(mins => $1)`, [WINDOW_MIN]);
}

const clearFails = (key) => pquery('DELETE FROM platform.login_failures WHERE key=$1', [key]);

module.exports = { loginKey, tooMany, addFail, clearFails };
