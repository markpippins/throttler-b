/**
 * SurfaceTarget — decision record 9458b601 (D1–D5), first slice.
 *
 * A surface is identified by `{ container, surfaceId }`. It is never identified
 * by a tab, a display, a workspace, a route or an index. Two containers exist:
 *
 * - `library`: the saved-surface library document. `surfaceId` is the stable
 *   `SurfaceLibraryEntry.id`, so a saved surface is addressed across reloads.
 * - `draft:<designIrId>`: a surface held by the session. `surfaceId` is the key
 *   in `DesignIR.surfaces`, or `DesignIR.id` for a single-surface draft. The
 *   editor holds one such model today; the pair keeps the address explicit so
 *   the editor can catch up to the multi-surface IR without changing callers.
 *
 * Resolution order (D4): an explicit target wins; otherwise the context may
 * supply a default; otherwise the operation refuses `NO_TARGET`. A visibility
 * fact is never consulted: the caller passes the default as a value.
 *
 * Refusals are coded and specific:
 * - `NO_TARGET` — no explicit target and no default;
 * - `LIBRARY_INVALID` — the library cannot be read (missing storage, corrupt
 *   document);
 * - `LIBRARY_NOT_FOUND` — the library was read and has no such entry;
 * - `UNKNOWN_TARGET` — the target does not resolve (unknown container, unknown
 *   draft, or a surface id that does not belong to the draft).
 *
 * Every helper here is pure with respect to the inputs: the draft model is
 * never mutated, and resolution never writes storage.
 */

import {
  SurfaceBuilderError,
  placeRelic,
  restoreBuilderViewSpec,
  type BuilderPaletteEntry,
  type BuilderViewSpecStorage,
} from './surfaceBuilderModel';
import { findLibrarySurface } from './surfaceLibrary';
import type { SurfaceLayoutModel } from './surfaceLayoutModel';

export const LIBRARY_CONTAINER = 'library' as const;
export const DRAFT_CONTAINER_PREFIX = 'draft:' as const;

export interface SurfaceTarget {
  container: string;
  surfaceId: string;
}

/** Which tier supplied the target: the caller or the context default. */
export type SurfaceTargetSource = 'explicit' | 'default';

export interface ResolvedSurfaceTarget {
  target: SurfaceTarget;
  source: SurfaceTargetSource;
  /** The surface's model, ready for a pure editing operation. */
  model: SurfaceLayoutModel;
  /** The library entry id when the container is the library. */
  libraryId?: string;
}

/** Builds the address of a saved library surface. */
export function librarySurfaceTarget(entryId: string): SurfaceTarget {
  return { container: LIBRARY_CONTAINER, surfaceId: entryId };
}

/** Builds the address of a surface held by the session. */
export function draftSurfaceTarget(surfaceId: string): SurfaceTarget {
  return { container: `${DRAFT_CONTAINER_PREFIX}${surfaceId}`, surfaceId };
}

/** True when the container names a session draft. */
export function isDraftContainer(container: string): boolean {
  return container.startsWith(DRAFT_CONTAINER_PREFIX);
}

/** The design id carried by a draft container, or null for any other container. */
export function draftIdFromContainer(container: string): string | null {
  if (!isDraftContainer(container)) return null;
  const id = container.slice(DRAFT_CONTAINER_PREFIX.length);
  return id.length > 0 ? id : null;
}

