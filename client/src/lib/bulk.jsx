// Delete many records at once: tick boxes on the rows, "Delete selected" and "Delete all".
// Every record still goes through the same checks as a single delete; the ones that cannot be removed
// are listed with their reason and the rest are removed.
import { useState } from 'react';
import { Trash2, X } from 'lucide-react';
import { api } from './api';
import { Modal, toast, confirmDialog, clearLookupCache } from './ui';

/**
 * useBulkDelete({
 *   title: 'Student',            // what one record is called
 *   verb: 'Delete',              // the action word ("Deactivate" for students)
 *   allowed(row),                // which rows may be ticked (same rule as the row's own delete button)
 *   remove(ids) -> { deleted, failed:[{id, error}] }    // does the work
 *   allIds() -> ids              // every record that "Delete all" covers (the current search / filters)
 *   reload(), label(row)         // label: how a failed row is named in the result
 * })
 * returns { select, bar, modal, clear }: pass select to DataTable, put bar in the table tools, render modal.
 */
export function useBulkDelete({ title = 'record', verb = 'Delete', allowed, remove, allIds, reload, label, total }) {
  const [sel, setSel] = useState(() => new Map()); // id -> row
  const [busy, setBusy] = useState(null);
  const [result, setResult] = useState(null);
  const clear = () => setSel(new Map());
  const select = {
    has: (r) => sel.has(r.id),
    allowed,
    toggle: (r) => setSel((m) => { const n = new Map(m); if (n.has(r.id)) n.delete(r.id); else n.set(r.id, r); return n; }),
    togglePage: (rows, on) => setSel((m) => { const n = new Map(m); rows.forEach((r) => (on ? n.set(r.id, r) : n.delete(r.id))); return n; }),
  };
  const plural = (n) => `${n} ${title.toLowerCase()}${n === 1 ? '' : 's'}`;
  const lower = verb.toLowerCase();

  const run = async (ids, names) => {
    const out = { deleted: 0, failed: [] };
    for (let i = 0; i < ids.length; i += 200) {
      setBusy(`${verb === 'Delete' ? 'Deleting' : verb + 'ing'}… ${Math.min(i + 200, ids.length)} / ${ids.length}`);
      const r = await remove(ids.slice(i, i + 200));
      out.deleted += r.deleted || 0;
      out.failed.push(...(r.failed || []));
    }
    out.failed = out.failed.map((f) => ({ ...f, name: names.get(f.id) || `#${f.id}` }));
    return out;
  };
  const finish = (out) => {
    clearLookupCache(); clear(); reload?.();
    if (out.failed.length) setResult(out);
    else toast.success(`${out.deleted} ${title.toLowerCase()}${out.deleted === 1 ? '' : 's'} ${lower === 'delete' ? 'deleted' : lower + 'd'}`);
  };

  const deleteSelected = async () => {
    const ids = [...sel.keys()];
    if (!ids.length) return;
    if (!(await confirmDialog(`${verb} the ${plural(ids.length)} you ticked?${lower === 'delete' ? ' This cannot be undone.' : ''}`, { okText: `${verb} ${ids.length}` }))) return;
    try {
      const names = new Map([...sel.values()].map((r) => [r.id, label ? label(r) : r.name || r.title || `#${r.id}`]));
      finish(await run(ids, names));
    } catch (e) { toast.error(e); } finally { setBusy(null); }
  };
  const deleteAll = async () => {
    try {
      setBusy('Finding the records…');
      const rows = await allIds();
      const ok = allowed ? rows.filter(allowed) : rows;
      setBusy(null);
      if (!ok.length) return toast.error(`Nothing here can be ${lower === 'delete' ? 'deleted' : lower + 'd'}`);
      const skipped = rows.length - ok.length;
      if (!(await confirmDialog(<>{verb} <b>all {plural(ok.length)}</b> in this list (with the search and filters you have now)?{skipped ? ` ${skipped} that cannot be ${lower === 'delete' ? 'deleted' : lower + 'd'} are left out.` : ''}{lower === 'delete' ? ' This cannot be undone.' : ''}</>,
        { okText: `${verb} all ${ok.length}`, typeText: ok.length > 1 ? verb.toUpperCase() : undefined, title: `${verb} all` }))) return;
      const names = new Map(ok.map((r) => [r.id, label ? label(r) : r.name || r.title || `#${r.id}`]));
      finish(await run(ok.map((r) => r.id), names));
    } catch (e) { toast.error(e); } finally { setBusy(null); }
  };

  const n = sel.size;
  const bar = (
    <>
      {n > 0 && <span className="small"><b>{n}</b> ticked <button className="btn btn-ghost btn-xs" title="Clear the ticks" onClick={clear}><X size={13} /></button></span>}
      {n > 0 && <button className="btn btn-sm btn-danger" disabled={!!busy} onClick={deleteSelected}><Trash2 size={14} /> {verb} selected ({n})</button>}
      {(total == null || total > 0) && <button className="btn btn-sm btn-ghost" style={{ color: 'var(--danger)' }} disabled={!!busy} onClick={deleteAll} title={`${verb} every record in this list (with the current search and filters)`}><Trash2 size={14} /> {verb} all</button>}
      {busy && <span className="small muted">{busy}</span>}
    </>
  );
  const modal = (
    <Modal open={!!result} onClose={() => setResult(null)} title={`${result?.deleted ?? 0} ${lower === 'delete' ? 'deleted' : lower + 'd'}, ${result?.failed.length ?? 0} could not be`}
      footer={<button className="btn btn-primary" onClick={() => setResult(null)}>OK</button>}>
      {result && <>
        <p className="small" style={{ marginTop: 0 }}>These were left as they are, for the reason shown:</p>
        <div className="table-wrap" style={{ maxHeight: 360, overflow: 'auto' }}><table className="table">
          <thead><tr><th>{title}</th><th>Why</th></tr></thead>
          <tbody>{result.failed.map((f) => <tr key={f.id}><td>{f.name}</td><td className="small" style={{ color: 'var(--danger)' }}>{f.error}</td></tr>)}</tbody>
        </table></div>
      </>}
    </Modal>
  );
  return { select, bar, modal, clear, count: n };
}

// the usual remover for pages that have no bulk endpoint: one request per record, reasons collected
export const oneByOne = (url) => async (ids) => {
  const out = { deleted: 0, failed: [] };
  for (const id of ids) {
    try { await api.del(url(id)); out.deleted++; } catch (e) { out.failed.push({ id, error: e.message || String(e) }); }
  }
  return out;
};

// every row of a paged list (for "Delete all"), following the same search and filters
export async function fetchAll(url, params, key = 'rows') {
  const rows = [];
  for (let page = 1; page <= 50; page++) {
    const d = await api.get(url, { ...params, page, limit: 2000 });
    const list = Array.isArray(d) ? d : d[key] || [];
    rows.push(...list);
    if (Array.isArray(d) || list.length < 2000 || rows.length >= (d.total ?? 0)) break;
  }
  return rows;
}
