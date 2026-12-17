/**
 * SurfaceLayoutModel — Phase 5 slice P5-A (pure data, no DOM).
 *
 * An authoring model for a surface's regions and grid splits that serializes
 * deterministically into the DesignIR region tree.
 *
 * DesignIR has no region tree of its own: the compiler derives flat
 * `LayoutNode.region` values (`main | sidebar | footer | header | overlay`)
 * from `RoleSpec.constraints.layoutBias` plus hierarchy. This model therefore
 * carries region placement on the two channels the compiler already reads —
 * `layoutBias` (region) and `hierarchy` (priority band) — and embeds the full
 * authoring tree (region ids, labels, grid splits) as `layoutTree` on the
 * emitted document so that splits survive a `toDesignIR` → `fromDesignIR`
 * round trip. The compiler ignores `layoutTree`; a consumer that strips it
 * still recovers the same regions from `layoutBias`.
 *
 * Canonical projection-core types are NOT modified by this module: the extra
 * field lives on the `LayoutDesignIR` intersection defined here, so the two
 * byte-identical core copies stay untouched.
 *
 * Invariants:
 * - No CSS, pixel geometry, or runtime hints. Fractions are proportions
 *   (each > 0, summing to 1), never pixels.
 * - Deterministic: identical models serialize to identical strings, and
 *   region/role traversal order is always authored order.
 * - Invalid splits are rejected with a typed `SurfaceLayoutError` carrying a
 *   stable `code`; validation never throws a bare `Error`.
 * - This module introduces no host: it emits roles only, never a
 *   `CompositionSchema`, so the pinned data-vis filter pair is unaffected.
 */

import type {
  CapabilityId,
  DensitySetting,
  DesignIR,
  HierarchySetting,
  PriorityLevel,
  Region,
  RoleSpec,
} from '@nexus/projection-core';

export type GridSplitAxis = 'columns' | 'rows';

/** A set of proportional tracks. Fractions are proportions: each > 0, sum = 1. */
export interface GridSplit {
  axis: GridSplitAxis;
  fractions: number[];
}

/** One authored placement: which role sits in a region, and with what capability. */
export interface LayoutPlacement {
  roleId: string;
  capability: CapabilityId;
  /**
   * Optional exact widget type this placement mounts (for a palette relic, its
   * relic id). Absent = the P5-E capability pin decides the type at compile time,
   * so surfaces authored before this field keep their byte-identical output.
   */
  widgetType?: string;
  priority?: PriorityLevel;
  density?: DensitySetting;
}

/** A named region anchored to a canonical `Region` kind. */
export interface SurfaceRegion {
  id: string;
  kind: Region;
  label?: string;
  split?: GridSplit;
  placements: LayoutPlacement[];
}

export interface SurfaceLayoutModel {
  version: 1;
  surfaceId: string;
  name?: string;
  regions: SurfaceRegion[];
}

/**
 * The DesignIR document emitted by `toDesignIR`: a canonical `DesignIR` plus
 * the embedded authoring tree. The intersection keeps canonical types
 * unmodified while letting split fractions round-trip.
 */
export type LayoutDesignIR = DesignIR & { layoutTree: SurfaceLayoutModel };

export type SurfaceLayoutErrorCode =
  | 'INVALID_MODEL'
  | 'DUPLICATE_REGION'
  | 'DUPLICATE_ROLE'
  | 'INVALID_SPLIT'
  | 'FRACTION_RANGE'
  | 'FRACTION_SUM'
  | 'UNKNOWN_REGION'
  | 'INVALID_JSON';

export class SurfaceLayoutError extends Error {
  readonly code: SurfaceLayoutErrorCode;

  constructor(code: SurfaceLayoutErrorCode, message: string) {
    super(message);
    this.name = 'SurfaceLayoutError';
    this.code = code;
  }
}

export interface LayoutValidationResult {
  ok: boolean;
  errors: string[];
}

const CANONICAL_REGIONS: readonly Region[] = ['main', 'sidebar', 'footer', 'header', 'overlay'];

/** Tolerance for the fraction-sum check; serialized fractions are exact decimals. */
const FRACTION_SUM_TOLERANCE = 1e-9;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Validates a grid split. Returns a list of human-readable problems; an empty
 * list means the split is well-formed. Never throws.
 */
