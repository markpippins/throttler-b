/**
 * SurfaceBuilderModel — Phase 5 slice P5-B (pure data, no DOM).
 *
 * Palette + placement over the P5-A `SurfaceLayoutModel`: the palette is
 * fed from `widgetAbsorption` and curated to the five ruled relics (D4),
 * placement appends a role to a region and emits DesignIR nodes through
 * `toDesignIR`, and the fixture VFS (D2) holds exactly one authored surface
 * in memory. No persistence, no mount, no event wiring — those are
 * P5-C/D/E and out of scope for this slice.
 *
 * Invariants (decision record 56d52847):
 * - Plain relics only (D3): every palette entry must be a leaf — no
 *   `composition` (hence no `CompositionSchema` / `SlotHost`) and no wired
 *   `endpoints` (props-only, fixture-first). A palette entry that is a host
 *   or carries an endpoint is refused at palette construction, so the
 *   pinned data-vis filter pair cannot be disturbed by this module.
 * - Palette breadth (D4): exactly the five ruled relic ids, in authored
 *   order. Anything else is refused.
 * - Validation never throws a bare `Error`: all failures are typed
 *   `SurfaceBuilderError` with a stable `code`.
 */

import type { CapabilityId } from '@nexus/projection-core';
import type { AbsorbedWidget } from '../types';
import {
  createSurfaceLayoutModel,
  serializeSurfaceLayoutModel,
  deserializeSurfaceLayoutModel,
  toDesignIR,
  type LayoutDesignIR,
  type SurfaceLayoutModel,
} from './surfaceLayoutModel';

/**
 * The five ruled palette entries (D4), in authored order. These are the
 * only relics an authored surface may place.
 */
export const BUILDER_PALETTE_RELIC_IDS = [
  'relic-hierarchy-navigator',
  'relic-scd4-document-inspector',
  'relic-aggregate-platform-visualizer',
  'relic-wr-reducer-board',
  'relic-gestalt-pressure-tables',
] as const;

export type BuilderPaletteRelicId = (typeof BUILDER_PALETTE_RELIC_IDS)[number];

export type SurfaceBuilderErrorCode =
  | 'UNKNOWN_RELIC'
  | 'NOT_IN_PALETTE'
  | 'HOST_RELIC_REFUSED'
  | 'WIRED_RELIC_REFUSED'
  | 'UNKNOWN_REGION'
  | 'DUPLICATE_ROLE'
  | 'UNKNOWN_SURFACE';

export class SurfaceBuilderError extends Error {
  readonly code: SurfaceBuilderErrorCode;

  constructor(code: SurfaceBuilderErrorCode, message: string) {
    super(message);
    this.name = 'SurfaceBuilderError';
    this.code = code;
  }
}

/** One curated palette entry: the absorbed widget plus its placed-role capability. */
export interface BuilderPaletteEntry {
  relicId: string;
  name: string;
  description: string;
  componentName: string;
  capability: CapabilityId;
}

function isPaletteRelicId(id: string): id is BuilderPaletteRelicId {
  return (BUILDER_PALETTE_RELIC_IDS as readonly string[]).includes(id);
}

/**
 * Builds the curated palette from the absorption registry. Only the five
 * ruled ids are considered; each must exist, must be a leaf (no
 * `composition`), and must be props-only (`endpoints` empty) — otherwise
 * the palette construction fails, because a host or a wired relic in an
 * authored surface would violate D3.
 */
export function buildBuilderPalette(widgets: AbsorbedWidget[]): BuilderPaletteEntry[] {
  const byId = new Map(widgets.map((widget) => [widget.id, widget]));
  const entries: BuilderPaletteEntry[] = [];
  for (const relicId of BUILDER_PALETTE_RELIC_IDS) {
    const widget = byId.get(relicId);
    if (!widget) {
      throw new SurfaceBuilderError(
        'UNKNOWN_RELIC',
        `[SurfaceBuilder] palette relic "${relicId}" is not in the absorption registry`,
      );
    }
    if (widget.composition !== undefined) {
      throw new SurfaceBuilderError(
        'HOST_RELIC_REFUSED',
        `[SurfaceBuilder] palette relic "${relicId}" declares a CompositionSchema; authored surfaces are plain-relics-only (D3)`,
      );
    }
    if (widget.endpoints.length > 0) {
      throw new SurfaceBuilderError(
        'WIRED_RELIC_REFUSED',
        `[SurfaceBuilder] palette relic "${relicId}" declares ${widget.endpoints.length} endpoint(s); authored surfaces are props-only, fixture-first`,
      );
    }
    const capability = widget.capabilities[0];
    if (capability === undefined) {
      throw new SurfaceBuilderError(
        'UNKNOWN_RELIC',
        `[SurfaceBuilder] palette relic "${relicId}" declares no capability`,
      );
    }
    entries.push({
      relicId,
      name: widget.name,
      description: widget.description,
      componentName: widget.componentName,
      capability,
    });
  }
  return entries;
}

