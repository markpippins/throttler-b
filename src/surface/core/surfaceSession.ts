/**
 * SurfaceSession — multi-surface editing session state, host-side.
 *
 * Decision D1-D5 (9458b601) keeps surface identity as `{ container, surfaceId }`
 * and makes the active surface a session pointer, not DesignIR data. Ranked
 * follow-up item 5 (c6551b58) asked the builder to edit more than one surface in
 * one session instead of one at a time.
 *
 * A session is an ordered list of open surfaces plus an active key:
 *
 * - library entries keep their stable `SurfaceLibraryEntry.id` as `surfaceId`
 *   and are keyed `library:<entryId>`;
 * - drafts are session-only surfaces keyed `draft:<designIrId>`, including an
 *   unsaved snapshot of the seeded canvas.
 *
 * The module is pure: it never reads or writes storage, never reads a tab or
 * DOM selector, and never mutates an input model. Callers own persistence
 * through the existing D1-D5 helpers and pass the active entry's target as the
 * context default.
 */

import { SurfaceBuilderError } from './surfaceBuilderModel';
import {
  createSurfaceLayoutModel,
  type SurfaceLayoutModel,
} from './surfaceLayoutModel';
import { draftSurfaceTarget, librarySurfaceTarget, type SurfaceTarget } from './surfaceTarget';
import type { SurfaceLibraryEntry } from './surfaceLibrary';

export type SurfaceSessionKind = 'library' | 'draft';

export interface SurfaceSessionEntry {
  /** Unique in-session key: `library:<entryId>` or `draft:<designIrId>`. */
  key: string;
  kind: SurfaceSessionKind;
  /** Library entry id for `library`, DesignIR surface id for `draft`. */
  surfaceId: string;
  name: string;
  model: SurfaceLayoutModel;
  dirty: boolean;
  savedAt?: string;
}

export interface DuplicateSessionOptions {
  /** Names already taken outside the session (for example library names). */
  takenNames?: Iterable<string>;
  /** Surface ids already taken outside the session (library identities). */
  takenIds?: Iterable<string>;
}

export function librarySessionKey(entryId: string): string {
  return `library:${entryId}`;
}

export function draftSessionKey(surfaceId: string): string {
  return `draft:${surfaceId}`;
}

/** The D1-D5 target that addresses this in-session surface. */
export function sessionEntryTarget(entry: SurfaceSessionEntry): SurfaceTarget {
  return entry.kind === 'library'
    ? librarySurfaceTarget(entry.surfaceId)
    : draftSurfaceTarget(entry.surfaceId);
}

export function createLibrarySessionEntry(
  libraryEntry: SurfaceLibraryEntry,
  model: SurfaceLayoutModel,
  dirty = false,
): SurfaceSessionEntry {
  return {
    key: librarySessionKey(libraryEntry.id),
    kind: 'library',
    surfaceId: libraryEntry.id,
    name: libraryEntry.name,
    model,
    dirty,
    savedAt: libraryEntry.savedAt,
  };
}

export function createDraftSessionEntry(
  model: SurfaceLayoutModel,
  name = 'Canvas draft',
  dirty = true,
): SurfaceSessionEntry {
  return {
    key: draftSessionKey(model.surfaceId),
    kind: 'draft',
    surfaceId: model.surfaceId,
    name,
    model,
    dirty,
  };
}

/** Replaces an entry with the same key, or appends it in open order. */
export function upsertSurfaceSessionEntry(
  entries: readonly SurfaceSessionEntry[],
  entry: SurfaceSessionEntry,
): SurfaceSessionEntry[] {
  const index = entries.findIndex((candidate) => candidate.key === entry.key);
  if (index < 0) return [...entries, entry];
  return entries.map((candidate, candidateIndex) =>
    candidateIndex === index ? entry : candidate,
  );
}

export function removeSurfaceSessionEntry(
  entries: readonly SurfaceSessionEntry[],
  key: string,
): SurfaceSessionEntry[] {
  return entries.filter((entry) => entry.key !== key);
}

export function sessionEntryByKey(
  entries: readonly SurfaceSessionEntry[],
  key: string | null,
): SurfaceSessionEntry | null {
  if (key === null) return null;
  return entries.find((entry) => entry.key === key) ?? null;
}

export function sessionEntryByLibraryId(
  entries: readonly SurfaceSessionEntry[],
  libraryId: string,
): SurfaceSessionEntry | null {
  return sessionEntryByKey(entries, librarySessionKey(libraryId));
}

/** Resolve a required session key with the coded refusal from the D1-D5 ruling. */
export function requireSessionEntry(
  entries: readonly SurfaceSessionEntry[],
  key: string | null,
): SurfaceSessionEntry {
  const entry = sessionEntryByKey(entries, key);
  if (entry) return entry;
  throw new SurfaceBuilderError(
    'UNKNOWN_TARGET',
    'The active surface is no longer in the session; it may have been deleted from the library.',
  );
}

function uniqueName(base: string, taken: Set<string>): string {
  for (let attempt = 1; ; attempt += 1) {
    const candidate = attempt === 1 ? `${base} copy` : `${base} copy ${attempt}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

function uniqueSurfaceId(base: string, used: Set<string>): string {
  if (!used.has(base)) return base;
  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

/**
 * Copies one open surface into a new session-only draft. The copy gets its own
 * DesignIR surface id and a unique session name; the original entry and storage
 * are untouched. Nothing is persisted until an explicit save-as-new.
 *
 * Active wiring is host-side per session key; the builder copies the source
 * wiring's edges into the new draft key so session duplicate matches library
 * Duplicate and Save as new (edges carried, deliveries fresh).
 */
export function duplicateSessionEntry(
  entries: readonly SurfaceSessionEntry[],
  key: string,
  options: DuplicateSessionOptions = {},
): { entries: SurfaceSessionEntry[]; entry: SurfaceSessionEntry } {
  const source = entries.find((entry) => entry.key === key);
  if (!source) {
    throw new SurfaceBuilderError(
      'UNKNOWN_TARGET',
      'The active surface is no longer in the session; it may have been deleted from the library.',
    );
  }
  const takenNames = new Set(entries.map((entry) => entry.name.toLowerCase()));
  for (const name of options.takenNames ?? []) takenNames.add(name.toLowerCase());
  const usedIds = new Set(entries.map((entry) => entry.surfaceId));
  for (const id of options.takenIds ?? []) usedIds.add(id);

  const surfaceId = uniqueSurfaceId(`${source.surfaceId}-copy`, usedIds);
  let model: SurfaceLayoutModel;
  try {
    model = createSurfaceLayoutModel({ ...source.model, surfaceId });
  } catch (caught) {
    throw new SurfaceBuilderError(
      'LIBRARY_INVALID',
      `[SurfaceSession] cannot duplicate "${source.name}": its model is invalid: ${String(caught)}`,
    );
  }
  const entry: SurfaceSessionEntry = {
    key: draftSessionKey(surfaceId),
    kind: 'draft',
    surfaceId,
    name: uniqueName(source.name, takenNames),
    model,
    dirty: true,
  };
  return { entries: [...entries, entry], entry };
}
