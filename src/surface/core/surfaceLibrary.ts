/**
 * SurfaceLibrary — Phase 5 slice P5-J (backlog #2), host-side.
 *
 * P5-E persists one authored surface under a single storage key. This module
 * keeps a *named* library of them in the same browser storage, reusing the
 * P5-E bundle verbatim so every surface still restores through
 * `restoreBuilderViewSpec` (complete-mount gate, DesignIR validation, host
 * pin, drift check). Nothing here changes what a spec compiles to: the pin
 * table stays default-only and authored output is untouched.
 *
 * Storage model (one atomic JSON document):
 *
 *   { kind: 'nexus.surface-builder/library', version: 1,
 *     activeId: string | null,
 *     entries: [{ id, name, savedAt, bundle: SavedBuilderViewSpec }] }
 *
 * Invariants:
 * - Reads always go through storage; there is no in-memory fallback. A
 *   neutered or missing write therefore fails loudly instead of pretending to
 *   persist (every write is read back and compared byte-for-byte).
 * - Names are non-empty and unique (case-insensitive, trimmed); ids are
 *   stable slugs so a surface can be addressed across reloads.
 * - Exactly one entry may be active; deleting or corrupting it clears the
 *   active pointer rather than resurrecting the seed over the user's work.
 * - P5-M polish: entries are in user order (the array itself, so it survives a
 *   reload); export/import move a single surface as portable JSON and import
 *   never renames or replaces.
 * - Every entry-creating write mints its own DesignIR surface id from the new
 *   entry id and recompiles once, so no two entries share an identity and the
 *   save guard never has to refuse a pair this code wrote.
 */

import { projectionCoreIdentity } from '@nexus/projection-core';
import {
  SurfaceBuilderError,
  compileBuilderSurface,
  parseBuilderViewSpecBundle,
  parseSavedEdges,
  restoreBuilderViewSpec,
  type BuilderViewSpecStorage,
  type CompiledBuilderProvenance,
  type SavedBuilderViewSpec,
} from './surfaceBuilderModel';
import {
  createSurfaceLayoutModel,
  type SurfaceLayoutModel,
} from './surfaceLayoutModel';
import {
  wireEdgeId,
  type EventWiring,
  type WireEdge,
  type WireHydrationReport,
} from './surfaceEventWiring';

export const SURFACE_LIBRARY_STORAGE_KEY = 'nexus.surface-builder.library.v1';

export interface SurfaceLibraryEntry {
  id: string;
  name: string;
  savedAt: string;
  /** Optional server-returned ETag/revision; absent on legacy entries. */
  revision?: string;
  /** The exact P5-E bundle, so restore goes through the same verified path. */
  bundle: SavedBuilderViewSpec;
}

export interface SurfaceLibrary {
  kind: 'nexus.surface-builder/library';
  version: 1;
  activeId: string | null;
  entries: SurfaceLibraryEntry[];
}

const LIBRARY_KIND = 'nexus.surface-builder/library' as const;

function emptyLibrary(): SurfaceLibrary {
  return { kind: LIBRARY_KIND, version: 1, activeId: null, entries: [] };
}

function invalid(message: string): never {
  throw new SurfaceBuilderError('LIBRARY_INVALID', `[SurfaceLibrary] ${message}`);
}

function isEntry(value: unknown): value is SurfaceLibraryEntry {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Partial<SurfaceLibraryEntry>;
  return (
    typeof entry.id === 'string' &&
    entry.id.length > 0 &&
    typeof entry.name === 'string' &&
    entry.name.length > 0 &&
    typeof entry.savedAt === 'string' &&
    (entry.revision === undefined || typeof entry.revision === 'string') &&
    typeof entry.bundle === 'object' &&
    entry.bundle !== null
  );
}

/**
 * Reads the library document. A missing key is an empty library (first use);
 * a malformed document is refused rather than silently discarded.
 */
