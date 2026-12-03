import React from 'react';

import type { EntitySelection, HealthStatus } from '../types';

/** Status → the two-channel treatment the surface already uses (EAC-4: colour + pattern). */
const STATUS_STYLE: Record<HealthStatus, { label: string; className: string; stroke: string }> = {
  healthy: {
    label: 'healthy',
    className: 'border-solid border-emerald-600/50 bg-emerald-500/10 text-emerald-600',
    stroke: 'solid',
  },
  degraded: {
    label: 'degraded',
    className: 'border-dashed border-amber-600/70 bg-amber-500/10 text-amber-600',
    stroke: 'dashed',
  },
  critical: {
    label: 'critical',
    className: 'border-double border-rose-600/80 bg-rose-500/10 text-rose-600',
    stroke: 'double',
  },
  unknown: {
    label: 'unknown',
    className: 'border-dotted border-slate-500/70 bg-slate-500/10 text-slate-500',
    stroke: 'dotted',
  },
};

export interface TableColumn<T> {
  key: string;
  header: string;
  render: (row: T) => React.ReactNode;
  /** Right-align numeric columns. */
  numeric?: boolean;
}

export interface TableBaseProps<T> {
  /** Domain name, also the `data-domain` hook a test reads. */
  domain: 'system' | 'service' | 'server' | 'deployment';
  title: string;
  rows: readonly T[];
  columns: readonly TableColumn<T>[];
  rowId: (row: T) => string;
  selectedId?: string;
  onSelect?: (selection: EntitySelection) => void;
}

/**
 * One domain table. Selection is a single row per table and is reported upward
 * as an `EntitySelection`; the table never filters its own rows (design note §2:
 * the selection narrows the other domains, not the one clicked).
 */
export function TableBase<T>({
  domain,
  title,
  rows,
  columns,
  rowId,
  selectedId,
  onSelect,
}: TableBaseProps<T>): React.ReactElement {
  return (
    <section
      data-domain={domain}
      data-row-count={rows.length}
      className="flex flex-col gap-1 rounded-lg border border-border/60 bg-surface/60 p-2"
    >
      <header className="flex items-center justify-between gap-2">
        <span className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
          {title}
        </span>
        <span className="font-mono text-[10px] text-muted-foreground/80">{rows.length}</span>
      </header>

      {rows.length === 0 ? (
        <p data-empty="true" className="px-1 py-1.5 text-xs text-muted-foreground/70">
          No {title.toLowerCase()} in the current selection
        </p>
      ) : (
        <table className="w-full text-left text-xs">
          <thead>
            <tr className="text-[10px] uppercase text-muted-foreground/80">
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={`px-1 py-1 font-normal ${column.numeric ? 'text-right' : ''}`}
                >
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const id = rowId(row);
              const selected = selectedId === id;
              return (
                <tr
                  key={id}
                  data-row-id={id}
                  data-selected={selected ? 'true' : 'false'}
                  onClick={() => onSelect?.({ kind: domain, id })}
                  className={`cursor-pointer border-t border-border/40 ${
                    selected ? 'bg-accent/10' : 'hover:bg-surface/80'
                  }`}
                >
                  {columns.map((column) => (
                    <td
                      key={column.key}
                      className={`px-1 py-1 ${column.numeric ? 'text-right font-mono' : ''}`}
                    >
                      {column.render(row)}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

/** Status badge carrying colour + stroke pattern, so the claim is never colour-only. */
export function StatusBadge({ status }: { status: HealthStatus }): React.ReactElement {
  const style = STATUS_STYLE[status];
  return (
    <span
      data-status={status}
      data-stroke-pattern={style.stroke}
      className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${style.className}`}
    >
      {style.label}
    </span>
  );
}

export default TableBase;
