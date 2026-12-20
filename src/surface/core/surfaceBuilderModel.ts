/**
 * SurfaceBuilderModel — Phase 5 slice P5-B (pure data, no DOM).
 *
 * Palette + placement over the P5-A `SurfaceLayoutModel`: the palette is
 * fed from `widgetAbsorption` and curated to the five ruled relics (D4),
 * placement appends a role to a region and emits DesignIR nodes through
 * `toDesignIR`, and the fixture VFS (D2) holds exactly one authored surface
 * in memory. P5-C/D add event wiring and live AST sync.
 *
 * P5-E stays host-side (decision 080eb94e, option C): authored roles are
 * pinned to widget types the runtime registry can actually instantiate,
 * every compiled widget is verified before a mount is declared complete,
 * and the compiled ViewSpec JSON can be saved/loaded in browser-local
 * storage. None of this changes the byte-identical canonical core pair.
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

import {
  CANONICAL_WIDGET_CATALOG,
  PROJECTION_CORE_IDENTITY,
  PROJECTION_PACKAGE_NAME,
  PROJECTION_PACKAGE_VERSION,
  WidgetRegistry,
  compileDesignIR,
  projectionCoreIdentity,
  validateDesignIR,
  validateViewSpec,
  type CapabilityId,
  type DensitySetting,
  type DesignIR,
  type ManifestIdentity,
  type MultiSurfaceViewSpec,
  type PriorityLevel,
  type ProjectionPackageIdentity,
  type Region,
  type ViewSpec,
} from '@nexus/projection-core';
import type { AbsorbedWidget } from '../types';
import {
  createSurfaceLayoutModel,
  serializeSurfaceLayoutModel,
  deserializeSurfaceLayoutModel,
  toDesignIR,
  validateSurfaceLayoutModel,
  type LayoutDesignIR,
  type SurfaceLayoutModel,
} from './surfaceLayoutModel';
import {
  hostRegisteredWidgetTypes,
  isHostRegisteredWidgetType,
} from './hostWidgetSeam';
import {
  hydrateEventWiring,
  isWireEdge,
  type EventWiring,
  type WireEdge,
  type WireHydrationReport,
} from './surfaceEventWiring';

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
  | 'UNKNOWN_SURFACE'
  | 'INVALID_DESIGNIR'
  | 'INCOMPLETE_MOUNT'
  | 'VIEWSPEC_NOT_FOUND'
  | 'INVALID_VIEWSPEC'
  | 'INCOMPATIBLE_NEWER_RECORD'
  | 'VIEWSPEC_DRIFT'
  | 'LIBRARY_INVALID'
  | 'LIBRARY_NOT_FOUND'
  | 'NO_TARGET'
  | 'UNKNOWN_TARGET'
  | 'NOT_LIBRARY_TARGET'
  | 'AMBIGUOUS_TARGET'
  | 'LIBRARY_EMPTY_NAME'
  | 'LIBRARY_DUPLICATE_NAME'
  | 'LIBRARY_WRITE_FAILED';

export class SurfaceBuilderError extends Error {
  readonly code: SurfaceBuilderErrorCode;

  constructor(code: SurfaceBuilderErrorCode, message: string) {
    super(message);
    this.name = 'SurfaceBuilderError';
    this.code = code;
  }
}

/**
 * P5-E host-side widget pinning.
 *
 * The canonical `compileDesignIR` scores every catalog entry for a
 * capability, so a main-region `EntityCollection` role can score
 * `CardGrid` above `DataTable`. `WidgetRegistry.registerDefaults()` now
 * implements every catalog entry (audited by `widgetRegistry.test.ts`),
 * but the host still pins each authored capability to the first catalog
 * entry the registry can instantiate and carries that pin on the role as
 * `constraints.widgetVariant`: the authored surface stays deterministic
 * and does not follow selector scoring. The pin table is derived from
 * projection-core's public catalog + registry, so the core copies carry
 * only the implementation and its audit.
 *
 * P5-H adds the host widget-implementation seam (`hostWidgetSeam.ts`): a
 * host can register an implementation and have it mount through the same
 * runtime. Mountability therefore consults the seam, not just the core
 * defaults; the pin table stays default-only so authored output does not
 * depend on which host widgets happen to be registered.
 *
 * P5-L (pin contract, option B): a placement also names the relic it placed,
 * and the compiler honours that name (`constraints.widgetType`) instead of the
 * capability selection. The pin is still the fallback for every role without a
 * name, so surfaces saved before this field existed keep their exact output.
 * Three of the five palette relics share `EntityCollection`, which is why the
 * name is needed at all: without it, they all compiled to `DataTable`.
 */