export function validateGridSplit(split: unknown): string[] {
  const errors: string[] = [];
  if (!isRecord(split)) {
    return ['split must be an object with axis and fractions'];
  }
  if (split.axis !== 'columns' && split.axis !== 'rows') {
    errors.push(`split axis must be "columns" or "rows", got ${JSON.stringify(split.axis)}`);
  }
  const fractions = split.fractions;
  if (!Array.isArray(fractions) || fractions.length < 2) {
    errors.push('split fractions must be an array of at least two numbers');
    return errors;
  }
  for (const fraction of fractions) {
    if (typeof fraction !== 'number' || !Number.isFinite(fraction)) {
      errors.push(`split fraction must be a finite number, got ${JSON.stringify(fraction)}`);
    } else if (fraction <= 0 || fraction > 1) {
      errors.push(`split fraction must be in (0, 1], got ${fraction}`);
    }
  }
  const total = fractions.reduce(
    (sum: number, fraction: unknown) => sum + (typeof fraction === 'number' ? fraction : 0),
    0,
  );
  if (Math.abs(total - 1) > FRACTION_SUM_TOLERANCE) {
    errors.push(`split fractions must sum to 1, got ${total}`);
  }
  return errors;
}

/** Validates a layout model structurally. Never throws. */
export function validateSurfaceLayoutModel(model: unknown): LayoutValidationResult {
  const errors: string[] = [];
  if (!isRecord(model)) {
    return { ok: false, errors: ['layout model must be an object'] };
  }
  if (model.version !== 1) {
    errors.push(`layout model version must be 1, got ${JSON.stringify(model.version)}`);
  }
  if (!isNonEmptyString(model.surfaceId)) {
    errors.push('layout model surfaceId must be a non-empty string');
  }
  if (!Array.isArray(model.regions) || model.regions.length === 0) {
    errors.push('layout model must declare at least one region');
    return { ok: false, errors };
  }

  const regionIds = new Set<string>();
  const roleIds = new Set<string>();
  for (const region of model.regions) {
    if (!isRecord(region)) {
      errors.push('each region must be an object');
      continue;
    }
    if (!isNonEmptyString(region.id)) {
      errors.push('each region must have a non-empty string id');
    } else if (regionIds.has(region.id)) {
      errors.push(`duplicate region id "${region.id}"`);
    } else {
      regionIds.add(region.id);
    }
    if (typeof region.kind !== 'string' || !(CANONICAL_REGIONS as readonly string[]).includes(region.kind)) {
      errors.push(
        `region ${JSON.stringify(region.id)} kind must be one of ${CANONICAL_REGIONS.join(', ')}, got ${JSON.stringify(region.kind)}`,
      );
    }
    if (region.split !== undefined) {
      for (const problem of validateGridSplit(region.split)) {
        errors.push(`region ${JSON.stringify(region.id)}: ${problem}`);
      }
    }
    if (!Array.isArray(region.placements)) {
      errors.push(`region ${JSON.stringify(region.id)} placements must be an array`);
      continue;
    }
    for (const placement of region.placements) {
      if (!isRecord(placement) || !isNonEmptyString(placement.roleId)) {
        errors.push(`region ${JSON.stringify(region.id)} has a placement without a roleId`);
        continue;
      }
      if (roleIds.has(placement.roleId)) {
        errors.push(`role "${placement.roleId}" is placed more than once`);
      } else {
        roleIds.add(placement.roleId);
      }
      if (!isNonEmptyString(placement.capability)) {
        errors.push(`role "${placement.roleId}" has no capability`);
      }
      if (placement.widgetType !== undefined && !isNonEmptyString(placement.widgetType)) {
        errors.push(`role "${placement.roleId}" has an invalid widgetType`);
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

function assertValidModel(model: SurfaceLayoutModel): void {
  const { ok, errors } = validateSurfaceLayoutModel(model);
  if (!ok) {
    const first = errors[0] as string;
    const code: SurfaceLayoutErrorCode = first.includes('at least two')
      ? 'INVALID_SPLIT'
      : first.includes('duplicate region')
      ? 'DUPLICATE_REGION'
      : first.includes('more than once')
        ? 'DUPLICATE_ROLE'
        : first.includes('sum to 1')
          ? 'FRACTION_SUM'
          : first.includes('fraction')
            ? 'FRACTION_RANGE'
            : first.includes('split')
              ? 'INVALID_SPLIT'
              : 'INVALID_MODEL';
    throw new SurfaceLayoutError(code, `[SurfaceLayoutModel] ${errors.join('; ')}`);
  }
}

function cloneModel(model: SurfaceLayoutModel): SurfaceLayoutModel {
  return JSON.parse(JSON.stringify(model)) as SurfaceLayoutModel;
}

/**
 * Creates a validated layout model. Throws `SurfaceLayoutError` on the first
 * structural problem. The returned model is a normalized deep copy, so caller
 * mutations of the input cannot alias into it.
 */
export function createSurfaceLayoutModel(input: SurfaceLayoutModel): SurfaceLayoutModel {
  const model = cloneModel(input);
  assertValidModel(model);
  return model;
}

/**
 * Returns a new model with `split` applied to the region `regionId`.
 * Pure: the input model is never mutated. Throws `SurfaceLayoutError` with
 * code `UNKNOWN_REGION` if the region does not exist, or `INVALID_SPLIT` /
 * `FRACTION_RANGE` / `FRACTION_SUM` if the split is malformed.
 */
export function withGridSplit(
  model: SurfaceLayoutModel,
  regionId: string,
  split: GridSplit,
): SurfaceLayoutModel {
  const splitErrors = validateGridSplit(split);
  if (splitErrors.length > 0) {
    const first = splitErrors[0] as string;
    const code: SurfaceLayoutErrorCode = first.includes('at least two')
      ? 'INVALID_SPLIT'
      : first.includes('sum to 1')
        ? 'FRACTION_SUM'
        : first.includes('fraction')
          ? 'FRACTION_RANGE'
          : 'INVALID_SPLIT';
    throw new SurfaceLayoutError(code, `[SurfaceLayoutModel] region "${regionId}": ${splitErrors.join('; ')}`);
  }
  const next = cloneModel(model);
  const region = next.regions.find((entry) => entry.id === regionId);
  if (!region) {
    throw new SurfaceLayoutError(
      'UNKNOWN_REGION',
      `[SurfaceLayoutModel] unknown region "${regionId}"`,
    );
  }
  region.split = { axis: split.axis, fractions: [...split.fractions] };
  assertValidModel(next);
  return next;
}

/**
 * Returns a new model with the split removed from the region `regionId`.
 * Pure: the input model is never mutated. Throws `SurfaceLayoutError` with
 * code `UNKNOWN_REGION` if the region does not exist.
 */
export function withoutGridSplit(
  model: SurfaceLayoutModel,
  regionId: string,
): SurfaceLayoutModel {
  const next = cloneModel(model);
  const region = next.regions.find((entry) => entry.id === regionId);
  if (!region) {
    throw new SurfaceLayoutError(
      'UNKNOWN_REGION',
      `[SurfaceLayoutModel] unknown region "${regionId}"`,
    );
  }
  delete region.split;
  assertValidModel(next);
  return next;
}

/** Canonical JSON: object keys sorted recursively, array order preserved. */
function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value) ?? 'null';
  }
  if (Array.isArray(value)) {
    return `[${value.map((entry) => stableStringify(entry)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, entry]) => `${JSON.stringify(key)}:${stableStringify(entry)}`);
  return `{${entries.join(',')}}`;
}

/** Serializes a model to canonical (deterministic) JSON. */
export function serializeSurfaceLayoutModel(model: SurfaceLayoutModel): string {
  assertValidModel(model);
  return stableStringify(model);
}

/** Parses canonical JSON back into a validated model. Throws `SurfaceLayoutError`. */
export function deserializeSurfaceLayoutModel(json: string): SurfaceLayoutModel {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new SurfaceLayoutError('INVALID_JSON', '[SurfaceLayoutModel] input is not valid JSON');
  }
  if (!isRecord(parsed)) {
    throw new SurfaceLayoutError('INVALID_MODEL', '[SurfaceLayoutModel] parsed value must be an object');
  }
  const model = parsed as unknown as SurfaceLayoutModel;
  assertValidModel(model);
  return cloneModel(model);
}

/** Canonical region → compiler `layoutBias` (identical vocabulary). */
export function regionKindToLayoutBias(kind: Region): Region {
  return kind;
}

/**
 * Derives the compiler hierarchy bands from region kinds. `main`, `header`
 * and `overlay` are primary-band (the compiler places by `layoutBias` first,
 * so their band only sets priority); `sidebar` is secondary; `footer` is
 * ambient. Order is authored order within each band.
 */
export function deriveHierarchy(model: SurfaceLayoutModel): HierarchySetting {
  const primaryRoles: string[] = [];
  const secondaryRoles: string[] = [];
  const ambientRoles: string[] = [];
  for (const region of model.regions) {
    const roleIds = region.placements.map((placement) => placement.roleId);
    if (region.kind === 'sidebar') {
      secondaryRoles.push(...roleIds);
    } else if (region.kind === 'footer') {
      ambientRoles.push(...roleIds);
    } else {
      primaryRoles.push(...roleIds);
    }
  }
  return { primaryRoles, secondaryRoles, ambientRoles };
}

/**
 * Serializes the model into the DesignIR region tree: one role per placement,
 * `layoutBias` carrying the region kind, hierarchy carrying the priority band,
 * and the authoring tree embedded as `layoutTree` so splits round-trip.
 * Role insertion order is authored traversal order, so the emitted document
 * is deterministic.
 */
export function toDesignIR(model: SurfaceLayoutModel): LayoutDesignIR {
  assertValidModel(model);
  const roles: Record<string, RoleSpec> = {};
  for (const region of model.regions) {
    for (const placement of region.placements) {
      roles[placement.roleId] = {
        capability: { id: placement.capability },
        priority: placement.priority,
        density: placement.density,
        constraints: {
          layoutBias: regionKindToLayoutBias(region.kind),
          ...(typeof placement.widgetType === 'string' && placement.widgetType.trim().length > 0
            ? { widgetType: placement.widgetType.trim() }
            : {}),
        },
      };
    }
  }
  return {
    id: model.surfaceId,
    name: model.name,
    roles,
    hierarchy: deriveHierarchy(model),
    layoutTree: cloneModel(model),
  };
}

function isLayoutModelLike(value: unknown): value is SurfaceLayoutModel {
  return validateSurfaceLayoutModel(value).ok;
}

/**
 * Reconstructs a model from a DesignIR document. Prefers the embedded
 * `layoutTree` when present and valid (full fidelity, splits included);
 * otherwise derives regions by grouping roles on `layoutBias`, ordered by
 * first appearance, with no splits. Throws `SurfaceLayoutError` if the
 * document declares no roles and carries no usable tree.
 */
export function fromDesignIR(ir: DesignIR, surfaceId = 'main'): SurfaceLayoutModel {
  const tree = (ir as LayoutDesignIR).layoutTree;
  if (tree !== undefined && isLayoutModelLike(tree)) {
    return cloneModel(tree);
  }

  const roles = ir.roles ?? {};
  const roleIds = Object.keys(roles);
  if (roleIds.length === 0) {
    throw new SurfaceLayoutError(
      'INVALID_MODEL',
      '[SurfaceLayoutModel] DesignIR declares no roles and no layoutTree',
    );
  }

  const regions: SurfaceRegion[] = [];
  const byKind = new Map<Region, SurfaceRegion>();
  for (const roleId of roleIds) {
    const role = roles[roleId] as RoleSpec;
    const kind = (role.constraints?.layoutBias ?? 'main') as Region;
    let region = byKind.get(kind);
    if (!region) {
      region = { id: `region-${kind}`, kind, placements: [] };
      byKind.set(kind, region);
      regions.push(region);
    }
    const widgetType =
      typeof role.constraints?.widgetType === 'string' &&
      role.constraints.widgetType.trim().length > 0
        ? role.constraints.widgetType.trim()
        : undefined;
    region.placements.push({
      roleId,
      capability: role.capability.id,
      ...(widgetType !== undefined ? { widgetType } : {}),
      priority: role.priority,
      density: role.density,
    });
  }

  const model: SurfaceLayoutModel = {
    version: 1,
    surfaceId: ir.id ?? surfaceId,
    name: ir.name,
    regions,
  };
  assertValidModel(model);
  return model;
}

/** Structural equality over canonical serializations. */
export function layoutModelsEqual(a: SurfaceLayoutModel, b: SurfaceLayoutModel): boolean {
  return serializeSurfaceLayoutModel(a) === serializeSurfaceLayoutModel(b);
}
