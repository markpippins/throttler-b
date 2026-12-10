/**
 * Surface target resolution (P5-Q, decision record 9458b601).
 *
 * Proven here:
 *  - an explicit target wins; a context default is used only when the explicit
 *    target is absent; neither refuses `NO_TARGET`;
 *  - a library target resolves to the saved entry and reports `source`;
 *  - a missing entry refuses `LIBRARY_NOT_FOUND`, a corrupt document
 *    `LIBRARY_INVALID`, and a library target without storage `LIBRARY_INVALID`;
 *  - a draft target resolves only for the draft the session holds; another
 *    draft, another surface id or an unknown container refuses
 *    `UNKNOWN_TARGET`;
 *  - a refusal from the default tier says so in its message;
 *  - place resolves first, then edits: the draft is never mutated, a library
 *    target edits the restored model in memory, and storage bytes and write
 *    count do not change;
 *  - a bad target refuses before any edit happens.
 */

import {
  buildBuilderPalette,
  placeRelic,
  seedBuilderSurface,
  type BuilderViewSpecStorage,
} from '../core/surfaceBuilderModel';
import {
  SURFACE_LIBRARY_STORAGE_KEY,
  saveSurfaceToLibrary,
} from '../core/surfaceLibrary';
import {
  draftSurfaceTarget,
  librarySurfaceTarget,
  placeRelicAtTarget,
  resolveSurfaceTarget,
} from '../core/surfaceTarget';
import { widgetAbsorptionService } from '../widgetAbsorption';
import { registerRelicStubs } from './relicStubs';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function throwsCode(fn: () => unknown, code: string, message: string): string {
  try {
    fn();
  } catch (error) {
    const coded = error as { name?: string; code?: string; message?: string };
    ok(coded?.name === 'SurfaceBuilderError', `${message}: expected SurfaceBuilderError, got ${String(error)}`);
    equal(coded.code, code, `${message}: error code`);
    return coded.message ?? '';
  }
  throw new Error(`${message}: expected a throw, but nothing was thrown`);
}

function countingStorage(): BuilderViewSpecStorage & { writes: number; raw: () => string | null } {
  const cells = new Map<string, string>();
  let writes = 0;
  return {
    getItem: (key) => cells.get(key) ?? null,
    setItem: (key, value) => {
      writes += 1;
      cells.set(key, value);
    },
    get writes() {
      return writes;
    },
    raw: () => cells.get(SURFACE_LIBRARY_STORAGE_KEY) ?? null,
  };
}