export interface BuilderWidgetPin {
  capability: CapabilityId;
  widgetType: string;
  variant: string;
}

const DEFAULT_REGISTERED_WIDGET_TYPES: ReadonlySet<string> = (() => {
  const registry = new WidgetRegistry();
  registry.registerDefaults();
  return new Set(
    CANONICAL_WIDGET_CATALOG.filter((entry) => registry.get(entry.id) !== undefined).map(
      (entry) => entry.id,
    ),
  );
})();

/**
 * One deterministic pin per capability: the first *default* registered catalog
 * entry. Host widgets registered through `hostWidgetSeam` are mountable but do
 * not enter the pin table, so authored output does not depend on host load
 * order.
 */
export const BUILDER_WIDGET_PINS: readonly BuilderWidgetPin[] = (() => {
  const pinnedCapabilities = new Set<CapabilityId>();
  const pins: BuilderWidgetPin[] = [];
  for (const entry of CANONICAL_WIDGET_CATALOG) {
    if (
      !DEFAULT_REGISTERED_WIDGET_TYPES.has(entry.id) ||
      pinnedCapabilities.has(entry.capabilityId)
    ) {
      continue;
    }
    pinnedCapabilities.add(entry.capabilityId);
    pins.push({ capability: entry.capabilityId, widgetType: entry.id, variant: entry.variant });
  }
  return pins;
})();

export function isRegisteredWidgetType(widgetType: string): boolean {
  return isHostRegisteredWidgetType(widgetType);
}

/** Runtime widget types (core defaults plus host registrations), sorted. */
export function registeredWidgetTypes(): string[] {
  return hostRegisteredWidgetTypes();
}

export function pinnedWidgetForCapability(capability: CapabilityId): BuilderWidgetPin | undefined {
  return BUILDER_WIDGET_PINS.find((pin) => pin.capability === capability);
}

/** What a compiled ViewSpec would not be able to instantiate. */
export interface MountabilityReport {
  ok: boolean;
  missingWidgetTypes: string[];
  orphanLayoutNodes: string[];
}

/**
 * Checks every compiled widget against the runtime registry and every
 * layout node against its compiled widgets. Never throws.
 */
export function inspectMountableViewSpec(spec: ViewSpec): MountabilityReport {
  const missingWidgetTypes: string[] = [];
  for (const instance of spec.widgets) {
    const widgetType = instance.widget?.type;
    if (typeof widgetType !== 'string' || !isRegisteredWidgetType(widgetType)) {
      missingWidgetTypes.push(`${instance.id}:${String(widgetType)}`);
    }
  }
  const widgetIds = new Set(spec.widgets.map((instance) => instance.id));
  const orphanLayoutNodes = spec.layout.nodes
    .filter((node) => !widgetIds.has(node.widgetId))
    .map((node) => node.id);
  return {
    ok: missingWidgetTypes.length === 0 && orphanLayoutNodes.length === 0,
    missingWidgetTypes,
    orphanLayoutNodes,
  };
}

