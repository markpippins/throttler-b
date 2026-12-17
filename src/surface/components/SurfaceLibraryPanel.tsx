import React from 'react';

import type { SurfaceLibraryEntry, SurfaceLibraryPreview } from '../core/surfaceLibrary';

export interface SurfaceLibraryPanelProps {
  libraryEntries: readonly SurfaceLibraryEntry[];
  libraryName: string;
  onLibraryNameChange: (value: string) => void;
  activeLibraryId: string | null;
  onSaveNew: () => void;
  onSaveEdits: () => void;
  onRenameActive: () => void;
  onOpen: (id: string) => void;
  onMove: (id: string, direction: 'up' | 'down') => void;
  onDuplicate: (id: string) => void;
  onExport: (id: string) => void;
  onDelete: (id: string) => void;
  canPreview: boolean;
  onPreview: (id: string) => void;
  importText: string;
  onImportTextChange: (value: string) => void;
  onImport: () => void;
  preview: SurfaceLibraryPreview | null;
  previewStatus: string | null;
  libraryStatus: string | null;
}

/**
 * Named-surface library panel extracted from `SurfaceBuilder`.
 * Every `data-*` marker and handler is preserved.
 */
export const SurfaceLibraryPanel: React.FC<SurfaceLibraryPanelProps> = ({
  libraryEntries,
  libraryName,
  onLibraryNameChange,
  activeLibraryId,
  onSaveNew,
  onSaveEdits,
  onRenameActive,
  onOpen,
  onMove,
  onDuplicate,
  onExport,
  onDelete,
  canPreview,
  onPreview,
  importText,
  onImportTextChange,
  onImport,
  preview,
  previewStatus,
  libraryStatus,
}) => {
  return (
    <section data-surface-library aria-label="Named surface library" className="space-y-2">
      <h3 className="text-sm font-bold text-foreground">Surface library — named surfaces in browser storage (P5-J)</h3>
      <p className="text-[11px] text-muted-foreground">
        Each name stores its own compiled ViewSpec and DesignIR as a P5-E bundle. Saving compiles
        the current canvas and refuses an incomplete mount; opening a name re-runs the same
        verified restore (complete mount, DesignIR validation, host pin, drift check). The
        single-slot save/load below still works unchanged.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          data-library-name
          aria-label="Surface name"
          value={libraryName}
          onChange={(event) => onLibraryNameChange(event.target.value)}
          placeholder="Surface name"
          className="rounded-md border border-border/60 bg-muted/20 px-2 py-1 text-xs text-foreground"
        />
        <button
          type="button"
          data-library-save
          onClick={onSaveNew}
          className="px-2.5 py-1.5 rounded-md bg-primary/10 border border-primary/20 text-primary text-xs font-semibold hover:bg-primary/20"
        >
          Save as new surface
        </button>
        <button
          type="button"
          data-library-save-edits
          disabled={activeLibraryId === null}
          onClick={onSaveEdits}
          className="px-2.5 py-1.5 rounded-md bg-primary/10 border border-primary/20 text-primary text-xs font-semibold hover:bg-primary/20 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          Save changes
        </button>
        <button
          type="button"
          data-library-rename
          disabled={activeLibraryId === null}
          onClick={onRenameActive}
          className="px-2.5 py-1.5 rounded-md bg-primary/10 border border-primary/20 text-primary text-xs font-semibold hover:bg-primary/20 disabled:opacity-50 disabled:cursor-not-allowed"
        >
          Rename active
        </button>
        <span data-library-active className="text-[10px] font-mono text-muted-foreground">
          active: {activeLibraryId ?? 'none'}
        </span>
      </div>
      {libraryEntries.length === 0 ? (
        <p data-library-empty className="text-[11px] text-muted-foreground">
          No named surfaces yet — the canvas above is the seeded default.
        </p>
      ) : (
        <ul data-library-list className="space-y-1">
          {libraryEntries.map((entry) => (
            <li
              key={entry.id}
              data-library-entry={entry.id}
              data-library-entry-name={entry.name}
              data-library-entry-active={entry.id === activeLibraryId ? 'true' : 'false'}
              className="flex flex-wrap items-center gap-2 rounded-md border border-border/60 bg-muted/20 px-2 py-1"
            >
              <button
                type="button"
                data-library-open={entry.id}
                onClick={() => onOpen(entry.id)}
                className="text-xs font-semibold text-foreground hover:text-primary"
              >
                {entry.name}
              </button>
              <span className="text-[10px] font-mono text-muted-foreground">
                {entry.bundle.viewSpec.widgets.length} widget(s) · saved {entry.savedAt}
              </span>
              <button
                type="button"
                data-library-move-up={entry.id}
                onClick={() => onMove(entry.id, 'up')}
                aria-label={`Move ${entry.name} up`}
                className="text-[11px] font-mono text-muted-foreground hover:text-primary"
              >
                ↑
              </button>
              <button
                type="button"
                data-library-move-down={entry.id}
                onClick={() => onMove(entry.id, 'down')}
                aria-label={`Move ${entry.name} down`}
                className="text-[11px] font-mono text-muted-foreground hover:text-primary"
              >
                ↓
              </button>
              <button
                type="button"
                data-library-duplicate={entry.id}
                onClick={() => onDuplicate(entry.id)}
                className="text-[10px] font-semibold text-foreground hover:text-primary"
              >
                Duplicate
              </button>
              <button
                type="button"
                data-library-export={entry.id}
                onClick={() => onExport(entry.id)}
                className="text-[10px] font-semibold text-foreground hover:text-primary"
              >
                Export
              </button>
              {canPreview ? (
                <button
                  type="button"
                  data-library-preview={entry.id}
                  onClick={() => onPreview(entry.id)}
                  className="text-[10px] font-semibold text-foreground hover:text-primary"
                >
                  Preview
                </button>
              ) : null}
              <button
                type="button"
                data-library-delete={entry.id}
                onClick={() => onDelete(entry.id)}
                className="ml-auto text-[10px] font-semibold text-red-600 dark:text-red-400 hover:underline"
              >
                Delete
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="space-y-1">
        <textarea
          data-library-import
          aria-label="Surface export or import JSON"
          value={importText}
          onChange={(event) => onImportTextChange(event.target.value)}
          placeholder="Export a surface, or paste exported JSON here to import it"
          rows={3}
          className="w-full rounded-md border border-border/60 bg-muted/20 px-2 py-1 text-[11px] font-mono text-foreground"
        />
        <button
          type="button"
          data-library-import-run
          onClick={onImport}
          className="px-2.5 py-1.5 rounded-md bg-primary/10 border border-primary/20 text-primary text-xs font-semibold hover:bg-primary/20"
        >
          Import surface
        </button>
      </div>
      {previewStatus !== null && (
        <p role="status" data-library-preview-status className="text-xs font-semibold text-muted-foreground">
          {previewStatus}
        </p>
      )}
      {preview !== null && (
        <div
          data-library-preview-panel={preview.id}
          aria-label={`Preview of ${preview.name}`}
          className="space-y-1 rounded-lg border border-border/60 bg-muted/20 p-2.5"
        >
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
            <span className="font-semibold text-foreground">{preview.name}</span>
            <span className="text-muted-foreground">
              {preview.widgetCount} widget(s) · {preview.nodeCount} node(s) · {preview.roleCount}{' '}
              role(s)
            </span>
            <span className="text-muted-foreground">saved {preview.savedAt}</span>
          </div>
          <ul className="space-y-0.5">
            {preview.widgets.map((widget) => (
              <li
                key={widget.id}
                data-preview-widget={widget.id}
                className="text-[11px] font-mono text-foreground"
              >
                {widget.id} → {widget.type}
              </li>
            ))}
          </ul>
          <p className="text-[10px] text-muted-foreground">
            Read-only preview of the saved bundle — nothing was opened or changed.
          </p>
        </div>
      )}
      {libraryStatus !== null && (
        <p role="status" data-library-status className="text-xs font-semibold text-muted-foreground">
          {libraryStatus}
        </p>
      )}
    </section>
  );
};

export default SurfaceLibraryPanel;