export function readSurfaceLibrary(storage: BuilderViewSpecStorage): SurfaceLibrary {
  const raw = storage.getItem(SURFACE_LIBRARY_STORAGE_KEY);
  if (raw === null) return emptyLibrary();

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return invalid(`library at "${SURFACE_LIBRARY_STORAGE_KEY}" is not JSON`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return invalid('library document must be an object');
  }
  const document = parsed as Partial<SurfaceLibrary>;
  if (document.kind !== LIBRARY_KIND || document.version !== 1) {
    return invalid('library document has an unknown kind or version');
  }
  if (!Array.isArray(document.entries) || !document.entries.every(isEntry)) {
    return invalid('library entries are malformed');
  }
  const ids = new Set(document.entries.map((entry) => entry.id));
  const names = new Set(document.entries.map((entry) => entry.name.toLowerCase()));
  if (ids.size !== document.entries.length) return invalid('library entries share an id');
  if (names.size !== document.entries.length) return invalid('library entries share a name');
  if (
    document.activeId !== null &&
    (typeof document.activeId !== 'string' || !ids.has(document.activeId))
  ) {
    return invalid('library active surface does not resolve to an entry');
  }

  return {
    kind: LIBRARY_KIND,
    version: 1,
    activeId: document.activeId ?? null,
    entries: document.entries,
  };
}

/**
 * Writes the library and verifies the write by reading it back. A storage
 * that drops the write (quota, private mode, a stub) throws
 * `LIBRARY_WRITE_FAILED` — never a silent in-memory fallback.
 */
export function writeSurfaceLibrary(
  storage: BuilderViewSpecStorage,
  library: SurfaceLibrary,
): SurfaceLibrary {
  const raw = JSON.stringify(library);
  storage.setItem(SURFACE_LIBRARY_STORAGE_KEY, raw);
  const echoed = storage.getItem(SURFACE_LIBRARY_STORAGE_KEY);
  if (echoed !== raw) {
    throw new SurfaceBuilderError(
      'LIBRARY_WRITE_FAILED',
      `[SurfaceLibrary] browser storage did not persist the library at "${SURFACE_LIBRARY_STORAGE_KEY}"`,
    );
  }
  return library;
}

export function listLibrarySurfaces(storage: BuilderViewSpecStorage): SurfaceLibraryEntry[] {
  return readSurfaceLibrary(storage).entries;
}

/** The active entry, or `null` when no surface is active. */
export function activeLibrarySurface(storage: BuilderViewSpecStorage): SurfaceLibraryEntry | null {
  const library = readSurfaceLibrary(storage);
  if (library.activeId === null) return null;
  const entry = library.entries.find((candidate) => candidate.id === library.activeId);
  if (!entry) {
    throw new SurfaceBuilderError(
      'LIBRARY_NOT_FOUND',
      `[SurfaceLibrary] active surface "${library.activeId}" is missing from the library`,
    );
  }
  return entry;
}

export function findLibrarySurface(
  storage: BuilderViewSpecStorage,
  id: string,
): SurfaceLibraryEntry {
  const entry = readSurfaceLibrary(storage).entries.find((candidate) => candidate.id === id);
  if (!entry) {
    throw new SurfaceBuilderError(
      'LIBRARY_NOT_FOUND',
      `[SurfaceLibrary] no surface "${id}" in the library`,
    );
  }
  return entry;
}

function normalizeName(name: string): string {
  const trimmed = name.trim();
  if (trimmed.length === 0) {
    throw new SurfaceBuilderError(
      'LIBRARY_EMPTY_NAME',
      '[SurfaceLibrary] a surface name cannot be empty',
    );
  }
  return trimmed;
}

function assertNameAvailable(
  entries: SurfaceLibraryEntry[],
  name: string,
  exceptId?: string,
): void {
  const taken = entries.some(
    (entry) => entry.id !== exceptId && entry.name.toLowerCase() === name.toLowerCase(),
  );
  if (taken) {
    throw new SurfaceBuilderError(
      'LIBRARY_DUPLICATE_NAME',
      `[SurfaceLibrary] a surface named "${name}" already exists`,
    );
  }
}

