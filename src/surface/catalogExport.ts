/**
 * Throttler slice C2 — custom catalog data preservation.
 *
 * Versioned, explicit export plus dry-run import for the
 * `widget-bench.catalog.v2` catalog payload (origin:
 * Nexus `ui/surface-ui/src/lib/storage.ts`, read-only here; this worktree
 * never edits Nexus).
 *
 * Invariants:
 * - Pure functions: no `window`/`localStorage`, no `fetch`/XHR, no DOM.
 *   Browser storage is an injected `getItem`/`setItem` handle, so the module
 *   is testable without a browser and never sends browser data to a server.
 * - Export is deterministic: fixed object key order, sorted arrays and
 *   records, entries sorted by `legacyId`. The source payload is never
 *   mutated and is fully recoverable (export is a pure projection).
 * - Dry-run import never writes: no `setItem`, no storage deletion, no
 *   network. It only parses, validates, and reports counts.
 * - Malformed input throws `CatalogError`, a named error with a stable code.
 * - Never overwrites unrelated catalog entries; never deletes the old key.
 */

export const CATALOG_STORAGE_KEY = 'widget-bench.catalog.v2';

export const SCHEMA_VERSION = 1;

export const DEFAULT_SOURCE_VERSION = '1.0.0';

/** The ten seed widget ids the C2 catalog must preserve (Analyst record item 10). */
export const KNOWN_SEED_IDS = [
  'nebula-plan-kanban',
  'nebula-execution-state',
  'nebula-cpf-readiness',
  'nebula-counts-matrix',
  'nebula-open-question-deliberation',
  'nebula-agent-telemetry',
  'nebula-cross-references',
  'seed-sparkline',
  'seed-gauge',
  'seed-inventory',
] as const;

export type SeedId = (typeof KNOWN_SEED_IDS)[number];

export function isSeedId(id: string): id is SeedId {
  return (KNOWN_SEED_IDS as readonly string[]).includes(id);
}

/** Shape of one widget in the widget-bench.catalog.v2 payload (mirrors Nexus). */
export interface CatalogEndpoint {
  /** Raw literal found in the source, e.g. "https://api.acme.dev/v1/metrics" */
  raw: string;
  method: string;
  /** Normalized host, "" for relative URLs */
  host: string;
  /** Normalized path with dynamic segments replaced by ":param" */
  path: string;
  /** host + path, the matching key */
  signature: string;
}

export interface CatalogMock {
  schema: unknown;
  seed: unknown;
}

export interface CatalogWidget {
  id: string;
  name: string;
  description: string;
  tags: string[];
  type?: string;
  code: string;
  componentName: string;
  inputs: { name: string; type: string }[];
  endpoints: CatalogEndpoint[];
  mocks: Record<string, CatalogMock>;
  createdAt: number;
}

/** One portable entry in the export envelope. */
export interface CatalogEntry {
  legacyId: string;
  name: string;
  code: string;
  tags: string[];
  endpointSignatures: string[];
  schemas: Record<string, unknown>;
  seeds: Record<string, unknown>;
}

/** Versioned, self-contained JSON envelope produced by `exportCatalog`. */
export interface CatalogEnvelope {
  schemaVersion: number;
  exportedAt: string;
  sourceVersion: string;
  entries: CatalogEntry[];
}

export interface ExportOptions {
  sourceVersion?: string;
  exportedAt?: string;
}

export interface EntryResult {
  legacyId: string;
  category: 'seeds' | 'changedSeeds' | 'additions' | 'duplicates' | 'conflicts' | 'rejected';
  reason: string;
}

export interface DryRunReport {
  schemaVersion: number;
  total: number;
  seeds: number;
  changedSeeds: number;
  additions: number;
  duplicates: number;
  conflicts: number;
  rejected: number;
  entries: EntryResult[];
}

/** Named error raised for malformed envelope input. */
export class CatalogError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'CatalogError';
    this.code = code;
  }
}

