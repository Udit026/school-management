// Where uploaded photos / logos and backup files are kept.
//   STORAGE_DRIVER=local     (default) the server/uploads and server/backups folders on this computer
//   STORAGE_DRIVER=supabase  a private Supabase Storage bucket - required on Vercel, whose disk is read-only
// Keys look like  uploads/<school code>/<file>  and  backups/<school code>/<file>.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
// on Vercel the default is supabase, because there nothing can be saved on the server's own disk
const DRIVER = (process.env.STORAGE_DRIVER || (process.env.VERCEL ? 'supabase' : 'local')).toLowerCase();
// a key is always "<area>/<school>/<file>" made of safe characters only
const KEY_RE = /^(uploads|backups)\/[a-z0-9_-]+(\/[\w.-]+)?$/i;
const checkKey = (key) => {
  if (!KEY_RE.test(key) || key.includes('..')) throw Object.assign(new Error('Invalid file name'), { status: 400 });
  return key;
};
const CONTENT_TYPES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.gz': 'application/gzip' };
const contentTypeOf = (key) => CONTENT_TYPES[path.extname(key).toLowerCase()] || 'application/octet-stream';

/* ---------------- local folders ---------------- */
const local = {
  name: 'local',
  file: (key) => path.join(ROOT, ...checkKey(key).split('/')),
  async put(key, buf) {
    const f = local.file(key);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, buf);
  },
  async get(key) {
    const f = local.file(key);
    if (fs.existsSync(f)) return fs.readFileSync(f);
    // backups taken by the old single-school version sit directly in server/backups/
    const parts = key.split('/');
    if (parts[0] === 'backups') {
      const legacy = path.join(ROOT, 'backups', parts[parts.length - 1]);
      if (fs.existsSync(legacy)) return fs.readFileSync(legacy);
    }
    return null;
  },
  async remove(keys) { for (const k of keys) { try { fs.unlinkSync(local.file(k)); } catch (_) { /* already gone */ } } },
  async removePrefix(prefix) { fs.rmSync(local.file(prefix), { recursive: true, force: true }); },
  async signedUrl() { return null; },
};

/* ---------------- Supabase Storage (REST API, no extra package) ---------------- */
const SB_URL = String(process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SB_KEY = process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const BUCKET = process.env.STORAGE_BUCKET || 'school-files';
const base = () => {
  if (!SB_URL || !SB_KEY) throw new Error('File storage is not set up: SUPABASE_URL and SUPABASE_SECRET_KEY are required when STORAGE_DRIVER=supabase');
  return SB_URL + '/storage/v1';
};
// the same secret goes in both headers (works for the new sb_secret_ keys and the older service_role key)
const authHeaders = (extra = {}) => ({ apikey: SB_KEY, Authorization: 'Bearer ' + SB_KEY, ...extra });
const enc = (key) => checkKey(key).split('/').map(encodeURIComponent).join('/');

async function sbFetch(url, opts = {}) {
  const res = await fetch(url, { ...opts, headers: authHeaders(opts.headers) });
  return res;
}
async function sbError(res, what) {
  let msg = '';
  try { const j = await res.json(); msg = j.message || j.error || ''; } catch (_) { /* not json */ }
  return new Error(`File storage ${what} failed (${res.status})${msg ? ': ' + msg : ''}`);
}
const isNotFound = async (res) => {
  if (res.status === 404) return true;
  if (res.status !== 400) return false;
  try { const j = await res.clone().json(); return String(j.statusCode) === '404' || /not.?found/i.test(j.error || j.message || ''); } catch (_) { return false; }
};

let bucketReady = null;
function ensureBucket() {
  if (!bucketReady) {
    bucketReady = (async () => {
      const got = await sbFetch(`${base()}/bucket/${encodeURIComponent(BUCKET)}`);
      if (got.ok) return;
      if (!(await isNotFound(got))) throw await sbError(got, 'check');
      // private bucket: files are only reachable through this app or a short-lived signed link
      const made = await sbFetch(`${base()}/bucket`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }) });
      if (!made.ok && made.status !== 409) throw await sbError(made, 'bucket creation');
    })().catch((e) => { bucketReady = null; throw e; });
  }
  return bucketReady;
}

const supabase = {
  name: 'supabase',
  async put(key, buf, type) {
    await ensureBucket();
    const res = await sbFetch(`${base()}/object/${encodeURIComponent(BUCKET)}/${enc(key)}`, {
      method: 'POST', body: buf, headers: { 'Content-Type': type || contentTypeOf(key), 'x-upsert': 'true', 'cache-control': '31536000' },
    });
    if (!res.ok) throw await sbError(res, 'upload');
  },
  async get(key) {
    const res = await sbFetch(`${base()}/object/${encodeURIComponent(BUCKET)}/${enc(key)}`);
    if (res.ok) return Buffer.from(await res.arrayBuffer());
    if (await isNotFound(res)) return null;
    throw await sbError(res, 'download');
  },
  async remove(keys) {
    if (!keys.length) return;
    for (let i = 0; i < keys.length; i += 500) {
      const res = await sbFetch(`${base()}/object/${encodeURIComponent(BUCKET)}`, {
        method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: keys.slice(i, i + 500).map(checkKey) }),
      });
      if (!res.ok && !(await isNotFound(res))) throw await sbError(res, 'delete');
    }
  },
  // every file under a folder, e.g. "uploads/dps"
  async list(prefix) {
    const out = [];
    for (let offset = 0; ; offset += 1000) {
      const res = await sbFetch(`${base()}/object/list/${encodeURIComponent(BUCKET)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: checkKey(prefix) + '/', limit: 1000, offset }),
      });
      if (!res.ok) { if (await isNotFound(res)) return out; throw await sbError(res, 'list'); }
      const rows = await res.json();
      for (const r of rows) if (r.id) out.push(prefix + '/' + r.name); // folders have no id
      if (rows.length < 1000) return out;
    }
  },
  async removePrefix(prefix) { await supabase.remove(await supabase.list(prefix)); },
  // a short-lived link straight to the file, so big files never pass through the server
  async signedUrl(key, seconds = 300, downloadName) {
    const res = await sbFetch(`${base()}/object/sign/${encodeURIComponent(BUCKET)}/${enc(key)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ expiresIn: seconds }),
    });
    if (!res.ok) { if (await isNotFound(res)) return null; throw await sbError(res, 'link'); }
    const { signedURL, signedUrl } = await res.json();
    const token = new URL(String(signedURL || signedUrl), 'http://x').searchParams.get('token');
    if (!token) throw new Error('File storage link failed: no token returned');
    return `${base()}/object/sign/${encodeURIComponent(BUCKET)}/${enc(key)}?token=${encodeURIComponent(token)}${downloadName ? '&download=' + encodeURIComponent(downloadName) : ''}`;
  },
};

const drivers = { local, supabase };
const storage = drivers[DRIVER];
if (!storage) throw new Error(`Unknown STORAGE_DRIVER "${DRIVER}" (use local or supabase)`);

module.exports = { storage, drivers, contentTypeOf, BUCKET, DRIVER, ensureBucket };