/** Refuses a compiled spec that would mount with missing widgets or empty nodes. */
export function assertMountableViewSpec(spec: ViewSpec): void {
  const report = inspectMountableViewSpec(spec);
  if (report.ok) return;
  const problems: string[] = [];
  if (report.missingWidgetTypes.length > 0) {
    problems.push(
      `${report.missingWidgetTypes.length} widget(s) have no registered implementation [${report.missingWidgetTypes.join(', ')}]`,
    );
  }
  if (report.orphanLayoutNodes.length > 0) {
    problems.push(
      `${report.orphanLayoutNodes.length} layout node(s) have no compiled widget [${report.orphanLayoutNodes.join(', ')}]`,
    );
  }
  throw new SurfaceBuilderError(
    'INCOMPLETE_MOUNT',
    `[SurfaceBuilder] refusing an incomplete mount for "${spec.id}": ${problems.join('; ')}`,
  );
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
  /* The placement names the exact relic as well as its capability, so the
   * relic the user clicked is the relic that mounts. The capability stays for
   * contract and layout; `widgetType` is the optional explicit pin the compiler
   * honours. Surfaces saved before this field existed carry no `widgetType` and
   * keep the P5-E capability pin. */
  target.placements.push({ roleId, capability: entry.capability, widgetType: entry.relicId });
  return createSurfaceLayoutModel(next);
}

/**
 * Emits the DesignIR document for a placed model (P5-A serialization),
 * with every role pinned to a registered widget variant (P5-E). The pin
 * is additive: `toDesignIR` stays the canonical, pin-free emitter.
 */
export function builderToDesignIR(model: SurfaceLayoutModel): LayoutDesignIR {
  const ir = toDesignIR(model);
  for (const role of Object.values(ir.roles ?? {})) {
    const pin = pinnedWidgetForCapability(role.capability.id);
    if (!pin) continue;
    role.constraints = { ...(role.constraints ?? {}), widgetVariant: pin.variant };
  }
  return ir;
}

/**
 * Applies a user-edited DesignIR document back to a layout model (P5-D,
 * DesignIR → canvas direction). Pure: the input model is never mutated.
 *
 * Semantics:
 * - If the document's embedded `layoutTree` is present, structurally
 *   valid, and actually differs from the current model, it wins — so
 *   editing the authoring tree in the JSON editor is the lossless path
 *   (splits included).
 * - Otherwise the model is re-derived from the document's `roles`:
 *   placements group by `constraints.layoutBias` in first-appearance
 *   order, reusing the current region ids for kinds that still exist
 *   (so submitting the emitted document unchanged reproduces the model
 *   byte-for-byte), and falling back to `region-<kind>` for new kinds.
 * - A document with no roles and no usable tree is refused with
 *   `INVALID_DESIGNIR`; an invalid tree never throws a bare `Error`.
 */
