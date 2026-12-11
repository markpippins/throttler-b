/**
 * SurfaceOrganize — move, rename and remove a saved surface on the target that
 * was resolved for the operation.
 *
 * The target contract (decision record 9458b601) applies to organisation as it
 * already does to place and save:
 *
 * - Callers pass an explicit target and a context default. `target` wins; the
 *   default is used only when the explicit target is absent; neither refuses
 *   `NO_TARGET`.
 * - Resolution is library-only (`resolveLibraryTarget`). It reads the entry id
 *   and never restores or recompiles the bundle, so an entry whose stored
 *   bundle is broken can still be moved, renamed and removed — the operations
 *   that let a user repair or discard it.
 * - A `draft:<designIrId>` target is a valid address but not a library entry,
 *   so it refuses `NOT_LIBRARY_TARGET`. An unknown container, unknown entry or
 *   unreadable library keeps the codes the target contract already uses.
 * - Resolution and every refusal happen before a write, so a refused call
 *   leaves the stored bytes and the write count unchanged.
 *
 * The storage primitives in `surfaceLibrary.ts` keep their raw-id API; this
 * module is the seam that makes callers go through a resolved target first.
 */

import type { BuilderViewSpecStorage } from './surfaceBuilderModel';
import {
  deleteLibrarySurface,
  moveLibrarySurface,
  renameLibrarySurface,
  type SurfaceLibrary,
  type SurfaceLibraryEntry,
} from './surfaceLibrary';
import {
  resolveLibraryTarget,
  type SurfaceTarget,
  type SurfaceTargetSource,
} from './surfaceTarget';

export interface OrganizedSurfaceResult {
  target: SurfaceTarget;
  source: SurfaceTargetSource;
  library: SurfaceLibrary;
  /** The moved or renamed entry. Absent for a remove. */
  entry?: SurfaceLibraryEntry;
}

function entryOf(library: SurfaceLibrary, id: string): SurfaceLibraryEntry | undefined {
  return library.entries.find((entry) => entry.id === id);
}

/**
 * Moves the resolved library entry one place up or down. A move at a boundary
 * is a no-op that returns the document without writing, exactly as the
 * primitive does.
 */
export function moveSurfaceAtTarget(
  storage: BuilderViewSpecStorage,
  target: SurfaceTarget | null | undefined,
  defaultTarget: SurfaceTarget | null | undefined,
  direction: 'up' | 'down',
): OrganizedSurfaceResult {
  const resolved = resolveLibraryTarget(storage, target, defaultTarget);
  const library = moveLibrarySurface(storage, resolved.libraryId, direction);
  return {
    target: resolved.target,
    source: resolved.source,
    library,
    entry: entryOf(library, resolved.libraryId),
  };
}

/**
 * Renames the resolved library entry. The entry id stays the same and the name
 * must be non-empty and unique; those refusals come from the primitive and
 * happen before the write.
 */
export function renameSurfaceAtTarget(
  storage: BuilderViewSpecStorage,
  target: SurfaceTarget | null | undefined,
  defaultTarget: SurfaceTarget | null | undefined,
  name: string,
): OrganizedSurfaceResult {
  const resolved = resolveLibraryTarget(storage, target, defaultTarget);
  const library = renameLibrarySurface(storage, resolved.libraryId, name);
  return {
    target: resolved.target,
    source: resolved.source,
    library,
    entry: entryOf(library, resolved.libraryId),
  };
}

/**
 * Removes the resolved library entry. Removing the active entry clears the
 * active pointer; the operation reports no entry because the entry is gone.
 */
export function removeSurfaceAtTarget(
  storage: BuilderViewSpecStorage,
  target: SurfaceTarget | null | undefined,
  defaultTarget: SurfaceTarget | null | undefined,
): OrganizedSurfaceResult {
  const resolved = resolveLibraryTarget(storage, target, defaultTarget);
  const library = deleteLibrarySurface(storage, resolved.libraryId);
  return { target: resolved.target, source: resolved.source, library };
}