/** `Name copy`, then `Name copy 2`, … — the first free copy name. */
function copyNameFor(entries: SurfaceLibraryEntry[], base: string): string {
  const taken = new Set(entries.map((entry) => entry.name.toLowerCase()));
  for (let attempt = 1; ; attempt += 1) {
    const candidate = attempt === 1 ? `${base} copy` : `${base} copy ${attempt}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

/** The DesignIR surface id a stored bundle restores with (tree id fallback). */
function storedDesignSurfaceId(entry: SurfaceLibraryEntry): string {
  return entry.bundle.designIR.id ?? entry.bundle.designIR.layoutTree.surfaceId;
}

/** The first free id starting from `base`, suffixed `-2`, `-3`, … on a clash. */
function uniqueDesignSurfaceId(used: Set<string>, base: string): string {
  if (!used.has(base)) return base;
  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

/**
 * The DesignIR surface id for a new entry. It starts from the entry id and is
 * suffixed only when an existing entry already carries that DesignIR id, so
 * `duplicateLibrarySurface` never reuses an identity.
 */
function designSurfaceIdFor(entries: SurfaceLibraryEntry[], base: string): string {
  return uniqueDesignSurfaceId(new Set(entries.map(storedDesignSurfaceId)), base);
}

function slugFor(name: string, entries: SurfaceLibraryEntry[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'surface';
  const used = new Set(entries.map((entry) => entry.id));
  if (!used.has(base)) return base;
  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

/**
 * Compiles a model into the exact P5-E bundle, so every save (new or replace)
 * verifies the mount the same way. Shared by `saveSurfaceToLibrary` and
 * `replaceLibrarySurface`.
 */
function cloneEdges(edges: readonly WireEdge[] = []): WireEdge[] {
  return parseSavedEdges(edges).map((edge) => ({
    fromRoleId: edge.fromRoleId,
    fromPort: edge.fromPort,
    toRoleId: edge.toRoleId,
    toPort: edge.toPort,
  }));
}

export function edgeSetsEqual(
  left: readonly WireEdge[] | undefined,
  right: readonly WireEdge[] | undefined,
): boolean {
  const leftIds = new Set((left ?? []).map((edge) => wireEdgeId(edge)));
  const rightIds = new Set((right ?? []).map((edge) => wireEdgeId(edge)));
  if (leftIds.size !== rightIds.size) return false;
  for (const id of leftIds) {
    if (!rightIds.has(id)) return false;
  }
  return true;
}

function compileSurfaceBundle(
  model: SurfaceLayoutModel,
  savedAt: string,
  edges: readonly WireEdge[] = [],
): SavedBuilderViewSpec {
  let compiled: ReturnType<typeof compileBuilderSurface>;
  try {
    compiled = compileBuilderSurface(model);
  } catch (caught) {
    if (caught instanceof SurfaceBuilderError) throw caught;
    // A capability with no registered implementation throws from the selector;
    // surface it as the same coded refusal the builder reports elsewhere.
    throw new SurfaceBuilderError(
      'INCOMPLETE_MOUNT',
      `[SurfaceLibrary] the canvas does not compile to a mountable surface: ${String(caught)}`,
    );
  }
  return {
    kind: 'nexus.surface-builder/viewspec',
    version: 1,
    savedAt,
    designIR: compiled.designIR,
    viewSpec: compiled.viewSpec,
    widgetTypes: compiled.provenance.widgetTypes,
    edges: cloneEdges(edges),
    identity: projectionCoreIdentity(),
  };
}

/**
 * Saves the current model under `name` as a new library surface. Mints a
 * DesignIR id from the new entry id and recompiles once, so the design and the
 * layout carry that id and a save can never share an identity with an existing
 * entry. An incomplete mount is refused exactly as the P5-E save is. The new
 * surface becomes active.
 */
export function saveSurfaceToLibrary(
  storage: BuilderViewSpecStorage,
  name: string,
  model: SurfaceLayoutModel,
  savedAt: string = new Date().toISOString(),
  edges: readonly WireEdge[] = [],
): { library: SurfaceLibrary; entry: SurfaceLibraryEntry } {
  const library = readSurfaceLibrary(storage);
  const normalized = normalizeName(name);
  assertNameAvailable(library.entries, normalized);

  const entryId = slugFor(normalized, library.entries);
  const designSurfaceId = designSurfaceIdFor(library.entries, entryId);
  let identified: SurfaceLayoutModel;
  try {
    identified = createSurfaceLayoutModel({ ...model, surfaceId: designSurfaceId });
  } catch (caught) {
    throw new SurfaceBuilderError(
      'LIBRARY_INVALID',
      `[SurfaceLibrary] cannot save "${normalized}": its model is invalid: ${String(caught)}`,
    );
  }
  const bundle = compileSurfaceBundle(identified, savedAt, edges);
  const entry: SurfaceLibraryEntry = {
    id: entryId,
    name: normalized,
    savedAt,
    bundle,
  };
  const next: SurfaceLibrary = {
    ...library,
    activeId: entry.id,
    entries: [...library.entries, entry],
  };
  return { library: writeSurfaceLibrary(storage, next), entry };
}

/**
 * Replaces the bundle of an existing surface. The id and the name stay the
 * same, so an edit is saved back to the surface it came from. Compiles the
 * model first, exactly as `saveSurfaceToLibrary`, so an incomplete mount is
 * refused instead of stored. A target that disappeared refuses
 * `LIBRARY_NOT_FOUND`; a corrupt library refuses `LIBRARY_INVALID`.
 */
export function replaceLibrarySurface(
  storage: BuilderViewSpecStorage,
  id: string,
  model: SurfaceLayoutModel,
  savedAt: string = new Date().toISOString(),
  edges: readonly WireEdge[] = [],
): { library: SurfaceLibrary; entry: SurfaceLibraryEntry } {
  const library = readSurfaceLibrary(storage);
  const existing = library.entries.find((candidate) => candidate.id === id);
  if (!existing) {
    throw new SurfaceBuilderError(
      'LIBRARY_NOT_FOUND',
      `[SurfaceLibrary] no surface "${id}" in the library`,
    );
  }
  const entry: SurfaceLibraryEntry = {
    ...existing,
    savedAt,
    bundle: compileSurfaceBundle(model, savedAt, edges),
  };
  const next: SurfaceLibrary = {
    ...library,
    entries: library.entries.map((candidate) => (candidate.id === id ? entry : candidate)),
  };
  return { library: writeSurfaceLibrary(storage, next), entry };
}

export interface LoadedLibrarySurface {
  library: SurfaceLibrary;
  entry: SurfaceLibraryEntry;
  model: SurfaceLayoutModel;
  provenance: CompiledBuilderProvenance;
  wiring: EventWiring;
  hydration: WireHydrationReport;
}

/**
 * Loads a named surface through the shared restore path (complete-mount gate,
 * DesignIR validation, host pin, drift check) and makes it active.
 */
export function switchLibrarySurface(
  storage: BuilderViewSpecStorage,
  id: string,
  currentModel: SurfaceLayoutModel,
): LoadedLibrarySurface {
  const library = readSurfaceLibrary(storage);
  const entry = library.entries.find((candidate) => candidate.id === id);
  if (!entry) {
    throw new SurfaceBuilderError(
      'LIBRARY_NOT_FOUND',
      `[SurfaceLibrary] no surface "${id}" in the library`,
    );
  }
  const restored = restoreBuilderViewSpec(entry.bundle, currentModel);
  const next = writeSurfaceLibrary(storage, { ...library, activeId: entry.id });
  return {
    library: next,
    entry,
    model: restored.model,
    provenance: restored.provenance,
    wiring: restored.wiring,
    hydration: restored.hydration,
  };
}

/** Renames a surface, keeping ids stable and names unique. */
export function renameLibrarySurface(
  storage: BuilderViewSpecStorage,
  id: string,
  name: string,
): SurfaceLibrary {
  const library = readSurfaceLibrary(storage);
  const entry = library.entries.find((candidate) => candidate.id === id);
  if (!entry) {
    throw new SurfaceBuilderError(
      'LIBRARY_NOT_FOUND',
      `[SurfaceLibrary] no surface "${id}" in the library`,
    );
  }
  const normalized = normalizeName(name);
  assertNameAvailable(library.entries, normalized, id);
  const next: SurfaceLibrary = {
    ...library,
    entries: library.entries.map((candidate) =>
      candidate.id === id ? { ...candidate, name: normalized } : candidate,
    ),
  };
  return writeSurfaceLibrary(storage, next);
}

/**
 * Duplicates a surface as a copy. The copy gets its own entry id, its own
 * unique name, and its own DesignIR surface id (minted from the entry id, so
 * both copies can be saved). The authored layout, roles, and stored edges are
 * kept; the bundle is recompiled once so its DesignIR and ViewSpec agree on
 * the new id. The active pointer is left alone (duplicating is organisation,
 * not navigation).
 */
export function duplicateLibrarySurface(
  storage: BuilderViewSpecStorage,
  id: string,
  name?: string,
  savedAt: string = new Date().toISOString(),
): { library: SurfaceLibrary; entry: SurfaceLibraryEntry } {
  const library = readSurfaceLibrary(storage);
  const source = library.entries.find((candidate) => candidate.id === id);
  if (!source) {
    throw new SurfaceBuilderError(
      'LIBRARY_NOT_FOUND',
      `[SurfaceLibrary] no surface "${id}" in the library`,
    );
  }
  const normalized =
    name === undefined ? copyNameFor(library.entries, source.name) : normalizeName(name);
  assertNameAvailable(library.entries, normalized);
  const entryId = slugFor(normalized, library.entries);
  const designSurfaceId = designSurfaceIdFor(library.entries, entryId);

  let model: SurfaceLayoutModel;
  try {
    model = createSurfaceLayoutModel({
      ...source.bundle.designIR.layoutTree,
      surfaceId: designSurfaceId,
    });
  } catch (caught) {
    throw new SurfaceBuilderError(
      'LIBRARY_INVALID',
      `[SurfaceLibrary] cannot duplicate "${id}": its stored model is invalid: ${String(caught)}`,
    );
  }

  const entry: SurfaceLibraryEntry = {
    id: entryId,
    name: normalized,
    savedAt,
    bundle: compileSurfaceBundle(model, savedAt, source.bundle.edges ?? []),
  };
  const next: SurfaceLibrary = { ...library, entries: [...library.entries, entry] };
  return { library: writeSurfaceLibrary(storage, next), entry };
}

/** One entry whose DesignIR surface id the migration changed. */
export interface ReidentifiedLibrarySurface {
  id: string;
  name: string;
  from: string;
  to: string;
}

export interface ReidentifyLibraryResult {
  library: SurfaceLibrary;
  changed: ReidentifiedLibrarySurface[];
}

/**
 * One-time repair for libraries written before a duplicate minted its own
 * DesignIR id. The first entry in stored order keeps each id; every later entry
 * with the same id gets a fresh one (from its entry id, suffixed against all
 * current and newly assigned ids) and is recompiled once with the entry's
 * existing `savedAt`. A recompile is allowed only when it reproduces the stored
 * bundle exactly under the old id; a bundle that is not a clean compile refuses
 * `LIBRARY_INVALID` instead of losing stored fields. The library is written only
 * when an entry changed, so the pass is idempotent, and any refusal writes
 * nothing.
 */
export function reidentifyDuplicateLibrarySurfaces(
  storage: BuilderViewSpecStorage,
): ReidentifyLibraryResult {
  const library = readSurfaceLibrary(storage);
  const used = new Set(library.entries.map(storedDesignSurfaceId));
  const seen = new Set<string>();
  const changed: ReidentifiedLibrarySurface[] = [];
  const entries = library.entries.map((entry) => {
    const currentId = storedDesignSurfaceId(entry);
    if (!seen.has(currentId)) {
      seen.add(currentId);
      return entry;
    }
    const nextId = uniqueDesignSurfaceId(used, entry.id);
    used.add(nextId);
    seen.add(nextId);
    let model: SurfaceLayoutModel;
    try {
      // Losslessness guard: recompile the stored model under its existing id
      // and require an exact match with the stored bundle. A bundle that is not
      // a clean compile (extra fields, a manual viewSpec edit) would lose data
      // if recompiled, so the pass refuses instead of silently dropping it.
      const sourceModel = createSurfaceLayoutModel({ ...entry.bundle.designIR.layoutTree });
      const storedEdges = entry.bundle.edges ?? [];
      const baseline = compileSurfaceBundle(sourceModel, entry.savedAt, storedEdges);
      const lossless =
        JSON.stringify(baseline.designIR) === JSON.stringify(entry.bundle.designIR) &&
        JSON.stringify(baseline.viewSpec) === JSON.stringify(entry.bundle.viewSpec) &&
        JSON.stringify(baseline.widgetTypes) === JSON.stringify(entry.bundle.widgetTypes) &&
        edgeSetsEqual(baseline.edges, entry.bundle.edges);
      if (!lossless) {
        throw new SurfaceBuilderError(
          'LIBRARY_INVALID',
          `[SurfaceLibrary] cannot re-identify "${entry.id}": its stored bundle is not a clean compile`,
        );
      }
      model = createSurfaceLayoutModel({
        ...entry.bundle.designIR.layoutTree,
        surfaceId: nextId,
      });
    } catch (caught) {
      if (caught instanceof SurfaceBuilderError) throw caught;
      throw new SurfaceBuilderError(
        'LIBRARY_INVALID',
        `[SurfaceLibrary] cannot re-identify "${entry.id}": its stored model is invalid: ${String(caught)}`,
      );
    }
    changed.push({ id: entry.id, name: entry.name, from: currentId, to: nextId });
    return {
      ...entry,
      bundle: compileSurfaceBundle(model, entry.savedAt, entry.bundle.edges ?? []),
    };
  });
  if (changed.length === 0) return { library, changed };
  const next: SurfaceLibrary = { ...library, entries };
  return { library: writeSurfaceLibrary(storage, next), changed };
}

/** Portable single-surface document produced by `exportLibrarySurface`. */
export const SURFACE_LIBRARY_EXPORT_KIND = 'nexus.surface-builder/library-export' as const;

export interface SurfaceLibraryExport {
  kind: typeof SURFACE_LIBRARY_EXPORT_KIND;
  version: 1;
  name: string;
  savedAt: string;
  bundle: SavedBuilderViewSpec;
}

/**
 * Exports one surface as portable JSON text: the exact stored bundle plus the
 * name it had. The text is self-contained, so it can be pasted into another
 * browser and imported there.
 */
export function exportLibrarySurface(storage: BuilderViewSpecStorage, id: string): string {
  const entry = findLibrarySurface(storage, id);
  const document: SurfaceLibraryExport = {
    kind: SURFACE_LIBRARY_EXPORT_KIND,
    version: 1,
    name: entry.name,
    savedAt: entry.savedAt,
    bundle: entry.bundle,
  };
  return JSON.stringify(document, null, 2);
}

/**
 * Imports exported JSON text as a new surface. The bundle is validated with
 * the same parser the library reader uses, then required to be a clean
 * compile of its stored layout. It is recompiled once under a DesignIR id
 * minted from the new entry id, so the import never shares an identity with an
 * existing entry; a bundle the compile would change refuses `LIBRARY_INVALID`
 * and writes nothing. The import is not made active and must not reuse a name:
 * an outside document never silently renames or replaces the user's work.
 */
export function importLibrarySurface(
  storage: BuilderViewSpecStorage,
  text: string,
  name?: string,
  savedAt: string = new Date().toISOString(),
): { library: SurfaceLibrary; entry: SurfaceLibraryEntry } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return invalid('the imported surface is not JSON');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    return invalid('the imported surface must be an object');
  }
  const document = parsed as Partial<SurfaceLibraryExport>;
  if (document.kind !== SURFACE_LIBRARY_EXPORT_KIND || document.version !== 1) {
    return invalid('the imported surface has an unknown kind or version');
  }
  if (typeof document.name !== 'string' || document.name.trim().length === 0) {
    return invalid('the imported surface carries no name');
  }
  if (typeof document.bundle !== 'object' || document.bundle === null) {
    return invalid('the imported surface carries no bundle');
  }
  let bundle: SavedBuilderViewSpec;
  try {
    bundle = parseBuilderViewSpecBundle(JSON.stringify(document.bundle));
  } catch (caught) {
    return invalid(`the imported bundle is invalid: ${String(caught)}`);
  }

  const library = readSurfaceLibrary(storage);
  const normalized = normalizeName(name ?? document.name);
  assertNameAvailable(library.entries, normalized);
  const entryId = slugFor(normalized, library.entries);
  const designSurfaceId = designSurfaceIdFor(library.entries, entryId);

  // Losslessness guard: the imported bundle must be a clean compile of its own
  // layoutTree under its existing DesignIR id. A hand-edited bundle (an extra
  // designIR field, a modified viewSpec) would lose data on recompile, so
  // refuse instead of storing identity the compiler cannot reproduce.
  const oldId = bundle.designIR.id ?? bundle.designIR.layoutTree.surfaceId;
  let sourceModel: SurfaceLayoutModel;
  try {
    sourceModel = createSurfaceLayoutModel({
      ...bundle.designIR.layoutTree,
      surfaceId: oldId,
    });
  } catch (caught) {
    return invalid(`the imported bundle's model is invalid: ${String(caught)}`);
  }
  const storedEdges = bundle.edges ?? [];
  let baseline: SavedBuilderViewSpec;
  try {
    baseline = compileSurfaceBundle(sourceModel, bundle.savedAt, storedEdges);
  } catch (caught) {
    return invalid(`the imported bundle is not a clean compile of its stored layout: ${String(caught)}`);
  }
  const lossless =
    JSON.stringify(baseline.designIR) === JSON.stringify(bundle.designIR) &&
    JSON.stringify(baseline.viewSpec) === JSON.stringify(bundle.viewSpec) &&
    JSON.stringify(baseline.widgetTypes) === JSON.stringify(bundle.widgetTypes) &&
    edgeSetsEqual(baseline.edges, bundle.edges);
  if (!lossless) {
    return invalid('the imported bundle is not a clean compile of its stored layout');
  }

  // Recompile under a fresh DesignIR id minted from the new entry id, so the
  // imported surface never shares an identity with an existing entry.
  let importedBundle: SavedBuilderViewSpec;
  try {
    const identified = createSurfaceLayoutModel({
      ...bundle.designIR.layoutTree,
      surfaceId: designSurfaceId,
    });
    importedBundle = compileSurfaceBundle(identified, savedAt, storedEdges);
  } catch (caught) {
    return invalid(`the imported bundle cannot be re-identified: ${String(caught)}`);
  }
  const entry: SurfaceLibraryEntry = {
    id: entryId,
    name: normalized,
    savedAt,
    bundle: importedBundle,
  };
  const next: SurfaceLibrary = { ...library, entries: [...library.entries, entry] };
  return { library: writeSurfaceLibrary(storage, next), entry };
}