export function applyDesignIREdit(ir: unknown, currentModel: SurfaceLayoutModel): SurfaceLayoutModel {
  if (typeof ir !== 'object' || ir === null || Array.isArray(ir)) {
    throw new SurfaceBuilderError(
      'INVALID_DESIGNIR',
      '[SurfaceBuilder] edited DesignIR must be an object',
    );
  }
  const document = ir as DesignIR & { layoutTree?: unknown };
  const tree = document.layoutTree;
  const validTree = tree !== undefined && validateSurfaceLayoutModel(tree).ok
    ? (tree as SurfaceLayoutModel)
    : null;
  if (validTree !== null && serializeSurfaceLayoutModel(validTree) !== serializeSurfaceLayoutModel(currentModel)) {
    return createSurfaceLayoutModel(validTree);
  }

  const roles = (document.roles ?? {}) as Record<
    string,
    {
      capability?: { id?: string };
      priority?: PriorityLevel;
      density?: DensitySetting;
      constraints?: { layoutBias?: string; widgetType?: string };
    }
  >;
  const roleIds = Object.keys(roles);
  if (roleIds.length === 0) {
    throw new SurfaceBuilderError(
      'INVALID_DESIGNIR',
      '[SurfaceBuilder] edited DesignIR declares no roles and no usable layoutTree',
    );
  }

  const regions: SurfaceLayoutModel['regions'] = [];
  const byKind = new Map<string, SurfaceLayoutModel['regions'][number]>();
  for (const roleId of roleIds) {
    const role = roles[roleId];
    const kind = (role.constraints?.layoutBias ?? 'main') as Region;
    let region = byKind.get(kind);
    if (!region) {
      const reused = currentModel.regions.find((candidate) => candidate.kind === kind);
      region = { id: reused?.id ?? `region-${kind}`, kind, placements: [] };
      // An unchanged valid layoutTree means roles drove this rebuild; keep
      // the reused region's authored split instead of dropping it.
      const preservedSplit = validTree?.regions.find((candidate) => candidate.kind === kind)?.split;
      if (preservedSplit) {
        region.split = { axis: preservedSplit.axis, fractions: [...preservedSplit.fractions] };
      }
      byKind.set(kind, region);
      regions.push(region);
    }
    const capability = role.capability?.id;
    if (typeof capability !== 'string' || capability.trim().length === 0) {
      throw new SurfaceBuilderError(
        'INVALID_DESIGNIR',
        `[SurfaceBuilder] edited DesignIR role "${roleId}" has no capability id`,
      );
    }
    const widgetType =
      typeof role.constraints?.widgetType === 'string' &&
      role.constraints.widgetType.trim().length > 0
        ? role.constraints.widgetType.trim()
        : undefined;
    region.placements.push({
      roleId,
      capability: capability as CapabilityId,
      ...(widgetType !== undefined ? { widgetType } : {}),
      priority: role.priority,
      density: role.density,
    });
  }

  return createSurfaceLayoutModel({
    version: 1,
    surfaceId: typeof document.id === 'string' && document.id.length > 0 ? document.id : currentModel.surfaceId,
    name: typeof document.name === 'string' ? document.name : currentModel.name,
    regions,
  });
}

/** Compile provenance for a builder surface (P5-D, canvas → compiler). */
export interface CompiledBuilderProvenance {
  /** Monospace provenance caption: what produced this compiled output. */
  caption: string;
  activeSurfaceId: string;
  surfaceCount: number;
  roleCount: number;
  /** Registered widget types in the active compiled surface, sorted. */
  widgetTypes: string[];
  /** Present only after the mount-completeness gate passed. */
  mountable: true;
}

/** A placed model compiled exactly once, with the artifacts P5-E persists. */
export interface CompiledBuilderSurface {
  designIR: LayoutDesignIR;
  multiSurface: MultiSurfaceViewSpec;
  /** Active surface (the one the builder shows). */
  viewSpec: ViewSpec;
  provenance: CompiledBuilderProvenance;
}

/**
 * Compiles a placed model through the canonical `compileDesignIR`, verifies
 * that every compiled widget resolves to a registered runtime implementation
 * and that no layout node lost its widget, and returns the compiled
 * artifacts plus provenance. Compilation is deterministic, so the caption
 * is a pure function of the model. Throws `SurfaceBuilderError` with
 * `INVALID_DESIGNIR` when the emitted document fails canonical validation,
 * or `INCOMPLETE_MOUNT` when the runtime could not instantiate it.
 */
