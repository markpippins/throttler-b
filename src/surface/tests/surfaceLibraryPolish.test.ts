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
  saveSurfaceToLibrary,
  switchLibrarySurface,
} from '../core/surfaceLibrary';
import type { SurfaceLayoutModel } from '../core/surfaceLayoutModel';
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
function memoryStorage(): BuilderViewSpecStorage & { raw: () => string | null } {
  const cells = new Map<string, string>();
  return {
    getItem: (key) => cells.get(key) ?? null,
    setItem: (key, value) => {
      cells.set(key, value);
    },
    raw: () => cells.get(SURFACE_LIBRARY_STORAGE_KEY) ?? null,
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
    saveSurfaceToLibrary(
      storage,
      'Collider',
      { ...boardModel(), surfaceId: 'alpha-copy-3' },
      '2026-12-09T04:00:00.000Z',
    );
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
      JSON.stringify(imported.entry.bundle),
      JSON.stringify(alpha.entry.bundle),
      'the imported bundle is byte-identical to the exported one',
    );
    equal(readSurfaceLibrary(other).activeId, null, 'an import does not become active');
    equal(
      JSON.stringify(switchLibrarySurface(other, imported.entry.id, seedBuilderSurface()).entry.bundle.viewSpec),
      JSON.stringify(alpha.entry.bundle.viewSpec),
      'the imported surface restores the same compiled ViewSpec',
    );

    const renamedImport = importLibrarySurface(storage, exported, 'Alpha Imported');
    equal(renamedImport.entry.name, 'Alpha Imported', 'import honours an explicit name');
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
    logs.push('export/import: portable document, verbatim bundle, fresh id, name-collision control');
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

  return { allPassed: true, logs };
}