/** Browser-storage handle injected so the pure functions never touch `window`. */
export interface CatalogStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sortStrings(values: readonly string[]): string[] {
  return [...values].sort();
}

export function widgetToEntry(widget: CatalogWidget): CatalogEntry {
  const signatures = sortStrings(widget.endpoints.map((endpoint) => endpoint.signature));
  const schemas: Record<string, unknown> = {};
  const seeds: Record<string, unknown> = {};
  // Only mocks matching a declared endpoint signature are projected into the
  // portable entry; orphan mocks without an endpoint have no signature key.
  for (const signature of signatures) {
    const mock = widget.mocks[signature];
    schemas[signature] = mock?.schema ?? null;
    seeds[signature] = mock?.seed ?? null;
  }
  return {
    legacyId: widget.id,
    name: widget.name,
    code: widget.code,
    tags: sortStrings(widget.tags),
    endpointSignatures: signatures,
    schemas,
    seeds,
  };
}

/**
 * Produces a portable JSON envelope from a widget-bench.catalog.v2-shaped
 * payload. Deterministic for a fixed input: key order is fixed, tags and
 * endpoint signatures are sorted, entries are sorted by legacyId. No server
 * calls, no DOM, and the input payload is never mutated.
 */
export function exportCatalog(widgets: readonly CatalogWidget[], options: ExportOptions = {}): string {
  const entries = [...widgets].map((widget) => widgetToEntry(widget)).sort((a, b) => {
    if (a.legacyId < b.legacyId) return -1;
    if (a.legacyId > b.legacyId) return 1;
    return 0;
  });
  const envelope: CatalogEnvelope = {
    schemaVersion: SCHEMA_VERSION,
    exportedAt: options.exportedAt ?? new Date().toISOString(),
    sourceVersion: options.sourceVersion ?? DEFAULT_SOURCE_VERSION,
    entries,
  };
  return JSON.stringify(envelope, null, 2);
}

/** Reads widget-bench.catalog.v2 from an injected storage handle. Missing key => empty catalog (no seed assumption). */
export function readCatalogWidgets(storage: CatalogStorage): CatalogWidget[] {
  const raw = storage.getItem(CATALOG_STORAGE_KEY);
  if (raw === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  return parsed as CatalogWidget[];
}

/** Convenience: export the catalog currently held in storage. Empty storage => envelope with zero entries. */
export function exportCatalogFromStorage(storage: CatalogStorage, options: ExportOptions = {}): string {
  return exportCatalog(readCatalogWidgets(storage), options);
}

function entryShapeOk(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.legacyId === 'string' &&
    typeof entry.name === 'string' &&
    typeof entry.code === 'string' &&
    Array.isArray(entry.tags) &&
    entry.tags.every((tag) => typeof tag === 'string') &&
    Array.isArray(entry.endpointSignatures) &&
    entry.endpointSignatures.every((signature) => typeof signature === 'string') &&
    isPlainObject(entry.schemas) &&
    isPlainObject(entry.seeds)
  );
}

/**
 * Parses and validates an exported envelope. Throws `CatalogError` with a
 * stable code on any malformed input. Never writes anything.
 */
