import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { Empty, Loading } from './ui';

export function DataTable({ columns, rows, loading, onRowClick, actions, tools, page, total, limit, onPage, empty, footer, rowKey = 'id', rowClass }) {
  const pages = total && limit ? Math.max(1, Math.ceil(total / limit)) : 1;
  return (
    <div className="card">
      {tools && <div className="table-tools no-print">{tools}</div>}
      <div className="table-wrap">
        {loading && !rows?.length ? <Loading /> : !rows?.length ? <Empty text={empty} /> : (
          <table className="table">
            <thead>
              <tr>
                {columns.map((c) => <th key={c.key || c.label} className={c.num ? 'num' : ''} style={c.width ? { width: c.width } : undefined}>{c.label}</th>)}
                {actions && <th className="no-print" />}
              </tr>
            </thead>
            <tbody style={{ opacity: loading ? 0.5 : 1 }}>
              {rows.map((r, i) => (
                <tr key={r[rowKey] ?? i} className={`${onRowClick ? 'clickable' : ''} ${rowClass ? rowClass(r) : ''}`} onClick={onRowClick ? () => onRowClick(r) : undefined}>
                  {columns.map((c) => <td key={c.key || c.label} className={`${c.num ? 'num' : ''} ${c.className || ''}`}>{c.render ? c.render(r, i) : (r[c.key] ?? '—')}</td>)}
                  {actions && <td className="actions-cell no-print" onClick={(e) => e.stopPropagation()}>{actions(r)}</td>}
                </tr>
              ))}
            </tbody>
            {footer && <tfoot>{footer}</tfoot>}
          </table>
        )}
      </div>
      {onPage && total > 0 && (
        <div className="table-foot no-print">
          <span>Showing {(page - 1) * limit + 1}–{Math.min(page * limit, total)} of {total}</span>
          <div className="row">
            <button className="btn btn-sm" disabled={page <= 1} onClick={() => onPage(page - 1)}><ChevronLeft size={15} /></button>
            <span className="small">Page {page} / {pages}</span>
            <button className="btn btn-sm" disabled={page >= pages} onClick={() => onPage(page + 1)}><ChevronRight size={15} /></button>
          </div>
        </div>
      )}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder = 'Search…' }) {
  return (
    <div className="search-box">
      <Search size={16} />
      <input className="input" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </div>
  );
}

export function exportCSV(filename, columns, rows) {
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = columns.map((c) => esc(c.label)).join(',');
  const body = rows.map((r) => columns.map((c) => esc(c.csv ? c.csv(r) : typeof r[c.key] === 'object' ? '' : r[c.key])).join(',')).join('\n');
  const blob = new Blob(['﻿' + head + '\n' + body], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename + '.csv';
  a.click();
}