/**
 * Moves a surface one place up or down in the user-visible library order. The
 * order is the stored entry order, so it survives a reload. A move at either
 * boundary is a no-op that still round-trips the document.
 */
export function moveLibrarySurface(
  storage: BuilderViewSpecStorage,
  id: string,
  direction: 'up' | 'down',
): SurfaceLibrary {
  const library = readSurfaceLibrary(storage);
  const index = library.entries.findIndex((entry) => entry.id === id);
  if (index < 0) {
    throw new SurfaceBuilderError(
      'LIBRARY_NOT_FOUND',
      `[SurfaceLibrary] no surface "${id}" in the library`,
    );
  }
  if (direction !== 'up' && direction !== 'down') {
    return invalid(`unknown move direction ${JSON.stringify(direction)}`);
  }
  const target = direction === 'up' ? index - 1 : index + 1;
  if (target < 0 || target >= library.entries.length) return library;
  const entries = [...library.entries];
  const [moved] = entries.splice(index, 1);
  entries.splice(target, 0, moved as SurfaceLibraryEntry);
  return writeSurfaceLibrary(storage, { ...library, entries });
}

/**
 * Deletes a surface. Deleting the active one clears the active pointer (the
 * builder keeps the canvas it currently shows; it does not resurrect a seed).
 */
