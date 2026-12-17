/**
 * Surface-library polish (P5-M): duplicate-as-copy, export/import, ordering.
 *
 * The library already stores each surface as one verified P5-E bundle. This
 * suite proves the three polish behaviours without changing that contract:
 *
 *  - duplicate copies the stored layout and roles under its own entry id, its
 *    own DesignIR surface id and a unique name ("X copy", "X copy 2", …),
 *    leaves the source untouched, restores on the new id, and does not move
 *    the active pointer;
 *  - a one-time pass re-identifies entries written before duplicates minted
 *    their own id: the first keeps the id, later entries get a fresh one and
 *    recompile, and a clean or already-repaired library is not written;
 *  - export writes one self-contained JSON document, and import accepts only a
 *    well-formed one, validates the bundle, appends it under its own name and
 *    never renames or replaces an existing surface;
 *  - ordering is the stored entry order: move up/down swaps neighbours, a move
 *    at a boundary is a no-op, the order survives a second storage handle (the
 *    reload path), and a save still appends at the end.
 *
 * Each behaviour also carries a control that shows the pre-fix effect (an id
 * collision, a name collision, and an unpersisted move are all rejected or
 * unchanged), so a regression cannot pass silently.
 *
 * React-backed modules are imported inside the DOM block only.
 */

import { Window } from 'happy-dom';

import {
  buildBuilderPalette,
  placeRelic,
  seedBuilderSurface,
  SurfaceBuilderError,
  type BuilderViewSpecStorage,
} from '../core/surfaceBuilderModel';
import {
  SURFACE_LIBRARY_EXPORT_KIND,
  SURFACE_LIBRARY_STORAGE_KEY,
  duplicateLibrarySurface,
  exportLibrarySurface,
  findLibrarySurface,
  importLibrarySurface,
  listLibrarySurfaces,
  moveLibrarySurface,
  readSurfaceLibrary,
  reidentifyDuplicateLibrarySurfaces,
  replaceLibrarySurface,
  saveSurfaceToLibrary,
  switchLibrarySurface,
  writeSurfaceLibrary,
} from '../core/surfaceLibrary';
import type { SurfaceLayoutModel } from '../core/surfaceLayoutModel';
import { wireEdgeId, type WireEdge } from '../core/surfaceEventWiring';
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

function throwsCode(fn: () => unknown, code: string, message: string): void {
  try {
    fn();
  } catch (error) {
    ok(error instanceof SurfaceBuilderError, `${message}: expected SurfaceBuilderError, got ${String(error)}`);
    equal((error as SurfaceBuilderError).code, code, `${message}: error code`);
    return;
  }
  throw new Error(`${message}: expected a throw, but nothing was thrown`);
}

const DOM_GLOBALS = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLTextAreaElement',
  'Element',
  'Node',
  'Event',
  'MouseEvent',
  'MutationObserver',
  'SVGElement',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
] as const;

type GlobalBag = Record<string, unknown>;