export function compileBuilderSurface(model: SurfaceLayoutModel): CompiledBuilderSurface {
  const ir = builderToDesignIR(model);
  const validation = validateDesignIR(ir);
  if (!validation.ok) {
    throw new SurfaceBuilderError(
      'INVALID_DESIGNIR',
      `[SurfaceBuilder] DesignIR failed canonical validation: ${(validation.errors ?? []).join('; ')}`,
    );
  }
  const multiSurface = compileDesignIR(ir);
  const surfaceId = ir.id ?? model.surfaceId;
  const activeSurfaceId = multiSurface.activeSurfaceId ?? surfaceId;
  const viewSpec =
    multiSurface.surfaces[activeSurfaceId] ?? Object.values(multiSurface.surfaces)[0];
  if (!viewSpec) {
    throw new SurfaceBuilderError(
      'INVALID_DESIGNIR',
      `[SurfaceBuilder] compileDesignIR produced no surface for "${surfaceId}"`,
    );
  }
  if (!validateViewSpec(viewSpec)) {
    throw new SurfaceBuilderError(
      'INVALID_DESIGNIR',
      `[SurfaceBuilder] compileDesignIR produced an invalid ViewSpec for "${activeSurfaceId}"`,
    );
  }

  const problems: string[] = [];
  for (const [surfaceKey, compiled] of Object.entries(multiSurface.surfaces)) {
    const report = inspectMountableViewSpec(compiled);
    if (report.ok) continue;
    const detail: string[] = [];
    if (report.missingWidgetTypes.length > 0) {
      detail.push(`no implementation for [${report.missingWidgetTypes.join(', ')}]`);
    }
    if (report.orphanLayoutNodes.length > 0) {
      detail.push(`layout nodes without a widget [${report.orphanLayoutNodes.join(', ')}]`);
    }
    problems.push(`surface "${surfaceKey}" (${compiled.id}): ${detail.join('; ')}`);
  }
  if (problems.length > 0) {
    throw new SurfaceBuilderError(
      'INCOMPLETE_MOUNT',
      `[SurfaceBuilder] refusing an incomplete mount: ${problems.join(' | ')}`,
    );
  }

  const roleCount = Object.keys(ir.roles ?? {}).length;
  const surfaceCount = Object.keys(multiSurface.surfaces).length;
  const widgetTypes = [...new Set(viewSpec.widgets.map((instance) => instance.widget.type))].sort();
  return {
    designIR: ir,
    multiSurface,
    viewSpec,
    provenance: {
      caption: `Provenance: compiled ${surfaceId} via compileDesignIR (activeSurface=${activeSurfaceId}, surfaces=${surfaceCount}, roles=${roleCount})`,
      activeSurfaceId,
      surfaceCount,
      roleCount,
      widgetTypes,
      mountable: true,
    },
  };
}