export function deleteLibrarySurface(
  storage: BuilderViewSpecStorage,
  id: string,
): SurfaceLibrary {
  const library = readSurfaceLibrary(storage);
  if (!library.entries.some((entry) => entry.id === id)) {
    throw new SurfaceBuilderError(
      'LIBRARY_NOT_FOUND',
      `[SurfaceLibrary] no surface "${id}" in the library`,
    );
  }
  const next: SurfaceLibrary = {
    ...library,
    activeId: library.activeId === id ? null : library.activeId,
    entries: library.entries.filter((entry) => entry.id !== id),
  };
  return writeSurfaceLibrary(storage, next);
}

/** One widget line in a saved-surface preview. */
export interface SurfacePreviewWidget {
  id: string;
  type: string;
}

/**
 * A read-only summary of a saved surface, derived from its stored bundle.
 * Nothing is compiled, restored, opened or written, so producing a preview
 * cannot change the canvas, the active surface or the stored bytes.
 */
export interface SurfaceLibraryPreview {
  id: string;
  name: string;
  savedAt: string;
  widgetCount: number;
  nodeCount: number;
  roleCount: number;
  widgetTypes: string[];
  widgets: SurfacePreviewWidget[];
}

/**
 * Builds a preview from one library entry. Pure: the entry is only read. The
 * bundle is re-validated with the same parser the library reader uses, so a
 * corrupt entry is refused as `LIBRARY_INVALID` instead of previewing garbage.
 */
