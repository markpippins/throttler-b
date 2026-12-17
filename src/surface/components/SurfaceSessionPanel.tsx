import React from 'react';

import type { SurfaceSessionEntry } from '../core/surfaceSession';

export interface SurfaceSessionPanelProps {
  surfaceEntries: readonly SurfaceSessionEntry[];
  activeSurfaceKey: string | null;
  onSwitchEntry: (key: string) => void;
  onDuplicateActive: () => void;
}

/**
 * Open-surfaces session panel extracted from `SurfaceBuilder`.
 * Every `data-*` marker and handler is preserved.
 */
export const SurfaceSessionPanel: React.FC<SurfaceSessionPanelProps> = ({
  surfaceEntries,
  activeSurfaceKey,
  onSwitchEntry,
  onDuplicateActive,
}) => {
  return (
    <section data-surface-session aria-label="Open surfaces" className="space-y-2">
      <h3 className="text-sm font-bold text-foreground">Open surfaces — session editing (item 5)</h3>
      <p className="text-[11px] text-muted-foreground">
        Surfaces opened, saved or copied in this session stay editable side by side. Switching
        keeps each surface model and its unsaved edits in memory; only Save changes and Save as
        new write browser storage. Helpers receive the active surface target, never a tab.
      </p>
      {surfaceEntries.length > 0 || activeSurfaceKey !== null ? (
        <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Open surfaces">
          {surfaceEntries.map((entry) => (
            <button
              key={entry.key}
              type="button"
              role="tab"
              aria-selected={entry.key === activeSurfaceKey}
              data-surface-session-open={entry.key}
              data-surface-session-kind={entry.kind}
              data-surface-session-active={entry.key === activeSurfaceKey ? 'true' : 'false'}
              data-surface-session-dirty={entry.dirty ? 'true' : 'false'}
              onClick={() => onSwitchEntry(entry.key)}
              className={
                entry.key === activeSurfaceKey
                  ? 'rounded-md border border-primary/40 bg-primary/10 px-2 py-1 text-xs font-semibold text-primary'
                  : 'rounded-md border border-border/60 bg-muted/20 px-2 py-1 text-xs font-semibold text-foreground hover:border-primary/40'
              }
            >
              {entry.name}
              {entry.dirty ? ' • unsaved' : ''}
            </button>
          ))}
          <button
            type="button"
            data-surface-session-duplicate
            disabled={activeSurfaceKey === null}
            onClick={onDuplicateActive}
            className="rounded-md border border-border/60 bg-muted/20 px-2 py-1 text-xs font-semibold text-foreground hover:border-primary/40 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Duplicate open surface
          </button>
        </div>
      ) : (
        <p data-surface-session-empty className="text-[11px] text-muted-foreground">
          No library surface is open yet — the seeded canvas is the active draft.
        </p>
      )}
    </section>
  );
};

export default SurfaceSessionPanel;