/** Provenance-only view of `compileBuilderSurface` (P5-D callers). */
export function compileBuilderDesignIR(model: SurfaceLayoutModel): CompiledBuilderProvenance {
  return compileBuilderSurface(model).provenance;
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

/**
 * P5-E browser-local ViewSpec persistence.
 *
 * A saved bundle carries the compiled `viewSpec` (the artifact the request
 * names) plus the authored `designIR` it was compiled from, because a
 * ViewSpec alone cannot reconstruct the authoring model. Loading verifies
 * the saved ViewSpec is complete, restores the model from the saved
 * DesignIR, recompiles it with the host pin, and refuses if the result has
 * drifted from the saved artifact. The storage is injected so the model
 * stays DOM-free and testable; the component passes `window.localStorage`.
 */
export const SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY = 'nexus.surface-builder.viewspec.v1';

export interface BuilderViewSpecStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface SavedBuilderViewSpec {
  kind: 'nexus.surface-builder/viewspec';
  version: 1;
  savedAt: string;
  designIR: LayoutDesignIR;
  viewSpec: ViewSpec;
  widgetTypes: string[];
  edges?: readonly WireEdge[];
  /** Package identity written prospectively; absent on legacy records. */
  identity?: ProjectionPackageIdentity;
}

export interface LoadedBuilderViewSpec {
  model: SurfaceLayoutModel;
  bundle: SavedBuilderViewSpec;
  provenance: CompiledBuilderProvenance;
  wiring: EventWiring;
  hydration: WireHydrationReport;
}

function invalidViewSpec(message: string): never {
  throw new SurfaceBuilderError('INVALID_VIEWSPEC', `[SurfaceBuilder] ${message}`);
}

export type SurfaceEnvelopeIdentityStatus =
  | 'legacy'
  | 'compatible'
  | 'incompatible-newer'
  | 'malformed';

export interface SurfaceEnvelopeIdentityRead {
  status: SurfaceEnvelopeIdentityStatus;
  currentVersion: string;
  recorded?: ProjectionPackageIdentity;
  diagnostics: string[];
  message: string;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isManifestIdentity(value: unknown): value is ManifestIdentity {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (
    isNonEmptyString(candidate.id) &&
    isNonEmptyString(candidate.version) &&
    isNonEmptyString(candidate.digest)
  );
}

function isProjectionPackageIdentity(value: unknown): value is ProjectionPackageIdentity {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const candidate = value as Record<string, unknown>;
  return (
    isNonEmptyString(candidate.packageName) &&
    isNonEmptyString(candidate.packageVersion) &&
    isNonEmptyString(candidate.compilerVersion) &&
    isManifestIdentity(candidate.catalog) &&
    isManifestIdentity(candidate.hosts)
  );
}

function versionParts(version: string): number[] | null {
  if (!/^\d+(?:\.\d+)*$/.test(version)) return null;
  return version.split('.').map((part) => Number(part));
}

function compareVersions(left: string, right: string): number | null {
  const l = versionParts(left);
  const r = versionParts(right);
  if (!l || !r) return null;
  const length = Math.max(l.length, r.length);
  for (let index = 0; index < length; index += 1) {
    const lv = l[index] ?? 0;
    const rv = r[index] ?? 0;
    if (lv < rv) return -1;
    if (lv > rv) return 1;
  }
  return 0;
}

/**
 * Reads the identity of a persisted surface envelope. Bundles saved before
 * identity registration have no `identity` field and are accepted as legacy
 * records. A bundle written by a newer package or manifest version is
 * diagnosed as incompatible-newer instead of being silently opened.
 */
export function readSurfaceEnvelopeIdentity(raw: unknown): SurfaceEnvelopeIdentityRead {
  const envelope =
    typeof raw === 'object' && raw !== null && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : null;
  const recordedRaw = envelope && 'identity' in envelope ? envelope.identity : undefined;
  if (recordedRaw === undefined || recordedRaw === null) {
    const message =
      'Saved surface envelope has no package identity (legacy record); accepted as an older record';
    return {
      status: 'legacy',
      currentVersion: PROJECTION_PACKAGE_VERSION,
      diagnostics: [message],
      message,
    };
  }
  if (!isProjectionPackageIdentity(recordedRaw)) {
    const message =
      'Saved surface envelope carries a malformed package identity; expected packageName, packageVersion, compilerVersion, catalog and hosts';
    return {
      status: 'malformed',
      currentVersion: PROJECTION_PACKAGE_VERSION,
      diagnostics: [message],
      message,
    };
  }
  const recorded = recordedRaw;
  const current = PROJECTION_CORE_IDENTITY;
  const diagnostics: string[] = [];
  if (recorded.packageName !== PROJECTION_PACKAGE_NAME) {
    diagnostics.push(
      `Saved surface identity packageName "${recorded.packageName}" does not match "${PROJECTION_PACKAGE_NAME}"`,
    );
  }
  const versionChecks: ReadonlyArray<{
    label: string;
    recorded: string;
    current: string;
  }> = [
    { label: 'package', recorded: recorded.packageVersion, current: current.packageVersion },
    { label: 'compiler', recorded: recorded.compilerVersion, current: current.compilerVersion },
    { label: 'catalog manifest', recorded: recorded.catalog.version, current: current.catalog.version },
    { label: 'host manifest', recorded: recorded.hosts.version, current: current.hosts.version },
  ];
  const newer: string[] = [];
  const older: string[] = [];
  for (const check of versionChecks) {
    const comparison = compareVersions(check.recorded, check.current);
    if (comparison === null) {
      diagnostics.push(
        `Saved surface ${check.label} version "${check.recorded}" is not a numeric version`,
      );
    } else if (comparison > 0) {
      newer.push(`${check.label} ${check.recorded} > current ${check.current}`);
    } else if (comparison < 0) {
      older.push(`${check.label} ${check.recorded} < current ${check.current}`);
    }
  }
  if (diagnostics.length > 0) {
    const message = `Saved surface envelope has an invalid package identity: ${diagnostics.join('; ')}`;
    return {
      status: 'malformed',
      currentVersion: PROJECTION_PACKAGE_VERSION,
      recorded,
      diagnostics,
      message,
    };
  }
  if (newer.length > 0) {
    const message = `Saved surface envelope was written by a newer incompatible projection-core identity (${newer.join('; ')}); current package is ${PROJECTION_PACKAGE_VERSION}`;
    return {
      status: 'incompatible-newer',
      currentVersion: PROJECTION_PACKAGE_VERSION,
      recorded,
      diagnostics: [message],
      message,
    };
  }
  if (older.length > 0) {
    diagnostics.push(
      `Saved surface envelope identity is older than the current package (${older.join('; ')}); accepted subject to recompile drift check`,
    );
  }
  return {
    status: 'compatible',
    currentVersion: PROJECTION_PACKAGE_VERSION,
    recorded,
    diagnostics,
    message:
      diagnostics.length > 0
        ? diagnostics.join('; ')
        : `Saved surface envelope identity matches ${PROJECTION_PACKAGE_NAME}@${PROJECTION_PACKAGE_VERSION}`,
  };
}

function assertSavedEnvelopeCompatible(bundle: SavedBuilderViewSpec): void {
  const read = readSurfaceEnvelopeIdentity(bundle);
  if (read.status === 'incompatible-newer') {
    throw new SurfaceBuilderError(
      'INCOMPATIBLE_NEWER_RECORD',
      `[SurfaceBuilder] ${read.message}`,
    );
  }
  if (read.status === 'malformed') {
    invalidViewSpec(read.message);
  }
}

/**
 * Structural validation of persisted edges. Absent edges default to `[]`;
 * malformed arrays or entries throw `INVALID_VIEWSPEC`. Validation is
 * model-independent, so unknown roles/ports are handled during hydration.
 */
export function parseSavedEdges(value: unknown): WireEdge[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    invalidViewSpec('saved ViewSpec bundle edges must be an array');
  }
  return value.map((entry, index) => {
    if (!isWireEdge(entry)) {
      invalidViewSpec(`saved ViewSpec bundle edge at index ${index} is malformed`);
    }
    return {
      fromRoleId: entry.fromRoleId,
      fromPort: entry.fromPort,
      toRoleId: entry.toRoleId,
      toPort: entry.toPort,
    };
  });
}

function normalizeSavedBundle(bundle: SavedBuilderViewSpec): SavedBuilderViewSpec {
  const normalized = { ...bundle, edges: parseSavedEdges(bundle.edges) };
  assertSavedEnvelopeCompatible(normalized);
  return normalized;
}

function parseSavedBuilderViewSpec(raw: string): SavedBuilderViewSpec {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new SurfaceBuilderError(
      'INVALID_VIEWSPEC',
      `[SurfaceBuilder] saved ViewSpec at "${SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY}" is not JSON`,
    );
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new SurfaceBuilderError(
      'INVALID_VIEWSPEC',
      '[SurfaceBuilder] saved ViewSpec bundle must be an object',
    );
  }
  const bundle = parsed as Partial<SavedBuilderViewSpec>;
  if (bundle.kind !== 'nexus.surface-builder/viewspec' || bundle.version !== 1) {
    throw new SurfaceBuilderError(
      'INVALID_VIEWSPEC',
      '[SurfaceBuilder] saved ViewSpec bundle has an unknown kind or version',
    );
  }
  if (typeof bundle.designIR !== 'object' || bundle.designIR === null) {
    throw new SurfaceBuilderError(
      'INVALID_VIEWSPEC',
      '[SurfaceBuilder] saved ViewSpec bundle carries no DesignIR',
    );
  }
  if (bundle.viewSpec === undefined || !validateViewSpec(bundle.viewSpec)) {
    throw new SurfaceBuilderError(
      'INVALID_VIEWSPEC',
      '[SurfaceBuilder] saved ViewSpec bundle carries an invalid ViewSpec',
    );
  }
  if (typeof bundle.savedAt !== 'string') {
    throw new SurfaceBuilderError(
      'INVALID_VIEWSPEC',
      '[SurfaceBuilder] saved ViewSpec bundle has no savedAt timestamp',
    );
  }
  return normalizeSavedBundle(bundle as SavedBuilderViewSpec);
}