/** The seed surface every fixture VFS starts from: an empty main + sidebar. */
export function seedBuilderSurface(surfaceId = 'authored-surface'): SurfaceLayoutModel {
  return createSurfaceLayoutModel({
    version: 1,
    surfaceId,
    name: 'Authored Surface (fixture)',
    regions: [
      { id: 'main', kind: 'main', placements: [] },
      { id: 'sidebar', kind: 'sidebar', placements: [] },
    ],
  });
}

/**
 * Places a palette relic into a region. Pure: the input model is never
 * mutated. The new role id is `role-<relicId>` (suffixed `-2`, `-3`, … if
 * the same relic is placed again), so authored order is placement order.
 * Throws `SurfaceBuilderError` for an unknown/non-palette relic or an
 * unknown region.
 */
export function placeRelic(
  model: SurfaceLayoutModel,
  relicId: string,
  regionId: string,
  palette: BuilderPaletteEntry[],
): SurfaceLayoutModel {
  if (!isPaletteRelicId(relicId)) {
    throw new SurfaceBuilderError(
      'NOT_IN_PALETTE',
      `[SurfaceBuilder] relic "${relicId}" is not in the five-relic palette (D4)`,
    );
  }
  const entry = palette.find((candidate) => candidate.relicId === relicId);
  if (!entry) {
    throw new SurfaceBuilderError(
      'UNKNOWN_RELIC',
      `[SurfaceBuilder] palette has no entry for "${relicId}"`,
    );
  }
  const region = model.regions.find((candidate) => candidate.id === regionId);
  if (!region) {
    throw new SurfaceBuilderError(
      'UNKNOWN_REGION',
      `[SurfaceBuilder] unknown region "${regionId}"`,
    );
  }

  const base = `role-${relicId}`;
  const used = new Set(model.regions.flatMap((r) => r.placements.map((p) => p.roleId)));
  let roleId = base;
  let suffix = 2;
  while (used.has(roleId)) {
    roleId = `${base}-${suffix}`;
    suffix += 1;
  }

  const next = deserializeSurfaceLayoutModel(serializeSurfaceLayoutModel(model));
  const target = next.regions.find((candidate) => candidate.id === regionId);
  if (!target) {
    throw new SurfaceBuilderError(
      'UNKNOWN_REGION',
      `[SurfaceBuilder] unknown region "${regionId}"`,
    );
  }
  target.placements.push({ roleId, capability: entry.capability });
  return createSurfaceLayoutModel(next);
}

/** Emits the DesignIR document for a placed model (P5-A serialization). */
export function builderToDesignIR(model: SurfaceLayoutModel): LayoutDesignIR {
  return toDesignIR(model);
}

/**
 * In-memory / fixture VFS (D2): holds authored surface models by id.
 * Every read and write deep-copies through canonical JSON, so callers
 * cannot alias into stored state. No filesystem, no network, no mount.
 */
export interface FixtureVfs {
  save(model: SurfaceLayoutModel): void;
  load(surfaceId: string): SurfaceLayoutModel;
  list(): string[];
  clear(): void;
}

export function createFixtureVfs(): FixtureVfs {
  const store = new Map<string, SurfaceLayoutModel>();
  return {
    save(model: SurfaceLayoutModel): void {
      store.set(model.surfaceId, deserializeSurfaceLayoutModel(serializeSurfaceLayoutModel(model)));
    },
    load(surfaceId: string): SurfaceLayoutModel {
      const stored = store.get(surfaceId);
      if (!stored) {
        throw new SurfaceBuilderError(
          'UNKNOWN_SURFACE',
          `[SurfaceBuilder] fixture VFS has no surface "${surfaceId}"`,
        );
      }
      return deserializeSurfaceLayoutModel(serializeSurfaceLayoutModel(stored));
    },
    list(): string[] {
      return [...store.keys()].sort();
    },
    clear(): void {
      store.clear();
    },
  };
}
