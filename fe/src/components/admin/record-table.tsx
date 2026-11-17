import type { ReactNode } from 'react';
import { Button } from '../ui/controls';

type Row = { key: string; cells: ReactNode[] };

export function AdminRecordTable({
  label,
  columns,
  rows,
}: {
  label: string;
  columns: string[];
  rows: Row[];
}) {
  if (!rows.length) return null;
  return (
    <div className="admin-records">
      <table role="table" aria-label={label}>
        <thead role="rowgroup">
          <tr role="row">
            {columns.map((column) => (
              <th key={column} scope="col" role="columnheader">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {rows.map(({ key, cells }) => (
            <tr key={key} role="row">
              {cells.map((cell, index) => (
                <td key={columns[index]} role="cell" data-primary={index === 0}>
                  {index > 0 && (
                    <span aria-hidden="true" className="admin-cell-label">
                      {columns[index]}
                    </span>
                  )}
                  <div className="min-w-0">{cell}</div>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function AdminPager({
  label,
  page,
  more,
  disabled,
  onBack,
  onNext,
}: {
  label: string;
  page: number;
  more: boolean;
  disabled: boolean;
  onBack: () => void;
  onNext: () => void;
}) {
  if (page === 1 && !more) return null;
  return (
    <nav
      aria-label={label}
      className="mt-3 flex flex-wrap items-center gap-2 text-sm"
    >
      {page > 1 && (
        <Button variant="secondary" disabled={disabled} onClick={onBack}>
          Sebelumnya
        </Button>
      )}
      <span className="px-2 text-text-muted">Halaman {page}</span>
      {more && (
        <Button variant="secondary" disabled={disabled} onClick={onNext}>
          Berikutnya
        </Button>
      )}
    </nav>
  );
}
