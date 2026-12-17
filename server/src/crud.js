// Generic, permission-aware CRUD router factory
const express = require('express');
const { query, one } = require('./db');
const { perm } = require('./auth');

const clean = (v) => (v === '' || v === undefined ? null : typeof v === 'string' ? v.trim() : v);
const int = (v, def, min, max) => { const n = parseInt(v, 10); return Math.min(Math.max(Number.isFinite(n) ? n : def, min), max); };

// scope: extra conditions for the person asking, e.g. ["t.audience IN (?, ?)", 'All', 'Students'] ('?' = next parameter)
function buildList(res, q, scope) {
  const params = [];
  const where = [];
  if (scope && scope.length) {
    const [cond, ...vals] = scope;
    where.push('(' + cond.replace(/\?/g, () => { params.push(vals.shift()); return '$' + params.length; }) + ')');
  }
  if (q.q && res.search && res.search.length) {
    params.push(`%${q.q}%`);
    where.push('(' + res.search.map((c) => `CAST(${c} AS TEXT) ILIKE $${params.length}`).join(' OR ') + ')');
  }
  for (const [key, col] of Object.entries(res.filters || {})) {
    if (q[key] !== undefined && q[key] !== '') {
      params.push(q[key]);
      where.push(`${col} = $${params.length}`);
    }
  }
  if (res.dateCol) {
    if (q.from) { params.push(q.from); where.push(`${res.dateCol} >= $${params.length}`); }
    if (q.to) { params.push(q.to); where.push(`${res.dateCol} <= $${params.length}`); }
  }
  if (res.baseWhere) where.push(res.baseWhere);
  const limit = int(q.limit, 50, 1, 2000);
  const page = int(q.page, 1, 1, 100000);
  let sql = `SELECT * , COUNT(*) OVER() AS __total FROM (${res.list}) AS t`;
  if (where.length) sql += ' WHERE ' + where.join(' AND ');
  sql += ` ORDER BY ${res.order || 't.id DESC'} LIMIT ${limit} OFFSET ${(page - 1) * limit}`;
  return { sql, params };
}

const notAllowed = (resp, what) => resp.status(405).json({ error: `Records here cannot be ${what} directly` });

