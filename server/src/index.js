// Runs the app as a normal server (your computer, a VPS). On Vercel, api/index.js is used instead.
const app = require('./app');
const { startScheduler } = require('./backup');

const PORT = process.env.PORT || 5000;
app.ready()
  .then(() => app.listen(PORT, () => {
    console.log(`✔ School Management API running on http://localhost:${PORT}`);
    if (process.env.NODE_ENV !== 'test') startScheduler();
  }))
  .catch((e) => {
    console.error('\n✘ Could not connect to the database: ' + e.message);
    console.error('  Check PostgreSQL is running and server/.env is correct. First time? Run: npm run db:init\n');
    process.exit(1);
  });