/**
 * Saves the compiled ViewSpec (and its authored DesignIR and wiring edges) to
 * browser-local storage. Refuses to save an incomplete mount.
 */
export function saveBuilderViewSpec(
  model: SurfaceLayoutModel,
  storage: BuilderViewSpecStorage,
  savedAt: string = new Date().toISOString(),
  edges: readonly WireEdge[] = [],
): SavedBuilderViewSpec {
  const compiled = compileBuilderSurface(model);
  const bundle: SavedBuilderViewSpec = {
    kind: 'nexus.surface-builder/viewspec',
    version: 1,
    savedAt,
    designIR: compiled.designIR,
    viewSpec: compiled.viewSpec,
    widgetTypes: compiled.provenance.widgetTypes,
    edges: parseSavedEdges(edges),
    identity: projectionCoreIdentity(),
  };
  storage.setItem(SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY, JSON.stringify(bundle));
  return bundle;
}

/**
 * Loads a saved ViewSpec, verifies it is complete and still matches its
 * saved DesignIR, and restores the authoring model. Throws
 * `VIEWSPEC_NOT_FOUND` when nothing is saved, `INVALID_VIEWSPEC` for a
 * malformed bundle, `INCOMPLETE_MOUNT` when the saved artifact could not
 * mount, and `VIEWSPEC_DRIFT` when recompiling its DesignIR no longer
 * reproduces it.
 */
