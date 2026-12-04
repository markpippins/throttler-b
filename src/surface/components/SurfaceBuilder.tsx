import React, { useMemo, useState } from 'react';
import { widgetAbsorptionService } from '../widgetAbsorption';
import {
  buildBuilderPalette,
  builderToDesignIR,
  createFixtureVfs,
  placeRelic,
  seedBuilderSurface,
  SurfaceBuilderError,
  type FixtureVfs,
} from '../core/surfaceBuilderModel';
import type { SurfaceLayoutModel } from '../core/surfaceLayoutModel';

export interface SurfaceBuilderProps {
  /** Override the fixture VFS (tests). Defaults to a fresh in-memory store. */
  vfs?: FixtureVfs;
  /** Called with the emitted DesignIR whenever a placement succeeds. */
  onEmitDesignIR?: (designIR: unknown) => void;
}

/**
 * Phase 5 slice P5-B — palette + placement.
 *
 * The palette is fed from `widgetAbsorption` and curated to the five ruled
 * read-only relics (D4). Placement has two paths:
 * - keyboard (required, #21): click a region to select it as the drop
 *   target, then click (or Tab-focus + Enter) a palette entry — the
 *   insert-via-menu path, no drag dependency;
 * - drag: palette entries are draggable, regions are drop targets.
 *
 * The placed model emits DesignIR nodes via `toDesignIR` and is held in
 * the fixture VFS (D2). No mount, no persistence, no event wiring, no
 * hosts — P5-C/D/E and D3 keep this a plain-relic surface.
 */
export const SurfaceBuilder: React.FC<SurfaceBuilderProps> = ({ vfs, onEmitDesignIR }) => {
  const palette = useMemo(
    () => buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets()),
    [],
  );
  const store = useMemo(() => vfs ?? createFixtureVfs(), [vfs]);
  const [model, setModel] = useState<SurfaceLayoutModel>(() => {
    const seed = seedBuilderSurface();
    store.save(seed);
    return store.load(seed.surfaceId);
  });
  const [targetRegionId, setTargetRegionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const designIR = useMemo(() => builderToDesignIR(model), [model]);

  const place = (relicId: string, regionId: string | null) => {
    if (regionId === null) {
      setError('Select a region first, then choose a palette relic to place.');
      return;
    }
    try {
      const next = placeRelic(model, relicId, regionId, palette);
      setModel(next);
      store.save(next);
      setError(null);
      onEmitDesignIR?.(builderToDesignIR(next));
    } catch (caught) {
      setError(
        caught instanceof SurfaceBuilderError
          ? caught.message
          : `Placement failed: ${String(caught)}`,
      );
    }
  };

  return (
    <section
      data-surface-builder
      aria-label="Surface builder (palette and placement)"
      className="mt-5 rounded-xl border border-border/70 bg-surface/80 p-4 space-y-4"
    >
      <header>
        <h2 className="text-base font-bold text-foreground">Surface Builder — palette + placement</h2>
        <p className="text-xs text-muted-foreground mt-0.5">
          Five read-only relics (D4). Select a region, then place a relic by clicking it, or
          drag a palette entry onto a region. Plain relics only — no hosts (D3).
        </p>
      </header>

      <div data-builder-palette aria-label="Relic palette" className="flex flex-wrap gap-2">
        {palette.map((entry) => (
          <button
            key={entry.relicId}
            type="button"
            data-palette-entry={entry.relicId}
            draggable
            onDragStart={(event) => {
              event.dataTransfer.setData('text/plain', entry.relicId);
            }}
            onClick={() => place(entry.relicId, targetRegionId)}
            title={`${entry.name} — ${entry.description}`}
            className="px-2.5 py-1.5 rounded-md bg-primary/10 border border-primary/20 text-primary text-xs font-semibold hover:bg-primary/20 cursor-grab"
          >
            {entry.name}
          </button>
        ))}
      </div>

      <div data-builder-regions aria-label="Builder regions" className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {model.regions.map((region) => (
          <div
            key={region.id}
            data-builder-region={region.id}
            data-active={targetRegionId === region.id ? 'true' : 'false'}
            onClick={() => setTargetRegionId(region.id)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              const relicId = event.dataTransfer.getData('text/plain');
              if (relicId) place(relicId, region.id);
            }}
            className={`rounded-xl border p-3 cursor-pointer transition-colors ${
              targetRegionId === region.id
                ? 'border-primary bg-primary/5'
                : 'border-border/60 bg-surface/60 hover:border-primary/40'
            }`}
          >
            <div className="flex items-baseline justify-between">
              <strong className="text-sm text-foreground">{region.label ?? region.id}</strong>
              <span data-region-kind={region.kind} className="text-[10px] uppercase font-bold text-muted-foreground">{region.kind}</span>
            </div>
            <ul className="mt-2 space-y-1">
              {region.placements.map((placement) => (
                <li key={placement.roleId} data-placed-role={placement.roleId} className="text-xs font-mono text-foreground">
                  {placement.roleId} <span className="text-muted-foreground">({placement.capability})</span>
                </li>
              ))}
            </ul>
            {region.placements.length === 0 && <span data-region-empty="true" className="text-xs text-muted-foreground">empty — click to select as drop target</span>}
          </div>
        ))}
      </div>

      {error !== null && (
        <p role="alert" data-builder-error className="text-xs font-semibold text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      <pre data-builder-designir aria-label="Emitted DesignIR" className="max-h-64 overflow-auto rounded-lg border border-border/60 bg-muted/20 p-3 text-[11px] font-mono text-foreground">
        {JSON.stringify(designIR, null, 2)}
      </pre>
    </section>
  );
};

export default SurfaceBuilder;