// res options: table, module, fields, createOnly (fields accepted only when creating), list, search, filters, order, dateCol,
// beforeSave(data, req, id), afterSave(row, req, mode), beforeDelete(id, req), noCreate / noUpdate / noDelete,
// scope(req) -> null or [condition with ? placeholders, ...values]: limits what this person can list / open
function crudRouter(res) {
  const r = express.Router();
  const viewMw = res.viewMw || perm(res.module);
  const editMw = perm(res.module, true);
  const pick = (body, creating) => {
    const data = {};
    for (const f of res.fields) if (f in body && (creating || !(res.createOnly || []).includes(f))) data[f] = clean(body[f]);
    return data;
  };

  r.get('/', viewMw, async (req, resp, next) => {
    try {
      const { sql, params } = buildList(res, req.query, res.scope ? await res.scope(req) : null);
      const { rows } = await query(sql, params);
      const total = rows.length ? rows[0].__total : 0;
      rows.forEach((x) => delete x.__total);
      resp.json({ rows, total });
    } catch (e) { next(e); }
  });

  r.get('/:id', viewMw, async (req, resp, next) => {
    try {
      const sc = res.scope ? await res.scope(req) : null;
      const byId = sc && sc.length ? [`(${sc[0]}) AND t.id = ?`, ...sc.slice(1), req.params.id] : ['t.id = ?', req.params.id];
      const { sql, params } = buildList({ ...res, search: null, filters: null, dateCol: null, baseWhere: null }, { limit: 1 }, byId);
      const row = await one(sql, params);
      if (!row) return resp.status(404).json({ error: 'Not found' });
      delete row.__total;
      resp.json(row);
    } catch (e) { next(e); }
  });

  r.post('/', editMw, async (req, resp, next) => {
    try {
      if (res.noCreate) return notAllowed(resp, 'added');
      let data = pick(req.body || {}, true);
      if (res.beforeSave) data = await res.beforeSave(data, req, null);
      const keys = Object.keys(data);
      if (!keys.length) return resp.status(400).json({ error: 'No data' });
      const row = await one(
        `INSERT INTO ${res.table} (${keys.join(',')}) VALUES (${keys.map((_, i) => '$' + (i + 1)).join(',')}) RETURNING *`,
        keys.map((k) => data[k])
      );
      if (res.afterSave) await res.afterSave(row, req, 'create');
      resp.status(201).json(row);
    } catch (e) { next(e); }
  });

  r.put('/:id', editMw, async (req, resp, next) => {
    try {
      if (res.noUpdate) return notAllowed(resp, 'edited');
      const exists = await one(`SELECT id FROM ${res.table} WHERE id=$1`, [req.params.id]);
      if (!exists) return resp.status(404).json({ error: 'Not found' });
      let data = pick(req.body || {}, false);
      if (res.beforeSave) data = await res.beforeSave(data, req, req.params.id);
      const keys = Object.keys(data);
      if (!keys.length) return resp.status(400).json({ error: 'No data' });
      const row = await one(
        `UPDATE ${res.table} SET ${keys.map((k, i) => `${k}=$${i + 1}`).join(', ')} WHERE id=$${keys.length + 1} RETURNING *`,
        [...keys.map((k) => data[k]), req.params.id]
      );
      if (!row) return resp.status(404).json({ error: 'Not found' });
      if (res.afterSave) await res.afterSave(row, req, 'update');
      resp.json(row);
    } catch (e) { next(e); }
  });

  // many records at once: { ids: [..] } (at most 500 a call). Every record goes through the same checks as a single
  // delete; one that cannot be removed is skipped with its reason and the rest are still deleted.
  r.post('/bulk-delete', editMw, async (req, resp, next) => {
    try {
      if (res.noDelete) return notAllowed(resp, 'deleted');
      const raw = req.body && req.body.ids;
      if (!Array.isArray(raw) || !raw.length) return resp.status(400).json({ error: 'Choose the records to delete' });
      if (raw.length > 500) return resp.status(400).json({ error: 'At most 500 records at a time' });
      const ids = [...new Set(raw.map((x) => parseInt(x, 10)))];
      if (ids.some((x) => !Number.isInteger(x) || x < 1)) return resp.status(400).json({ error: 'A record id is not valid' });
      const out = { deleted: 0, deleted_ids: [], failed: [] };
      const reason = (e) => (e.status && e.status < 500 ? e.message : e.code === '23503' ? 'It is linked to other data (used elsewhere), so it cannot be removed' : null);
      const exist = new Set((await query(`SELECT id FROM ${res.table} WHERE id = ANY($1::int[])`, [ids])).rows.map((x) => x.id));
      let todo = ids.filter((id) => { if (!exist.has(id)) { out.failed.push({ id, error: 'Not found (already deleted?)' }); return false; } return true; });
      // no checks to run: try all in one go; if something is linked, fall back to one by one
      if (!res.beforeDelete && todo.length > 1) {
        try { await query(`DELETE FROM ${res.table} WHERE id = ANY($1::int[])`, [todo]); out.deleted_ids.push(...todo); todo = []; }
        catch (e) { if (!reason(e)) throw e; }
      }
      for (const id of todo) {
        try {
          if (res.beforeDelete) await res.beforeDelete(String(id), req);
          await query(`DELETE FROM ${res.table} WHERE id=$1`, [id]);
          out.deleted_ids.push(id);
        } catch (e) {
          const m = reason(e);
          if (!m) throw e;
          out.failed.push({ id, error: m });
        }
      }
      out.deleted = out.deleted_ids.length;
      resp.json(out);
    } catch (e) { next(e); }
  });

  r.delete('/:id', editMw, async (req, resp, next) => {
    try {
      if (res.noDelete) return notAllowed(resp, 'deleted');
      const exists = await one(`SELECT id FROM ${res.table} WHERE id=$1`, [req.params.id]);
      if (!exists) return resp.status(404).json({ error: 'Not found' });
      if (res.beforeDelete) await res.beforeDelete(req.params.id, req);
      await query(`DELETE FROM ${res.table} WHERE id=$1`, [req.params.id]);
      resp.json({ ok: true });
    } catch (e) { next(e); }
  });

  return r;
}

module.exports = { crudRouter, buildList };
