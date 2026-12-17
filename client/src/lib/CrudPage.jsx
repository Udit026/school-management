import { useEffect, useState } from 'react';
import { Plus, Pencil, Trash2, Download } from 'lucide-react';
import { api } from './api';
import { useAuth } from './auth';
import { DataTable, SearchBox, exportCSV } from './DataTable';
import { FormFields, LookupSelect, SectionSelect, validate } from './Form';
import { Modal, PageHeader, toast, confirmDialog, useDebounce, clearLookupCache } from './ui';
import { useBulkDelete, fetchAll } from './bulk';

/**
 * Generic list + create/edit/delete page backed by /api/r/<resource>
 */
export function CrudTable({ resource, module, columns, fields, filters = [], baseParams = {}, title = 'Record', rowActions, onRowClick, canCreate = true, canDelete = true, canEditRow, canDeleteRow, formSize, initial = {}, transform, reloadKey, searchPlaceholder, toolsExtra, limit = 25, exportName, onSaved, bulkDelete = true }) {
  const { can } = useAuth();
  const editable = can(module, true);
  const [q, setQ] = useState('');
  const dq = useDebounce(q);
  const [f, setF] = useState({});
  const [page, setPage] = useState(1);
  const [data, setData] = useState({ rows: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [modal, setModal] = useState(null); // {mode, values}
  const [saving, setSaving] = useState(false);

  const params = { ...baseParams, ...f, q: dq, page, limit };
  const load = async () => {
    setLoading(true);
    try { setData(await api.get('/r/' + resource, params)); } catch (e) { toast.error(e); } finally { setLoading(false); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [resource, JSON.stringify(params), reloadKey]);
  const canBulk = editable && canDelete && bulkDelete;
  const firstKey = (columns.find((c) => c.key) || {}).key;
  const bulk = useBulkDelete({
    title,
    total: data.total,
    allowed: canDeleteRow,
    remove: (ids) => api.post(`/r/${resource}/bulk-delete`, { ids }),
    allIds: () => fetchAll('/r/' + resource, { ...baseParams, ...f, q: dq }),
    reload: () => { load(); onSaved?.(); },
    label: (r) => r.name || r.title || (firstKey && typeof r[firstKey] !== 'object' ? r[firstKey] : null) || `#${r.id}`,
  });
  useEffect(() => { setPage(1); bulk.clear(); }, [dq, JSON.stringify(f)]);

  const openNew = () => setModal({ mode: 'new', values: { ...initial } });
  const openEdit = (row) => setModal({ mode: 'edit', values: { ...row } });

  const save = async () => {
    const err = validate(fields, modal.values);
    if (err) return toast.error(err);
    setSaving(true);
    try {
      let body = {};
      for (const fl of fields) if (fl.name in modal.values) body[fl.name] = modal.values[fl.name];
      if (transform) body = transform(body, modal);
      if (modal.mode === 'new') await api.post('/r/' + resource, body);
      else await api.put(`/r/${resource}/${modal.values.id}`, body);
      toast.success(`${title} ${modal.mode === 'new' ? 'created' : 'updated'}`);
      setModal(null);
      clearLookupCache();
      load();
      onSaved?.();
    } catch (e) { toast.error(e); } finally { setSaving(false); }
  };

  const remove = async (row) => {
    if (!(await confirmDialog(`Delete this ${title.toLowerCase()}? This cannot be undone.`, { okText: 'Delete' }))) return;
    try { await api.del(`/r/${resource}/${row.id}`); toast.success('Deleted'); clearLookupCache(); load(); } catch (e) { toast.error(e); }
  };

  const doExport = async () => {
    try {
      const all = await api.get('/r/' + resource, { ...params, page: 1, limit: 2000 });
      exportCSV(exportName || resource, columns.filter((c) => c.key || c.csv), all.rows);
    } catch (e) { toast.error(e); }
  };

  return (
    <>
      <DataTable
        columns={columns}
        rows={data.rows}
        loading={loading}
        page={page}
        total={data.total}
        limit={limit}
        onPage={setPage}
        onRowClick={onRowClick}
        select={canBulk ? bulk.select : undefined}
        tools={
          <>
            <SearchBox value={q} onChange={setQ} placeholder={searchPlaceholder} />
            {filters.map((fl) => (
              <div key={fl.name} style={{ minWidth: 160 }}>
                {fl.type === 'section'
                  ? <SectionSelect small allowAll courseId={f[fl.course || 'course_id']} value={f[fl.name] || ''} onChange={(v) => setF((s) => ({ ...s, [fl.name]: v }))} />
                  : fl.type === 'lookup'
                  ? <LookupSelect small lookup={fl.lookup} params={fl.lookupParams} value={f[fl.name] || ''} placeholder={fl.label} onChange={(v) => setF((s) => ({ ...s, [fl.name]: v }))} />
                  : fl.type === 'date'
                    ? <input type="date" className="input input-sm" title={fl.label} value={f[fl.name] || ''} onChange={(e) => setF((s) => ({ ...s, [fl.name]: e.target.value }))} />
                    : (
                      <select className="input input-sm" value={f[fl.name] || ''} onChange={(e) => setF((s) => ({ ...s, [fl.name]: e.target.value }))}>
                        <option value="">{fl.label}: All</option>
                        {fl.options.map((o) => typeof o === 'string' ? <option key={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>)}
                      </select>
                    )}
              </div>
            ))}
            {toolsExtra}
            <div className="grow" />
            {canBulk && bulk.bar}
            <button className="btn btn-sm" onClick={doExport}><Download size={15} /> Export</button>
            {editable && canCreate && fields && <button className="btn btn-primary btn-sm" onClick={openNew}><Plus size={15} /> Add {title}</button>}
          </>
        }
        actions={(editable && fields) || rowActions ? (row) => (
          <div className="row" style={{ justifyContent: 'flex-end', gap: 4 }}>
            {rowActions?.(row, load)}
            {editable && fields && (!canEditRow || canEditRow(row)) && <button className="btn btn-ghost btn-xs" title="Edit" onClick={() => openEdit(row)}><Pencil size={14} /></button>}
            {editable && canDelete && (!canDeleteRow || canDeleteRow(row)) && <button className="btn btn-ghost btn-xs" title="Delete" onClick={() => remove(row)} style={{ color: 'var(--danger)' }}><Trash2 size={14} /></button>}
          </div>
        ) : null}
      />
      {canBulk && bulk.modal}
      <Modal open={!!modal} onClose={() => setModal(null)} title={`${modal?.mode === 'new' ? 'Add' : 'Edit'} ${title}`} size={formSize}
        footer={<><button className="btn" onClick={() => setModal(null)}>Cancel</button><button className="btn btn-primary" disabled={saving} onClick={save}>{saving ? 'Saving…' : 'Save'}</button></>}>
        {modal && <FormFields fields={fields} values={modal.values} setValues={(fn) => setModal((m) => ({ ...m, values: typeof fn === 'function' ? fn(m.values) : fn }))} />}
      </Modal>
    </>
  );
}

export function CrudPage({ heading, subtitle, children, headerExtra, ...props }) {
  return (
    <>
      <PageHeader title={heading} subtitle={subtitle}>{headerExtra}</PageHeader>
      {children}
      <CrudTable {...props} />
    </>
  );
}