export function parseCatalogEnvelope(text: string): CatalogEnvelope {
  if (typeof text !== 'string' || text.trim().length === 0) {
    throw new CatalogError('EMPTY_INPUT', 'catalog envelope input is empty');
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (caught) {
    throw new CatalogError('INVALID_JSON', `catalog envelope is not valid JSON: ${String(caught)}`);
  }
  if (!isPlainObject(parsed)) {
    throw new CatalogError('NOT_AN_OBJECT', 'catalog envelope must be a JSON object');
  }
  const document = parsed as Record<string, unknown>;
  if (!Array.isArray(document.entries)) {
    throw new CatalogError('ENTRIES_MUST_BE_ARRAY', 'catalog envelope entries must be an array');
  }
  if (document.schemaVersion !== SCHEMA_VERSION) {
    throw new CatalogError(
      'UNSUPPORTED_SCHEMA',
      `unsupported schemaVersion ${JSON.stringify(document.schemaVersion)}`,
    );
  }
  if (typeof document.exportedAt !== 'string' || document.exportedAt.trim().length === 0) {
    throw new CatalogError('MISSING_EXPORTED_AT', 'catalog envelope is missing exportedAt');
  }
  if (typeof document.sourceVersion !== 'string' || document.sourceVersion.trim().length === 0) {
    throw new CatalogError('MISSING_SOURCE_VERSION', 'catalog envelope is missing sourceVersion');
  }
  const entries: CatalogEntry[] = [];
  for (let index = 0; index < document.entries.length; index += 1) {
    const entry = document.entries[index];
    const where = `entries[${index}]`;
    if (!isPlainObject(entry)) {
      throw new CatalogError('ENTRY_NOT_AN_OBJECT', `${where} must be an object`);
    }
    const rawEntry = entry as Record<string, unknown>;
    const field = (key: string): unknown => {
      if (!Object.prototype.hasOwnProperty.call(rawEntry, key)) {
        throw new CatalogError('ENTRY_MISSING_FIELD', `${where} is missing field "${key}"`);
      }
      return rawEntry[key];
    };
    const legacyId = field('legacyId');
    const name = field('name');
    const code = field('code');
    const tags = field('tags');
    const endpointSignatures = field('endpointSignatures');
    const schemas = field('schemas');
    const seeds = field('seeds');
    if (typeof legacyId !== 'string') {
      throw new CatalogError('ENTRY_INVALID_FIELD', `${where}.legacyId must be a string`);
    }
    if (typeof name !== 'string') {
      throw new CatalogError('ENTRY_INVALID_FIELD', `${where}.name must be a string`);
    }
    if (typeof code !== 'string') {
      throw new CatalogError('ENTRY_INVALID_FIELD', `${where}.code must be a string`);
    }
    if (!Array.isArray(tags) || !tags.every((tag) => typeof tag === 'string')) {
      throw new CatalogError('ENTRY_INVALID_FIELD', `${where}.tags must be an array of strings`);
    }
    if (
      !Array.isArray(endpointSignatures) ||
      !endpointSignatures.every((signature) => typeof signature === 'string')
    ) {
      throw new CatalogError(
        'ENTRY_INVALID_FIELD',
        `${where}.endpointSignatures must be an array of strings`,
      );
    }
    if (!isPlainObject(schemas)) {
      throw new CatalogError('ENTRY_INVALID_FIELD', `${where}.schemas must be an object`);
    }
    if (!isPlainObject(seeds)) {
      throw new CatalogError('ENTRY_INVALID_FIELD', `${where}.seeds must be an object`);
    }
    entries.push({
      legacyId,
      name,
      code,
      tags: [...(tags as string[])],
      endpointSignatures: [...(endpointSignatures as string[])],
      schemas: { ...(schemas as Record<string, unknown>) },
      seeds: { ...(seeds as Record<string, unknown>) },
    });
  }
  return { schemaVersion: SCHEMA_VERSION, exportedAt: document.exportedAt as string, sourceVersion: document.sourceVersion as string, entries };
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== typeof b) return false;
  if (a === null || b === null || typeof a !== 'object') return false;
  const aArray = Array.isArray(a);
  const bArray = Array.isArray(b);
  if (aArray !== bArray) return false;
  if (aArray) {
    const arrA = a as unknown[];
    const arrB = b as unknown[];
    if (arrA.length !== arrB.length) return false;
    for (let i = 0; i < arrA.length; i += 1) {
      if (!deepEqual(arrA[i], arrB[i])) return false;
    }
    return true;
  }
  const keysA = Object.keys(a as Record<string, unknown>);
  const keysB = Object.keys(b as Record<string, unknown>);
  if (keysA.length !== keysB.length) return false;
  for (const key of keysA) {
    const objB = b as Record<string, unknown>;
    if (!Object.prototype.hasOwnProperty.call(objB, key)) return false;
    if (!deepEqual((a as Record<string, unknown>)[key], objB[key])) return false;
  }
  return true;
}