function refuse(
  code:
    | 'NO_TARGET'
    | 'UNKNOWN_TARGET'
    | 'NOT_LIBRARY_TARGET'
    | 'LIBRARY_INVALID'
    | 'LIBRARY_NOT_FOUND',
  message: string,
  source?: SurfaceTargetSource,
): never {
  const origin = source === 'default' ? ' (from the default target)' : '';
  throw new SurfaceBuilderError(code, `[SurfaceTarget] ${message}${origin}`);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function validTargetShape(target: SurfaceTarget | null | undefined): target is SurfaceTarget {
  return (
    typeof target === 'object' &&
    target !== null &&
    isNonEmptyString(target.container) &&
    isNonEmptyString(target.surfaceId)
  );
}

/** The tier that supplies the address: an explicit target wins over a default. */
function chooseTarget(
  target: SurfaceTarget | null | undefined,
  defaultTarget: SurfaceTarget | null | undefined,
): { source: SurfaceTargetSource; chosen: SurfaceTarget } {
  if (target !== undefined && target !== null) {
    if (!validTargetShape(target)) {
      refuse('UNKNOWN_TARGET', 'an explicit target needs a container and a surface id');
    }
    return { source: 'explicit', chosen: target };
  }
  if (defaultTarget !== undefined && defaultTarget !== null) {
    if (!validTargetShape(defaultTarget)) {
      refuse('UNKNOWN_TARGET', 'the default target needs a container and a surface id', 'default');
    }
    return { source: 'default', chosen: defaultTarget };
  }
  refuse('NO_TARGET', 'an editing operation needs an explicit surface target or a context default');
}

/**
 * Resolves an edit target. Pass `target` for an explicit address and
 * `defaultTarget` for the context default. Returns the surface's model and the
 * tier that supplied the address. Never writes storage and never mutates the
 * draft.
 */
export function resolveSurfaceTarget(
  storage: BuilderViewSpecStorage | null,
  draft: SurfaceLayoutModel,
  target?: SurfaceTarget | null,
  defaultTarget?: SurfaceTarget | null,
): ResolvedSurfaceTarget {
  const { source, chosen } = chooseTarget(target, defaultTarget);

  if (chosen.container === LIBRARY_CONTAINER) {
    if (storage === null) {
      refuse('LIBRARY_INVALID', 'the library target cannot be read without browser storage', source);
    }
    // `findLibrarySurface` reads the document first, so a corrupt library
    // refuses `LIBRARY_INVALID` and an absent entry refuses `LIBRARY_NOT_FOUND`.
    // A default-tier failure keeps its code and says where the value came from.
    let entry;
    try {
      entry = findLibrarySurface(storage, chosen.surfaceId);
    } catch (error) {
      if (
        source === 'default' &&
        error instanceof SurfaceBuilderError &&
        (error.code === 'LIBRARY_NOT_FOUND' || error.code === 'LIBRARY_INVALID')
      ) {
        throw new SurfaceBuilderError(
          error.code,
          `${error.message} (from the default target)`,
        );
      }
      throw error;
    }
    const restored = restoreBuilderViewSpec(entry.bundle, draft);
    return {
      target: librarySurfaceTarget(entry.id),
      source,
      model: restored.model,
      libraryId: entry.id,
    };
  }

  if (isDraftContainer(chosen.container)) {
    const draftId = draftIdFromContainer(chosen.container);
    if (draftId === null) {
      refuse('UNKNOWN_TARGET', `draft container "${chosen.container}" names no design`, source);
    }
    if (draftId !== draft.surfaceId) {
      refuse(
        'UNKNOWN_TARGET',
        `this session holds draft "${draft.surfaceId}", not "${draftId}"`,
        source,
      );
    }
    if (chosen.surfaceId !== draft.surfaceId) {
      refuse(
        'UNKNOWN_TARGET',
        `draft "${draftId}" has no surface "${chosen.surfaceId}"`,
        source,
      );
    }
    return { target: draftSurfaceTarget(draft.surfaceId), source, model: draft };
  }

  refuse(
    'UNKNOWN_TARGET',
    `unknown container "${chosen.container}" (expected "${LIBRARY_CONTAINER}" or "${DRAFT_CONTAINER_PREFIX}<designIrId>")`,
    source,
  );
}

/** A resolved library entry address, without restoring or recompiling its model. */
export interface ResolvedLibraryTarget {
  target: SurfaceTarget;
  source: SurfaceTargetSource;
  libraryId: string;
}

/**
 * Resolves a target that must name a saved library entry. It applies the same
 * tier and shape rules as `resolveSurfaceTarget`, but reads the document
 * through `findLibrarySurface` only: no bundle restore and no recompile. That
 * keeps a surface whose stored bundle is broken movable, renameable and
 * removable — the operations a user needs to repair or discard it.
 *
 * A `draft:<designIrId>` address is valid but is not a library entry, so it
 * refuses `NOT_LIBRARY_TARGET`; an unknown container refuses `UNKNOWN_TARGET`.
 * Never writes storage.
 */
export function resolveLibraryTarget(
  storage: BuilderViewSpecStorage | null,
  target?: SurfaceTarget | null,
  defaultTarget?: SurfaceTarget | null,
): ResolvedLibraryTarget {
  const { source, chosen } = chooseTarget(target, defaultTarget);

  if (chosen.container === LIBRARY_CONTAINER) {
    if (storage === null) {
      refuse('LIBRARY_INVALID', 'the library target cannot be read without browser storage', source);
    }
    let entry;
    try {
      entry = findLibrarySurface(storage, chosen.surfaceId);
    } catch (error) {
      if (
        source === 'default' &&
        error instanceof SurfaceBuilderError &&
        (error.code === 'LIBRARY_NOT_FOUND' || error.code === 'LIBRARY_INVALID')
      ) {
        throw new SurfaceBuilderError(
          error.code,
          `${error.message} (from the default target)`,
        );
      }
      throw error;
    }
    return { target: librarySurfaceTarget(entry.id), source, libraryId: entry.id };
  }

  if (isDraftContainer(chosen.container)) {
    refuse(
      'NOT_LIBRARY_TARGET',
      `draft container "${chosen.container}" is a session draft, not a library entry; move, rename and remove need a saved surface`,
      source,
    );
  }

  refuse(
    'UNKNOWN_TARGET',
    `unknown container "${chosen.container}" (expected "${LIBRARY_CONTAINER}" or "${DRAFT_CONTAINER_PREFIX}<designIrId>")`,
    source,
  );
}

export interface PlacedAtTarget {
  target: SurfaceTarget;
  source: SurfaceTargetSource;
  /** The edited surface. The resolved surface and the draft are untouched. */
  model: SurfaceLayoutModel;
  libraryId?: string;
}

/**
 * The first editing operation on an explicit target: place a palette relic.
 * Resolution happens before any edit, so a bad target refuses before the
 * model is touched. A library target edits the restored surface in memory and
 * writes nothing; persisting it is a later operation.
 */
export function placeRelicAtTarget(
  storage: BuilderViewSpecStorage | null,
  draft: SurfaceLayoutModel,
  target: SurfaceTarget | null | undefined,
  defaultTarget: SurfaceTarget | null | undefined,
  relicId: string,
  regionId: string,
  palette: BuilderPaletteEntry[],
): PlacedAtTarget {
  const resolved = resolveSurfaceTarget(storage, draft, target, defaultTarget);
  const model = placeRelic(resolved.model, relicId, regionId, palette);
  return {
    target: resolved.target,
    source: resolved.source,
    model,
    libraryId: resolved.libraryId,
  };
}