export function loadBuilderViewSpec(
  storage: BuilderViewSpecStorage,
  currentModel: SurfaceLayoutModel,
): LoadedBuilderViewSpec {
  const raw = storage.getItem(SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY);
  if (raw === null) {
    throw new SurfaceBuilderError(
      'VIEWSPEC_NOT_FOUND',
      `[SurfaceBuilder] no saved ViewSpec at "${SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY}"`,
    );
  }
  return restoreBuilderViewSpec(parseSavedBuilderViewSpec(raw), currentModel);
}

/**
 * Restores an already-parsed saved bundle: verifies the ViewSpec is complete,
 * restores the model from the DesignIR, recompiles with the host pin, and
 * refuses if the result drifted. Shared by the single-slot P5-E load and the
 * named surface library, so both always read back through the same path.
 */
export function restoreBuilderViewSpec(
  bundle: SavedBuilderViewSpec,
  currentModel: SurfaceLayoutModel,
): LoadedBuilderViewSpec {
  const normalized = normalizeSavedBundle(bundle);
  assertMountableViewSpec(normalized.viewSpec);
  const validation = validateDesignIR(normalized.designIR);
  if (!validation.ok) {
    throw new SurfaceBuilderError(
      'INVALID_VIEWSPEC',
      `[SurfaceBuilder] saved DesignIR failed canonical validation: ${(validation.errors ?? []).join('; ')}`,
    );
  }
  const model = applyDesignIREdit(normalized.designIR, currentModel);
  const recompiled = compileBuilderSurface(model);
  if (JSON.stringify(recompiled.viewSpec) !== JSON.stringify(normalized.viewSpec)) {
    throw new SurfaceBuilderError(
      'VIEWSPEC_DRIFT',
      '[SurfaceBuilder] saved ViewSpec no longer matches its saved DesignIR; refusing to load',
    );
  }
  const hydrated = hydrateEventWiring(model, normalized.edges ?? []);
  return {
    model,
    bundle: normalized,
    provenance: recompiled.provenance,
    wiring: hydrated.wiring,
    hydration: hydrated.hydration,
  };
}

/** Parses an untrusted saved bundle (shared by the library reader). */
export function parseBuilderViewSpecBundle(raw: string): SavedBuilderViewSpec {
  return parseSavedBuilderViewSpec(raw);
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