export async function runSurfaceTargetConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];
  registerRelicStubs();
  const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
  // A surface needs at least one role to compile, so both drafts start with one
  // placement. That also makes the "place adds one, input unchanged" control
  // meaningful.
  const draft = placeRelic(seedBuilderSurface('draft-alpha'), 'relic-wr-reducer-board', 'main', palette);
  const otherDraft = placeRelic(
    seedBuilderSurface('draft-beta'),
    'relic-hierarchy-navigator',
    'main',
    palette,
  );

  // ── Tier selection ───────────────────────────────────────────────────────
  {
    const storage = countingStorage();
    // Save a model that differs from the draft (one extra placement), so a
    // resolver that returned the draft instead of the restored entry fails.
    const savedAlpha = placeRelic(draft, 'relic-hierarchy-navigator', 'main', palette);
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', savedAlpha, '2026-12-10T01:00:00.000Z');
    const writesBefore = storage.writes;

    const explicit = resolveSurfaceTarget(storage, draft, librarySurfaceTarget(alpha.entry.id));
    equal(explicit.source, 'explicit', 'an explicit target reports its tier');
    equal(explicit.libraryId, alpha.entry.id, 'a library target resolves to its entry');
    equal(explicit.target.container, 'library', 'the resolved target keeps the library container');
    equal(
      explicit.model.surfaceId,
      alpha.entry.bundle.designIR.id,
      'the restored model carries the saved entry DesignIR id',
    );
    ok(
      explicit.model.surfaceId !== draft.surfaceId,
      'the saved surface has its own id, not the draft id',
    );
    equal(
      explicit.model.regions.find((region) => region.id === 'main')?.placements.length,
      2,
      'the restored model carries the saved placements, not the draft',
    );
    equal(
      draft.regions.find((region) => region.id === 'main')?.placements.length,
      1,
      'the draft is unchanged by saving and resolving',
    );
    equal(storage.writes, writesBefore, 'resolution writes nothing');

    const fromDefault = resolveSurfaceTarget(storage, draft, null, librarySurfaceTarget(alpha.entry.id));
    equal(fromDefault.source, 'default', 'a default is used when no explicit target is given');
    equal(fromDefault.libraryId, alpha.entry.id, 'the default resolves like an explicit target');

    const beta = saveSurfaceToLibrary(storage, 'Beta', otherDraft, '2026-12-10T02:00:00.000Z');
    const preferred = resolveSurfaceTarget(
      storage,
      draft,
      librarySurfaceTarget(beta.entry.id),
      librarySurfaceTarget(alpha.entry.id),
    );
    equal(preferred.libraryId, beta.entry.id, 'the explicit target wins over the default');
    equal(preferred.source, 'explicit', 'the winning tier is reported');

    const noTarget = throwsCode(
      () => resolveSurfaceTarget(storage, draft, null, null),
      'NO_TARGET',
      'no explicit target and no default',
    );
    ok(noTarget.includes('explicit surface target'), 'the NO_TARGET message names what is missing');
  }

  // ── Library refusals ─────────────────────────────────────────────────────
  {
    const storage = countingStorage();
    saveSurfaceToLibrary(storage, 'Alpha', draft, '2026-12-10T01:00:00.000Z');
    throwsCode(
      () => resolveSurfaceTarget(storage, draft, librarySurfaceTarget('missing-entry')),
      'LIBRARY_NOT_FOUND',
      'an unknown library entry',
    );
    throwsCode(
      () => resolveSurfaceTarget(null, draft, librarySurfaceTarget('alpha')),
      'LIBRARY_INVALID',
      'a library target without storage',
    );

    const corrupt = countingStorage();
    corrupt.setItem(SURFACE_LIBRARY_STORAGE_KEY, '{not json');
    throwsCode(
      () => resolveSurfaceTarget(corrupt, draft, librarySurfaceTarget('alpha')),
      'LIBRARY_INVALID',
      'a corrupt library document',
    );

    const defaultMissing = throwsCode(
      () => resolveSurfaceTarget(storage, draft, null, librarySurfaceTarget('missing-entry')),
      'LIBRARY_NOT_FOUND',
      'an unknown default entry',
    );
    ok(
      defaultMissing.includes('(from the default target)'),
      'a refusal from the default tier says so',
    );
  }

  // ── Draft addressing ─────────────────────────────────────────────────────
  {
    const storage = countingStorage();
    const resolved = resolveSurfaceTarget(storage, draft, draftSurfaceTarget('draft-alpha'));
    equal(resolved.source, 'explicit', 'a draft target is explicit');
    ok(resolved.model === draft, 'the draft target resolves to the draft model itself');
    equal(resolved.libraryId, undefined, 'a draft target has no library id');

    throwsCode(
      () => resolveSurfaceTarget(storage, draft, draftSurfaceTarget('draft-beta')),
      'UNKNOWN_TARGET',
      'another draft',
    );
    throwsCode(
      () => resolveSurfaceTarget(storage, draft, { container: 'draft:draft-alpha', surfaceId: 'nope' }),
      'UNKNOWN_TARGET',
      'another surface inside the same draft',
    );
    throwsCode(
      () => resolveSurfaceTarget(storage, draft, { container: 'tab:3', surfaceId: 'draft-alpha' }),
      'UNKNOWN_TARGET',
      'a container that is not a surface container',
    );
    throwsCode(
      () => resolveSurfaceTarget(storage, draft, { container: '', surfaceId: 'draft-alpha' }),
      'UNKNOWN_TARGET',
      'an empty container',
    );
    throwsCode(
      () => resolveSurfaceTarget(storage, draft, { container: 'draft:', surfaceId: 'draft-alpha' }),
      'UNKNOWN_TARGET',
      'a draft container without a design id',
    );
  }

  // ── Place resolves first, then edits ─────────────────────────────────────
  {
    const storage = countingStorage();
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', draft, '2026-12-10T01:00:00.000Z');
    const bytesBefore = storage.raw();
    const writesBefore = storage.writes;

    const placed = placeRelicAtTarget(
      storage,
      draft,
      draftSurfaceTarget('draft-alpha'),
      null,
      'relic-wr-reducer-board',
      'main',
      palette,
    );
    equal(placed.source, 'explicit', 'place reports the target tier');
    equal(
      placed.model.regions.find((region) => region.id === 'main')?.placements.length,
      2,
      'place edits the resolved draft',
    );
    equal(
      draft.regions.find((region) => region.id === 'main')?.placements.length,
      1,
      'place never mutates the draft input',
    );

    const placedOnSaved = placeRelicAtTarget(
      storage,
      draft,
      librarySurfaceTarget(alpha.entry.id),
      null,
      'relic-hierarchy-navigator',
      'main',
      palette,
    );
    equal(placedOnSaved.libraryId, alpha.entry.id, 'place reports the resolved library entry');
    equal(
      placedOnSaved.model.regions.find((region) => region.id === 'main')?.placements.length,
      2,
      'place edits the restored saved surface',
    );
    equal(storage.raw(), bytesBefore, 'placing on a saved surface writes nothing');
    equal(storage.writes, writesBefore, 'placing on a saved surface performs no write');

    const beforeBad = JSON.stringify(draft);
    throwsCode(
      () =>
        placeRelicAtTarget(
          storage,
          draft,
          draftSurfaceTarget('draft-beta'),
          null,
          'relic-wr-reducer-board',
          'main',
          palette,
        ),
      'UNKNOWN_TARGET',
      'place with a stale draft target',
    );
    equal(JSON.stringify(draft), beforeBad, 'a refused target leaves the draft untouched');
    equal(storage.writes, writesBefore, 'a refused target writes nothing');
  }

  // ── The resolved surface is the edit target, not the mounted one ─────────
  {
    const storage = countingStorage();
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', draft, '2026-12-10T01:00:00.000Z');
    const beta = saveSurfaceToLibrary(storage, 'Beta', otherDraft, '2026-12-10T02:00:00.000Z');
    const placed = placeRelicAtTarget(
      storage,
      draft,
      librarySurfaceTarget(beta.entry.id),
      librarySurfaceTarget(alpha.entry.id),
      'relic-wr-reducer-board',
      'main',
      palette,
    );
    equal(placed.libraryId, beta.entry.id, 'place edits the surface the puller named');
    equal(
      placed.model.surfaceId,
      beta.entry.bundle.designIR.id,
      'place edits the target surface model, under its own DesignIR id',
    );
    ok(
      placed.model.surfaceId !== otherDraft.surfaceId,
      'place does not edit the mounted draft',
    );
    equal(
      placed.model.regions.find((region) => region.id === 'main')?.placements.length,
      2,
      'the target surface receives the placement',
    );
  }

  logs.push('surface/target: 5 groups passed');
  return { allPassed: true, logs };
}