export function describeSurfacePreview(entry: SurfaceLibraryEntry): SurfaceLibraryPreview {
  let bundle: SavedBuilderViewSpec;
  try {
    bundle = parseBuilderViewSpecBundle(JSON.stringify(entry.bundle));
  } catch (caught) {
    throw new SurfaceBuilderError(
      'LIBRARY_INVALID',
      `[SurfaceLibrary] cannot preview "${entry.id}": ${String(caught)}`,
    );
  }
  const widgets: SurfacePreviewWidget[] = bundle.viewSpec.widgets.map((widget) => ({
    id: widget.id,
    type: String(widget.widget?.type ?? ''),
  }));
  return {
    id: entry.id,
    name: entry.name,
    savedAt: entry.savedAt,
    widgetCount: widgets.length,
    nodeCount: bundle.viewSpec.layout.nodes.length,
    roleCount: Object.keys(bundle.designIR.roles ?? {}).length,
    widgetTypes: [...new Set(widgets.map((widget) => widget.type))].sort(),
    widgets,
  };
}

/**
 * Previews a stored surface without opening it: no compile, no model restore,
 * and no write, so the active pointer and the stored document stay exactly as
 * they were. Refuses an unknown id (`LIBRARY_NOT_FOUND`) and a corrupt bundle
 * (`LIBRARY_INVALID`).
 */
export function previewLibrarySurface(
  storage: BuilderViewSpecStorage,
  id: string,
): SurfaceLibraryPreview {
  const entry = findLibrarySurface(storage, id);
  return describeSurfacePreview(entry);
}

/** Re-validates a stored bundle without restoring a model (diagnostics/tests). */
export function readLibraryBundle(
  storage: BuilderViewSpecStorage,
  id: string,
): SavedBuilderViewSpec {
  const entry = findLibrarySurface(storage, id);
  return parseBuilderViewSpecBundle(JSON.stringify(entry.bundle));
}
