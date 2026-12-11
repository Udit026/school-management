// One-time copy of the photos / logos and backup files on this computer (server/uploads, server/backups)
// into the Supabase Storage bucket, so they keep working after moving to Vercel.
//   npm run storage:sync          copy everything that is not in the bucket yet
//   npm run storage:sync -- --dry  only show what would be copied
// Needs SUPABASE_URL and SUPABASE_SECRET_KEY in server/.env. Files already in the bucket are left alone.
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { drivers, BUCKET, ensureBucket } = require('./storage');

const ROOT = path.join(__dirname, '..');
const DRY = process.argv.includes('--dry');
// backups made by the old single-school version sit directly in server/backups/ and belong to school "demo"
const LEGACY_SCHOOL = process.env.LEGACY_SCHOOL || 'demo';
const SAFE = /^[\w.-]+$/;

function localFiles() {
  const out = [];
  for (const area of ['uploads', 'backups']) {
    const dir = path.join(ROOT, area);
    if (!fs.existsSync(dir)) continue;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory() && /^[a-z0-9_-]+$/i.test(e.name)) {
        for (const f of fs.readdirSync(path.join(dir, e.name), { withFileTypes: true })) {
          if (f.isFile() && SAFE.test(f.name)) out.push({ file: path.join(dir, e.name, f.name), key: `${area}/${e.name}/${f.name}` });
        }
      } else if (e.isFile() && area === 'backups' && /\.json\.gz$/.test(e.name)) {
        out.push({ file: path.join(dir, e.name), key: `backups/${LEGACY_SCHOOL}/${e.name}` });
      }
    }
  }
  return out;
}

(async () => {
  const sb = drivers.supabase;
  if (!process.env.SUPABASE_URL || !(process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY)) {
    console.error('✘ Set SUPABASE_URL and SUPABASE_SECRET_KEY in server/.env first.');
    process.exit(1);
  }
  const files = localFiles();
  console.log(`Found ${files.length} file(s) in server/uploads and server/backups. Bucket: "${BUCKET}"${DRY ? ' (dry run)' : ''}`);
  if (!files.length) return;
  if (!DRY) await ensureBucket();
  // what is already in the bucket, per school folder
  const have = new Set();
  for (const prefix of new Set(files.map((f) => f.key.split('/').slice(0, 2).join('/')))) for (const k of await sb.list(prefix)) have.add(k);
  let copied = 0, skipped = 0, failed = 0;
  for (const f of files) {
    if (have.has(f.key)) { skipped++; continue; }
    if (DRY) { console.log('  would copy', f.key); copied++; continue; }
    try { await sb.put(f.key, fs.readFileSync(f.file)); copied++; console.log('  ✔', f.key); } catch (e) { failed++; console.error('  ✘', f.key, '-', e.message); }
  }
  console.log(`\nDone: ${copied} ${DRY ? 'to copy' : 'copied'}, ${skipped} already there${failed ? `, ${failed} failed (run again to retry)` : ''}.`);
  if (failed) process.exit(1);
})().catch((e) => { console.error('✘ ' + e.message); process.exit(1); });