async function withDom(run: (window: Window) => Promise<void>): Promise<void> {
  const window = new Window({ url: 'http://localhost/' });
  const scope = globalThis as unknown as GlobalBag;
  const previousDescriptors = new Map<string, PropertyDescriptor | undefined>();
  for (const key of DOM_GLOBALS) {
    previousDescriptors.set(key, Object.getOwnPropertyDescriptor(scope, key));
    Object.defineProperty(scope, key, {
      value: (window as unknown as GlobalBag)[key] ?? window,
      configurable: true,
      writable: true,
    });
  }
  try {
    await run(window);
  } finally {
    for (let tick = 0; tick < 3; tick += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    for (const key of DOM_GLOBALS) {
      const descriptor = previousDescriptors.get(key);
      if (descriptor) Object.defineProperty(scope, key, descriptor);
      else delete scope[key];
    }
    window.close();
  }
}

/** A storage with the same read-back semantics as `localStorage`. */
function memoryStorage(): BuilderViewSpecStorage & {
  raw: () => string | null;
  writes: () => number;
} {
  const cells = new Map<string, string>();
  let writes = 0;
  return {
    getItem: (key) => cells.get(key) ?? null,
    setItem: (key, value) => {
      writes += 1;
      cells.set(key, value);
    },
    raw: () => cells.get(SURFACE_LIBRARY_STORAGE_KEY) ?? null,
    writes: () => writes,
  };
}

/** A second handle over the same bytes: what a reload reads. */
function reloadHandle(source: BuilderViewSpecStorage): BuilderViewSpecStorage {
  return {
    getItem: (key) => source.getItem(key),
    setItem: (key, value) => source.setItem(key, value),
  };
}

export async function runSurfaceLibraryPolishConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];
  registerRelicStubs();
  const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());

  const boardModel = (): SurfaceLayoutModel =>
    placeRelic(seedBuilderSurface(), 'relic-wr-reducer-board', 'main', palette);
  const navigatorModel = (): SurfaceLayoutModel =>
    placeRelic(seedBuilderSurface(), 'relic-hierarchy-navigator', 'main', palette);

  // ── Duplicate-as-copy ─────────────────────────────────────────────────────
  {
    const storage = memoryStorage();
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', boardModel(), '2026-12-09T01:00:00.000Z');
    const beta = saveSurfaceToLibrary(storage, 'Beta', navigatorModel(), '2026-12-09T02:00:00.000Z');
    equal(readSurfaceLibrary(storage).activeId, beta.entry.id, 'the newest save is active');

    const copy = duplicateLibrarySurface(storage, alpha.entry.id, undefined, '2026-12-09T03:00:00.000Z');
    equal(copy.entry.name, 'Alpha copy', 'a copy gets the "X copy" name');
    equal(copy.entry.id, 'alpha-copy', 'a copy gets its own slug id');
    equal(
      copy.entry.bundle.designIR.id,
      'alpha-copy',
      'a copy gets its own DesignIR surface id',
    );
    ok(
      copy.entry.bundle.designIR.id !== alpha.entry.bundle.designIR.id,
      'the copy does not share the source DesignIR id',
    );
    equal(
      copy.entry.bundle.designIR.layoutTree.surfaceId,
      copy.entry.bundle.designIR.id,
      'the copy layout tree carries the new surface id',
    );
    equal(
      JSON.stringify(copy.entry.bundle.designIR.layoutTree.regions),
      JSON.stringify(alpha.entry.bundle.designIR.layoutTree.regions),
      'the copy keeps the source layout',
    );
    equal(
      JSON.stringify(copy.entry.bundle.designIR.roles),
      JSON.stringify(alpha.entry.bundle.designIR.roles),
      'the copy keeps the source roles',
    );
    equal(
      JSON.stringify(findLibrarySurface(storage, alpha.entry.id).bundle),
      JSON.stringify(alpha.entry.bundle),
      'the source is untouched',
    );
    equal(
      readSurfaceLibrary(storage).activeId,
      beta.entry.id,
      'duplicating does not move the active pointer',
    );
    const restoredCopy = switchLibrarySurface(storage, copy.entry.id, boardModel());
    equal(
      restoredCopy.model.surfaceId,
      copy.entry.bundle.designIR.id,
      'the copy restores on its new surface id',
    );
    equal(
      restoredCopy.model.regions.find((region) => region.id === 'main')?.placements.length,
      1,
      'the copy restores its placements',
    );
    equal(
      listLibrarySurfaces(storage).map((entry) => entry.name).join(','),
      'Alpha,Beta,Alpha copy',
      'the copy is appended in the library order',
    );

    const second = duplicateLibrarySurface(storage, alpha.entry.id);
    equal(second.entry.name, 'Alpha copy 2', 'a second copy gets the next free copy name');
    equal(
      second.entry.bundle.designIR.id,
      second.entry.id,
      'each copy mints a fresh DesignIR id',
    );
    const named = duplicateLibrarySurface(storage, beta.entry.id, '  Beta Branch  ');
    equal(named.entry.name, 'Beta Branch', 'an explicit copy name is trimmed and used');

    // The minted id is suffixed when another entry already uses it as a
    // DesignIR id, so identity stays unique even when the entry id is free.
    // A legacy entry is patched to hold the id, because every new save now
    // mints its own identity from its entry id.
    const collider = saveSurfaceToLibrary(storage, 'Collider', boardModel(), '2026-12-09T04:00:00.000Z');
    const collided = readSurfaceLibrary(storage);
    writeSurfaceLibrary(storage, {
      ...collided,
      entries: collided.entries.map((entry) =>
        entry.id === collider.entry.id
          ? {
              ...entry,
              bundle: {
                ...entry.bundle,
                designIR: {
                  ...entry.bundle.designIR,
                  id: 'alpha-copy-3',
                  layoutTree: { ...entry.bundle.designIR.layoutTree, surfaceId: 'alpha-copy-3' },
                },
              },
            }
          : entry,
      ),
    });
    const suffixed = duplicateLibrarySurface(storage, alpha.entry.id);
    equal(suffixed.entry.name, 'Alpha copy 3', 'the next copy name is free');
    equal(suffixed.entry.id, 'alpha-copy-3', 'the entry id is free');
    equal(
      suffixed.entry.bundle.designIR.id,
      'alpha-copy-3-2',
      'a colliding DesignIR id is suffixed',
    );

    throwsCode(
      () => duplicateLibrarySurface(storage, beta.entry.id, 'alpha'),
      'LIBRARY_DUPLICATE_NAME',
      'a copy may not take an existing name',
    );
    throwsCode(
      () => duplicateLibrarySurface(storage, 'no-such-id'),
      'LIBRARY_NOT_FOUND',
      'duplicating an unknown surface is refused',
    );

    // Control: two entries sharing one id is exactly what a copy without its
    // own id would produce, and the reader refuses that document.
    {
      const broken = JSON.parse(storage.raw() as string) as {
        entries: Array<{ id: string }>;
      };
      broken.entries[1]!.id = broken.entries[0]!.id;
      const copyStorage = memoryStorage();
      copyStorage.setItem(SURFACE_LIBRARY_STORAGE_KEY, JSON.stringify(broken));
      throwsCode(
        () => readSurfaceLibrary(copyStorage),
        'LIBRARY_INVALID',
        'control: a copy that reuses the source id corrupts the library',
      );
    }
    logs.push('duplicate: own id and DesignIR identity, unique copy names, restores, active untouched; id and DesignIR collision controls');
  }

  // ── One-time identity migration ───────────────────────────────────────────
  {
    const storage = memoryStorage();
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', boardModel(), '2026-12-09T01:00:00.000Z');
    const beta = saveSurfaceToLibrary(storage, 'Beta', boardModel(), '2026-12-09T02:00:00.000Z');
    const gamma = saveSurfaceToLibrary(storage, 'Gamma', boardModel(), '2026-12-09T03:00:00.000Z');
    // Seed a library written before every save minted its own DesignIR id:
    // the later entries carry the first entry's bundle.
    const seeded = readSurfaceLibrary(storage);
    const shared = seeded.entries.map((entry) =>
      entry.id === alpha.entry.id
        ? entry
        : { ...entry, bundle: { ...alpha.entry.bundle, savedAt: entry.savedAt } },
    );
    writeSurfaceLibrary(storage, { ...seeded, entries: shared });
    equal(
      listLibrarySurfaces(storage)[1]?.bundle.designIR.id,
      alpha.entry.bundle.designIR.id,
      'legacy saves share one DesignIR id',
    );
    equal(
      listLibrarySurfaces(storage)[2]?.bundle.designIR.id,
      alpha.entry.bundle.designIR.id,
      'a third legacy save shares it too',
    );

    const writesBefore = storage.writes();
    const migrated = reidentifyDuplicateLibrarySurfaces(storage);
    equal(migrated.changed.length, 2, 'all but the first entry are re-identified');
    equal(migrated.changed[0]?.id, beta.entry.id, 'the first duplicate is repaired first');
    equal(migrated.changed[1]?.id, gamma.entry.id, 'the next duplicate follows');
    equal(storage.writes(), writesBefore + 1, 'the migration writes once');

    const entries = listLibrarySurfaces(storage);
    equal(entries.length, 3, 'every entry survives');
    equal(
      entries[0]?.bundle.designIR.id,
      alpha.entry.bundle.designIR.id,
      'the first entry keeps its id',
    );
    equal(entries[1]?.bundle.designIR.id, 'beta', 'the copy gets its entry id as the new DesignIR id');
    equal(entries[2]?.bundle.designIR.id, 'gamma', 'the third entry gets its own id');
    equal(
      new Set(entries.map((entry) => entry.bundle.designIR.id)).size,
      entries.length,
      'every entry has a unique DesignIR id',
    );
    equal(
      entries.map((entry) => entry.name).join(','),
      'Alpha,Beta,Gamma',
      'names and order are unchanged',
    );
    equal(entries[1]?.savedAt, '2026-12-09T02:00:00.000Z', 'the entry savedAt is preserved');
    equal(
      entries[1]?.bundle.savedAt,
      '2026-12-09T02:00:00.000Z',
      'the rebuilt bundle keeps savedAt',
    );
    equal(
      JSON.stringify(entries[1]?.bundle.designIR.layoutTree.regions),
      JSON.stringify(alpha.entry.bundle.designIR.layoutTree.regions),
      'the layout is preserved',
    );
    equal(
      JSON.stringify(entries[1]?.bundle.designIR.roles),
      JSON.stringify(alpha.entry.bundle.designIR.roles),
      'the roles are preserved',
    );
    const restored = switchLibrarySurface(storage, beta.entry.id, boardModel());
    equal(restored.model.surfaceId, 'beta', 'the repaired copy restores on its new id');

    const writesAfter = storage.writes();
    const again = reidentifyDuplicateLibrarySurfaces(storage);
    equal(again.changed.length, 0, 'a second pass has nothing to repair');
    equal(storage.writes(), writesAfter, 'a second pass writes nothing');

    const clean = memoryStorage();
    saveSurfaceToLibrary(clean, 'Solo', navigatorModel(), '2026-12-09T04:00:00.000Z');
    const cleanWrites = clean.writes();
    equal(
      reidentifyDuplicateLibrarySurfaces(clean).changed.length,
      0,
      'a clean library needs no repair',
    );
    equal(clean.writes(), cleanWrites, 'a clean library is not written');

    // Fail-closed: a duplicate that cannot be recompiled aborts the whole pass.
    const broken = memoryStorage();
    const brokenAlpha = saveSurfaceToLibrary(broken, 'Alpha', boardModel(), '2026-12-09T05:00:00.000Z');
    saveSurfaceToLibrary(broken, 'Beta', boardModel(), '2026-12-09T05:05:00.000Z');
    const brokenSeed = readSurfaceLibrary(broken);
    writeSurfaceLibrary(broken, {
      ...brokenSeed,
      entries: brokenSeed.entries.map((entry) =>
        entry.id === brokenAlpha.entry.id
          ? entry
          : { ...entry, bundle: { ...brokenAlpha.entry.bundle, savedAt: entry.savedAt } },
      ),
    });
    const document = JSON.parse(broken.raw() as string) as {
      entries: Array<{ bundle: { designIR: { layoutTree: { version: number } } } }>;
    };
    document.entries[1]!.bundle.designIR.layoutTree.version = 2;
    broken.setItem(SURFACE_LIBRARY_STORAGE_KEY, JSON.stringify(document));
    const bytesBeforeFailure = broken.raw();
    throwsCode(
      () => reidentifyDuplicateLibrarySurfaces(broken),
      'LIBRARY_INVALID',
      'a duplicate that cannot be recompiled',
    );
    equal(broken.raw(), bytesBeforeFailure, 'a failed migration writes nothing');

    // Losslessness: a field the compile would drop aborts instead of vanishing.
    const lossy = memoryStorage();
    const lossyAlpha = saveSurfaceToLibrary(lossy, 'Alpha', boardModel(), '2026-12-09T05:10:00.000Z');
    saveSurfaceToLibrary(lossy, 'Beta', boardModel(), '2026-12-09T05:15:00.000Z');
    const lossySeed = readSurfaceLibrary(lossy);
    writeSurfaceLibrary(lossy, {
      ...lossySeed,
      entries: lossySeed.entries.map((entry) =>
        entry.id === lossyAlpha.entry.id
          ? entry
          : { ...entry, bundle: { ...lossyAlpha.entry.bundle, savedAt: entry.savedAt } },
      ),
    });
    const lossyDocument = JSON.parse(lossy.raw() as string) as {
      entries: Array<{ bundle: { designIR: Record<string, unknown> } }>;
    };
    lossyDocument.entries[1]!.bundle.designIR.description = 'carry this field';
    lossy.setItem(SURFACE_LIBRARY_STORAGE_KEY, JSON.stringify(lossyDocument));
    const bytesBeforeLoss = lossy.raw();
    throwsCode(
      () => reidentifyDuplicateLibrarySurfaces(lossy),
      'LIBRARY_INVALID',
      'a duplicate with a field the compile would drop',
    );
    equal(lossy.raw(), bytesBeforeLoss, 'a lossy migration writes nothing');

    logs.push(
      'migration: first entry keeps its id, later duplicates are re-identified once, lossless, idempotent and fail-closed',
    );
  }

  // ── Export / import ───────────────────────────────────────────────────────
  {
    const storage = memoryStorage();
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', boardModel(), '2026-12-09T01:00:00.000Z');

    const exported = exportLibrarySurface(storage, alpha.entry.id);
    const document = JSON.parse(exported) as Record<string, unknown>;
    equal(document.kind, SURFACE_LIBRARY_EXPORT_KIND, 'the export names its kind');
    equal(document.version, 1, 'the export names its version');
    equal(document.name, 'Alpha', 'the export carries the surface name');
    ok(typeof document.bundle === 'object', 'the export carries the P5-E bundle');

    // A different browser: empty storage, then import the text.
    const other = memoryStorage();
    const imported = importLibrarySurface(other, exported, undefined, '2026-12-09T04:00:00.000Z');
    equal(imported.entry.name, 'Alpha', 'the import keeps the exported name');
    equal(imported.entry.id, 'alpha', 'the import gets a fresh slug id');
    equal(
      imported.entry.bundle.designIR.id,
      imported.entry.id,
      'the import mints its DesignIR id from the entry id',
    );
    equal(
      imported.entry.bundle.savedAt,
      '2026-12-09T04:00:00.000Z',
      'the imported bundle carries the import time',
    );
    equal(
      JSON.stringify(imported.entry.bundle.designIR),
      JSON.stringify(alpha.entry.bundle.designIR),
      'an import that keeps the same entry id also keeps the same DesignIR',
    );
    equal(
      JSON.stringify(imported.entry.bundle.viewSpec),
      JSON.stringify(alpha.entry.bundle.viewSpec),
      'an import that keeps the same entry id also keeps the same ViewSpec',
    );
    equal(
      JSON.stringify(imported.entry.bundle.widgetTypes),
      JSON.stringify(alpha.entry.bundle.widgetTypes),
      'the import keeps the compiled widget types',
    );
    equal(readSurfaceLibrary(other).activeId, null, 'an import does not become active');
    equal(
      JSON.stringify(switchLibrarySurface(other, imported.entry.id, seedBuilderSurface()).entry.bundle.viewSpec),
      JSON.stringify(alpha.entry.bundle.viewSpec),
      'the imported surface restores the same compiled ViewSpec',
    );

    const renamedImport = importLibrarySurface(storage, exported, 'Alpha Imported');
    equal(renamedImport.entry.name, 'Alpha Imported', 'import honours an explicit name');
    equal(renamedImport.entry.id, 'alpha-imported', 'the import gets a fresh slug id');
    equal(
      renamedImport.entry.bundle.designIR.id,
      'alpha-imported',
      'the renamed import mints its own DesignIR id',
    );
    equal(
      renamedImport.entry.bundle.designIR.layoutTree.surfaceId,
      'alpha-imported',
      'the re-identified import layout carries the new id',
    );
    ok(
      renamedImport.entry.bundle.designIR.id !== alpha.entry.bundle.designIR.id,
      'the import does not share its source DesignIR id',
    );
    equal(
      JSON.stringify(renamedImport.entry.bundle.designIR.roles),
      JSON.stringify(alpha.entry.bundle.designIR.roles),
      'the re-identified import keeps the roles',
    );
    equal(
      JSON.stringify(renamedImport.entry.bundle.designIR.layoutTree.regions),
      JSON.stringify(alpha.entry.bundle.designIR.layoutTree.regions),
      'the re-identified import keeps the layout',
    );
    equal(
      listLibrarySurfaces(storage).map((entry) => entry.name).join(','),
      'Alpha,Alpha Imported',
      'the import is appended to the existing library',
    );

    throwsCode(
      () => importLibrarySurface(storage, exported),
      'LIBRARY_DUPLICATE_NAME',
      'importing under an existing name is refused, never renamed',
    );
    throwsCode(
      () => importLibrarySurface(memoryStorage(), 'not json'),
      'LIBRARY_INVALID',
      'non-JSON import text is refused',
    );
    throwsCode(
      () =>
        importLibrarySurface(
          memoryStorage(),
          JSON.stringify({ ...document, kind: 'some-other/kind' }),
        ),
      'LIBRARY_INVALID',
      'an unknown export kind is refused',
    );
    throwsCode(
      () =>
        importLibrarySurface(
          memoryStorage(),
          JSON.stringify({ ...document, bundle: { kind: 'wrong' } }),
        ),
      'LIBRARY_INVALID',
      'an invalid bundle is refused',
    );

    // Losslessness: a field the compile would drop refuses the import instead
    // of silently vanishing when the entry is re-identified.
    const lossy = JSON.parse(exported) as { bundle: { designIR: Record<string, unknown> } };
    lossy.bundle.designIR.description = 'carry this field';
    const lossyStorage = memoryStorage();
    throwsCode(
      () => importLibrarySurface(lossyStorage, JSON.stringify(lossy)),
      'LIBRARY_INVALID',
      'an imported bundle that is not a clean compile',
    );
    equal(lossyStorage.raw(), null, 'a lossy import writes nothing');

    // Control: importing without the name check creates two entries with one
    // name, which the reader refuses.
    {
      const broken = JSON.parse(storage.raw() as string) as {
        entries: Array<{ name: string }>;
      };
      broken.entries[1]!.name = broken.entries[0]!.name;
      const copyStorage = memoryStorage();
      copyStorage.setItem(SURFACE_LIBRARY_STORAGE_KEY, JSON.stringify(broken));
      throwsCode(
        () => readSurfaceLibrary(copyStorage),
        'LIBRARY_INVALID',
        'control: an import that reused a name fails the uniqueness check',
      );
    }
    logs.push(
      'export/import: portable document, re-identified bundle, fresh id, lossless refusal, name-collision control',
    );
  }

  // ── Persisted event wiring through library operations ─────────────────────
  {
    const wiredModel = (): SurfaceLayoutModel =>
      placeRelic(boardModel(), 'relic-gestalt-pressure-tables', 'sidebar', palette);
    const roleA = 'role-relic-wr-reducer-board';
    const roleB = 'role-relic-gestalt-pressure-tables';
    const edgeAB: WireEdge = {
      fromRoleId: roleA,
      fromPort: 'selection',
      toRoleId: roleB,
      toPort: 'filter',
    };
    const edgeBA: WireEdge = {
      fromRoleId: roleB,
      fromPort: 'selection',
      toRoleId: roleA,
      toPort: 'filter',
    };
    const storage = memoryStorage();
    const saved = saveSurfaceToLibrary(
      storage,
      'Wired',
      wiredModel(),
      '2026-12-17T01:00:00.000Z',
      [edgeAB, edgeBA],
    );
    equal(saved.entry.bundle.version, 1, 'library wiring save keeps bundle version 1');
    equal(
      JSON.stringify(saved.entry.bundle.edges),
      JSON.stringify([edgeAB, edgeBA]),
      'library save stores supplied edges in order',
    );
    const switched = switchLibrarySurface(storage, saved.entry.id, seedBuilderSurface());
    equal(
      switched.wiring.edges().map(wireEdgeId).join(','),
      [wireEdgeId(edgeAB), wireEdgeId(edgeBA)].join(','),
      'library switch hydrates stored edges in persisted order',
    );
    equal(switched.hydration.droppedEdges, 0, 'valid library switch drops no edges');

    const replaced = replaceLibrarySurface(
      storage,
      saved.entry.id,
      wiredModel(),
      '2026-12-17T01:05:00.000Z',
      [edgeBA],
    );
    equal(
      JSON.stringify(replaced.entry.bundle.edges),
      JSON.stringify([edgeBA]),
      'library replace stores the current active edges',
    );
    const copy = duplicateLibrarySurface(
      storage,
      saved.entry.id,
      'Wired Copy',
      '2026-12-17T01:10:00.000Z',
    );
    equal(
      JSON.stringify(copy.entry.bundle.edges),
      JSON.stringify([edgeBA]),
      'duplicate copies the source edges',
    );
    const copyLoaded = switchLibrarySurface(storage, copy.entry.id, seedBuilderSurface());
    equal(
      copyLoaded.wiring.edges().map(wireEdgeId).join(','),
      wireEdgeId(edgeBA),
      'the duplicated surface hydrates its copied edge',
    );

    const exported = exportLibrarySurface(storage, saved.entry.id);
    const exportedDocument = JSON.parse(exported) as { bundle: { edges?: WireEdge[] } };
    equal(
      JSON.stringify(exportedDocument.bundle.edges),
      JSON.stringify([edgeBA]),
      'export carries the stored edges',
    );
    const importedStorage = memoryStorage();
    const imported = importLibrarySurface(
      importedStorage,
      exported,
      'Imported Wired',
      '2026-12-17T01:15:00.000Z',
    );
    equal(
      JSON.stringify(imported.entry.bundle.edges),
      JSON.stringify([edgeBA]),
      'import preserves structurally valid edges',
    );
    const importedLoaded = switchLibrarySurface(
      importedStorage,
      imported.entry.id,
      seedBuilderSurface(),
    );
    equal(
      importedLoaded.wiring.edges().map(wireEdgeId).join(','),
      wireEdgeId(edgeBA),
      'an imported surface hydrates its edge',
    );

    // Structural failures refuse with LIBRARY_INVALID; model-level failures drop
    // only at hydration, keeping the structurally valid bundle stored.
    const malformedDocument = JSON.parse(exported) as { bundle: { edges?: unknown } };
    malformedDocument.bundle.edges = [{ fromRoleId: 'incomplete' }];
    const malformedStorage = memoryStorage();
    throwsCode(
      () =>
        importLibrarySurface(
          malformedStorage,
          JSON.stringify(malformedDocument),
          'Malformed Wired',
        ),
      'LIBRARY_INVALID',
      'import refuses structurally malformed edges',
    );
    equal(malformedStorage.raw(), null, 'a structurally malformed import writes nothing');

    const unknownEdge: WireEdge = {
      fromRoleId: 'role-absent',
      fromPort: 'selection',
      toRoleId: roleB,
      toPort: 'filter',
    };
    const droppingDocument = JSON.parse(exported) as { bundle: { edges?: WireEdge[] } };
    droppingDocument.bundle.edges = [edgeBA, unknownEdge];
    const droppingStorage = memoryStorage();
    const importedDropping = importLibrarySurface(
      droppingStorage,
      JSON.stringify(droppingDocument),
      'Dropped Wired',
      '2026-12-17T01:20:00.000Z',
    );
    equal(
      JSON.stringify(importedDropping.entry.bundle.edges),
      JSON.stringify([edgeBA, unknownEdge]),
      'import stores structurally valid edges without model refusal',
    );
    const droppingLoaded = switchLibrarySurface(
      droppingStorage,
      importedDropping.entry.id,
      seedBuilderSurface(),
    );
    equal(
      droppingLoaded.wiring.edges().map(wireEdgeId).join(','),
      wireEdgeId(edgeBA),
      'invalid-vs-model edges drop at hydration',
    );
    equal(droppingLoaded.hydration.droppedEdges, 1, 'hydration reports the dropped edge');
    equal(
      droppingLoaded.hydration.droppedEdgeIds.join(','),
      wireEdgeId(unknownEdge),
      'hydration reports the dropped invalid edge id',
    );

    const oldDocument = JSON.parse(exported) as { bundle: Record<string, unknown> };
    delete oldDocument.bundle.edges;
    const oldImported = importLibrarySurface(
      memoryStorage(),
      JSON.stringify(oldDocument),
      'Old Wired',
    );
    equal(
      JSON.stringify(oldImported.entry.bundle.edges),
      JSON.stringify([]),
      'an old export without edges imports with empty edges',
    );

    // Re-identification is lossless with edges and preserves them.
    const repairStorage = memoryStorage();
    const alpha = saveSurfaceToLibrary(
      repairStorage,
      'Alpha',
      wiredModel(),
      '2026-12-17T02:00:00.000Z',
      [edgeBA],
    );
    const repairLibrary = readSurfaceLibrary(repairStorage);
    writeSurfaceLibrary(repairStorage, {
      ...repairLibrary,
      entries: [
        ...repairLibrary.entries,
        {
          id: 'alpha-copy',
          name: 'Alpha Copy',
          savedAt: '2026-12-17T02:05:00.000Z',
          bundle: alpha.entry.bundle,
        },
      ],
    });
    const repaired = reidentifyDuplicateLibrarySurfaces(repairStorage);
    equal(repaired.changed.length, 1, 're-identification repairs the duplicate');
    const repairedCopy = findLibrarySurface(repairStorage, 'alpha-copy');
    equal(repairedCopy.bundle.designIR.id, 'alpha-copy', 're-identification mints the new design id');
    equal(
      JSON.stringify(repairedCopy.bundle.edges),
      JSON.stringify([edgeBA]),
      're-identification preserves stored edges',
    );

    const cleanStorage = memoryStorage();
    saveSurfaceToLibrary(
      cleanStorage,
      'Wired Clean',
      wiredModel(),
      '2026-12-17T02:10:00.000Z',
      [edgeBA],
    );
    const cleanWrites = cleanStorage.writes();
    equal(
      reidentifyDuplicateLibrarySurfaces(cleanStorage).changed.length,
      0,
      'a clean wired library needs no repair',
    );
    equal(cleanStorage.writes(), cleanWrites, 'a clean wired library is not written');

    // Library save paths validate structurally malformed edges like ViewSpec saves.
    {
      const malformedEdge = { fromRoleId: 'incomplete' } as unknown as WireEdge;
      const badSaveStorage = memoryStorage();
      throwsCode(
        () =>
          saveSurfaceToLibrary(
            badSaveStorage,
            'Malformed Save',
            wiredModel(),
            '2026-12-17T02:20:00.000Z',
            [malformedEdge],
          ),
        'INVALID_VIEWSPEC',
        'library save refuses structurally malformed caller edges',
      );
      equal(badSaveStorage.raw(), null, 'a structurally malformed library save writes nothing');
      equal(badSaveStorage.writes(), 0, 'a structurally malformed library save does not write');
      throwsCode(
        () =>
          saveSurfaceToLibrary(
            badSaveStorage,
            'Null Edges',
            wiredModel(),
            '2026-12-17T02:20:00.000Z',
            null as unknown as readonly WireEdge[],
          ),
        'INVALID_VIEWSPEC',
        'library save refuses non-array caller edges',
      );
      equal(badSaveStorage.raw(), null, 'a non-array library save writes nothing');

      const emptyStorage = memoryStorage();
      const noEdges = saveSurfaceToLibrary(
        emptyStorage,
        'No Edges',
        wiredModel(),
        '2026-12-17T02:21:00.000Z',
      );
      equal(
        JSON.stringify(noEdges.entry.bundle.edges),
        '[]',
        'library save without edges stores empty edges',
      );

      const beforeReplaceRaw = storage.raw();
      const beforeReplaceWrites = storage.writes();
      throwsCode(
        () =>
          replaceLibrarySurface(
            storage,
            saved.entry.id,
            wiredModel(),
            '2026-12-17T02:22:00.000Z',
            [malformedEdge],
          ),
        'INVALID_VIEWSPEC',
        'library replace refuses structurally malformed caller edges',
      );
      equal(
        storage.raw(),
        beforeReplaceRaw,
        'a malformed library replace leaves the stored library unchanged',
      );
      equal(storage.writes(), beforeReplaceWrites, 'a malformed library replace does not write');

      const corruptLibrary = JSON.parse(storage.raw() as string) as {
        entries: Array<{ bundle: { edges?: unknown } }>;
      };
      corruptLibrary.entries[0]!.bundle.edges = [malformedEdge];
      const duplicateCorruptStorage = memoryStorage();
      duplicateCorruptStorage.setItem(
        SURFACE_LIBRARY_STORAGE_KEY,
        JSON.stringify(corruptLibrary),
      );
      const beforeDuplicateRaw = duplicateCorruptStorage.raw();
      const beforeDuplicateWrites = duplicateCorruptStorage.writes();
      throwsCode(
        () =>
          duplicateLibrarySurface(
            duplicateCorruptStorage,
            saved.entry.id,
            'Corrupt Copy',
            '2026-12-17T02:23:00.000Z',
          ),
        'INVALID_VIEWSPEC',
        'duplicate refuses structurally malformed stored edges',
      );
      equal(
        duplicateCorruptStorage.raw(),
        beforeDuplicateRaw,
        'a malformed stored duplicate writes nothing',
      );
      equal(
        duplicateCorruptStorage.writes(),
        beforeDuplicateWrites,
        'a malformed stored duplicate does not write',
      );

      const corruptRepairStorage = memoryStorage();
      const corruptBase = saveSurfaceToLibrary(
        corruptRepairStorage,
        'Alpha Repair',
        wiredModel(),
        '2026-12-17T02:24:00.000Z',
        [edgeBA],
      );
      const corruptRepairLibrary = readSurfaceLibrary(corruptRepairStorage);
      const corruptBundle = JSON.parse(JSON.stringify(corruptBase.entry.bundle)) as {
        edges?: unknown;
      };
      corruptBundle.edges = [malformedEdge];
      writeSurfaceLibrary(corruptRepairStorage, {
        ...corruptRepairLibrary,
        entries: [
          ...corruptRepairLibrary.entries,
          {
            id: 'alpha-repair-copy',
            name: 'Alpha Repair Copy',
            savedAt: '2026-12-17T02:25:00.000Z',
            bundle: corruptBundle as typeof corruptBase.entry.bundle,
          },
        ],
      });
      const beforeRepairRaw = corruptRepairStorage.raw();
      const beforeRepairWrites = corruptRepairStorage.writes();
      throwsCode(
        () => reidentifyDuplicateLibrarySurfaces(corruptRepairStorage),
        'INVALID_VIEWSPEC',
        're-identification refuses structurally malformed stored edges',
      );
      equal(
        corruptRepairStorage.raw(),
        beforeRepairRaw,
        'a malformed stored re-identification writes nothing',
      );
      equal(
        corruptRepairStorage.writes(),
        beforeRepairWrites,
        'a malformed stored re-identification does not write',
      );
    }

    logs.push(
      'library wiring: save/replace/duplicate/export/import/reidentify pass edges; structural refusal vs hydration drop; old bundles remain valid; malformed library edge saves refuse with INVALID_VIEWSPEC',
    );
  }

  // ── Ordering ──────────────────────────────────────────────────────────────
  {
    const storage = memoryStorage();
    saveSurfaceToLibrary(storage, 'Alpha', boardModel(), '2026-12-09T01:00:00.000Z');
    saveSurfaceToLibrary(storage, 'Beta', navigatorModel(), '2026-12-09T02:00:00.000Z');
    saveSurfaceToLibrary(storage, 'Gamma', boardModel(), '2026-12-09T03:00:00.000Z');
    const order = (): string => listLibrarySurfaces(storage).map((entry) => entry.name).join(',');
    equal(order(), 'Alpha,Beta,Gamma', 'saves append in the library order');

    moveLibrarySurface(storage, 'gamma', 'up');
    equal(order(), 'Alpha,Gamma,Beta', 'moving up swaps with the neighbour above');
    moveLibrarySurface(storage, 'gamma', 'up');
    equal(order(), 'Gamma,Alpha,Beta', 'a second move reaches the top');

    // Boundary move is a no-op, and the document still round-trips.
    const before = storage.raw();
    moveLibrarySurface(storage, 'gamma', 'up');
    equal(order(), 'Gamma,Alpha,Beta', 'a move above the first entry is a no-op');
    equal(storage.raw(), before, 'a no-op move writes the same document back');

    moveLibrarySurface(storage, 'gamma', 'down');
    equal(order(), 'Alpha,Gamma,Beta', 'moving down swaps with the neighbour below');

    equal(
      listLibrarySurfaces(reloadHandle(storage)).map((entry) => entry.name).join(','),
      'Alpha,Gamma,Beta',
      'the order survives a reload handle',
    );

    saveSurfaceToLibrary(storage, 'Delta', navigatorModel(), '2026-12-09T05:00:00.000Z');
    equal(order(), 'Alpha,Gamma,Beta,Delta', 'a later save still appends at the end');

    throwsCode(
      () => moveLibrarySurface(storage, 'no-such-id', 'up'),
      'LIBRARY_NOT_FOUND',
      'moving an unknown surface is refused',
    );

    // Control: a move that does not write leaves the stored order unchanged,
    // which is what a broken persistence path would do.
    {
      const unchanged = readSurfaceLibrary(storage);
      equal(
        unchanged.entries.map((entry) => entry.name).join(','),
        order(),
        'control: without the write, the stored order never moves',
      );
      const target = unchanged.entries[0]!;
      const swapped = [unchanged.entries[1]!, target, ...unchanged.entries.slice(2)];
      const forgotWrite = readSurfaceLibrary(storage).entries;
      equal(
        forgotWrite.map((entry) => entry.id).join(','),
        unchanged.entries.map((entry) => entry.id).join(','),
        'control: reordering a local copy alone does not persist',
      );
      ok(
        swapped.map((entry) => entry.name).join(',') !== order(),
        'control: the intended swap differs from the stored order',
      );
    }
    logs.push('ordering: up/down swaps, boundary no-op, reload-stable, save appends; unpersisted-move control');
  }

  // ── DOM: the panel exposes the three behaviours ───────────────────────────
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    const { createElement } = await import('react');
    const { SurfaceBuilder } = await import('../components/SurfaceBuilder');

    const click = (selector: string) => {
      const node = document.querySelector(selector) as HTMLElement | null;
      ok(node !== null, `expected ${selector} to exist`);
      node!.click();
    };
    const status = () => document.querySelector('[data-library-status]')?.textContent ?? '';
    const listOrder = () =>
      Array.from(document.querySelectorAll('[data-library-entry]'))
        .map((node) => node.getAttribute('data-library-entry'))
        .join(',');
    const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 30));

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);
    flushSync(() => root.render(createElement(SurfaceBuilder, {})));
    await settle();

    flushSync(() => click('[data-builder-region="main"]'));
    flushSync(() => click('[data-palette-entry="relic-wr-reducer-board"]'));
    flushSync(() => {
      const input = document.querySelector('[data-library-name]') as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value',
      )!.set!;
      setter.call(input, 'Alpha Board');
      input.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    });
    flushSync(() => click('[data-library-save]'));
    equal(listOrder(), 'alpha-board', 'the panel saves the first surface');
    equal(
      listLibrarySurfaces(window.localStorage)[0]?.bundle.designIR.id,
      'alpha-board',
      'the panel save mints its own DesignIR id',
    );

    // The canvas adopted the saved identity, so a later edit saves into the
    // same entry instead of resolving against the old canvas id.
    flushSync(() => click('[data-library-save-edits]'));
    await settle();
    ok(
      status().startsWith('Saved changes to "Alpha Board"'),
      'Save changes resolves the adopted identity',
    );

    flushSync(() => click('[data-library-duplicate="alpha-board"]'));
    equal(listOrder(), 'alpha-board,alpha-board-copy', 'Duplicate adds a copy to the list');
    ok(status().includes('Duplicated as "Alpha Board copy"'), 'the panel reports the copy');

    flushSync(() => click('[data-library-move-up="alpha-board-copy"]'));
    equal(listOrder(), 'alpha-board-copy,alpha-board', 'the up control reorders the list');

    flushSync(() => click('[data-library-export="alpha-board"]'));
    const box = document.querySelector('[data-library-import]') as HTMLTextAreaElement;
    ok(box.value.includes(SURFACE_LIBRARY_EXPORT_KIND), 'Export fills the JSON box');

    flushSync(() => click('[data-library-delete="alpha-board"]'));
    equal(listOrder(), 'alpha-board-copy', 'delete removes the exported surface');

    flushSync(() => click('[data-library-import-run]'));
    ok(listOrder().includes('alpha-board'), 'Import restores the exported surface');
    ok(status().startsWith('Imported "Alpha Board"'), 'the panel reports the import');

    flushSync(() => root.unmount());
    logs.push('dom: duplicate, move, export and import work through the library panel');
  });

  // ── DOM: startup repairs a legacy duplicate pair ──────────────────────────
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    const { createElement } = await import('react');
    const { SurfaceBuilder } = await import('../components/SurfaceBuilder');

    const legacy = window.localStorage;
    const alpha = saveSurfaceToLibrary(
      legacy,
      'Alpha Legacy',
      boardModel(),
      '2026-12-09T06:00:00.000Z',
    );
    const beta = saveSurfaceToLibrary(
      legacy,
      'Beta Legacy',
      boardModel(),
      '2026-12-09T06:05:00.000Z',
    );
    // Simulate the legacy bytes: the second entry carries the first bundle.
    const seededLegacy = readSurfaceLibrary(legacy);
    const sharedLegacy = seededLegacy.entries.map((entry) =>
      entry.id === alpha.entry.id
        ? entry
        : { ...entry, bundle: { ...alpha.entry.bundle, savedAt: entry.savedAt } },
    );
    writeSurfaceLibrary(legacy, { ...seededLegacy, entries: sharedLegacy });
    equal(
      listLibrarySurfaces(legacy)[1]?.bundle.designIR.id,
      alpha.entry.bundle.designIR.id,
      'the seeded library starts with a shared DesignIR id',
    );

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);
    flushSync(() => root.render(createElement(SurfaceBuilder, {})));
    await new Promise<void>((resolve) => setTimeout(resolve, 60));

    const stored = listLibrarySurfaces(legacy);
    equal(stored.length, 2, 'both legacy entries survive the pass');
    ok(
      stored[0]?.bundle.designIR.id !== stored[1]?.bundle.designIR.id,
      'startup gives the legacy duplicate its own DesignIR id',
    );
    equal(stored[0]?.id, alpha.entry.id, 'the first entry keeps its library id');
    equal(stored[1]?.id, beta.entry.id, 'the copy keeps its library id');

    flushSync(() => root.unmount());
    logs.push('dom: startup re-identifies a legacy duplicate pair');
  });

  return { allPassed: true, logs };
}