/**
 * Dry-run import: parses an exported envelope (already validated) and reports
 * counts (seeds, changed seeds, additions, duplicates, conflicts, rejected)
 * against the current catalog WITHOUT writing anything.
 *
 * Classification (each entry counted exactly once, in precedence order):
 *  - rejected:   entry is structurally invalid
 *  - duplicates: legacyId already seen earlier in this envelope
 *  - additions:  legacyId absent from the current catalog
 *  - changedSeeds: legacyId is a known seed id present in the catalog but its
 *      stored payload differs from the incoming entry
 *  - seeds:      legacyId present in the catalog and payload identical (no-op)
 *  - conflicts:  legacyId present in the catalog, is not a known seed id, and
 *      payload differs — importing would overwrite unrelated catalog data
 *
 * Idempotent: the report is pure in the envelope and current catalog, so
 * reimporting the same file yields identical counts. Nothing is written.
 */
export function dryRunImport(envelope: CatalogEnvelope, currentCatalog: readonly CatalogEntry[]): DryRunReport {
  const currentById = new Map<string, CatalogEntry>();
  for (const entry of currentCatalog) {
    if (currentById.has(entry.legacyId)) {
      throw new CatalogError(
        'DUPLICATE_CURRENT_ID',
        `current catalog contains duplicate legacyId "${entry.legacyId}"`,
      );
    }
    currentById.set(entry.legacyId, entry);
  }

  const seen = new Set<string>();
  const results: EntryResult[] = [];
  let seeds = 0;
  let changedSeeds = 0;
  let additions = 0;
  let duplicates = 0;
  let conflicts = 0;
  let rejected = 0;

  for (const entry of envelope.entries) {
    const id = entry.legacyId;

    if (!entryShapeOk(entry)) {
      rejected += 1;
      results.push({ legacyId: id, category: 'rejected', reason: `legacyId "${id}" is not a valid catalog entry` });
      continue;
    }

    if (seen.has(id)) {
      duplicates += 1;
      results.push({
        legacyId: id,
        category: 'duplicates',
        reason: `legacyId "${id}" appears more than once in the envelope`,
      });
      continue;
    }
    seen.add(id);

    const existing = currentById.get(id);
    if (!existing) {
      additions += 1;
      results.push({
        legacyId: id,
        category: 'additions',
        reason: `legacyId "${id}" is not present in the current catalog`,
      });
      continue;
    }

    if (isSeedId(id)) {
      if (deepEqual(existing, entry)) {
        seeds += 1;
        results.push({ legacyId: id, category: 'seeds', reason: `legacyId "${id}" is an intact seed` });
      } else {
        changedSeeds += 1;
        results.push({
          legacyId: id,
          category: 'changedSeeds',
          reason: `legacyId "${id}" is a seed whose stored payload differs`,
        });
      }
      continue;
    }

    // Identical non-seed entries stay in the `seeds` (no-op) bucket to keep
    // the six-field C2 DryRunReport schema stable.
    if (deepEqual(existing, entry)) {
      seeds += 1;
      results.push({ legacyId: id, category: 'seeds', reason: `legacyId "${id}" is already consistent with the catalog` });
    } else {
      conflicts += 1;
      results.push({
        legacyId: id,
        category: 'conflicts',
        reason: `legacyId "${id}" exists in the catalog with different payload; import would overwrite unrelated data`,
      });
    }
  }

  const total = envelope.entries.length;
  return {
    schemaVersion: envelope.schemaVersion,
    total,
    seeds,
    changedSeeds,
    additions,
    duplicates,
    conflicts,
    rejected,
    entries: results,
  };
}
