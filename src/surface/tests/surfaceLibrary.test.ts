/**
 * Named surface library (Phase 5, backlog #2 — P5-J), host-side conformance.
 *
 * P5-E persists one authored surface under a single key. This suite proves the
 * library keeps several *named* surfaces in the same browser storage and that
 * every one of them restores through the P5-E verified path:
 *  - create/name/list: two distinctly named surfaces coexist, ids are stable
 *    slugs, the newest save becomes active;
 *  - reload round-trip: a second storage handle over the same bytes (what a
 *    page reload reads) lists both names and restores each one's exact
 *    DesignIR and compiled ViewSpec;
 *  - switch: loading a name restores that surface and persists the active id;
 *  - rename/delete: names stay unique, ids stay stable, deleting the active
 *    surface clears the pointer instead of resurrecting a seed;
 *  - refusals: empty/duplicate names, unknown ids, a corrupt document, and an
 *    incomplete mount all throw coded errors;
 *  - negative controls (loud, never an in-memory fallback):
 *      · a storage that silently drops writes must fail `LIBRARY_WRITE_FAILED`;
 *      · a storage that stops returning what was written must fail the same
 *        way — the library never pretends a surface persisted;
 *  - DOM: the real `SurfaceBuilder` library panel creates two named surfaces
 *    with different content, a remount (reload) restores the active one, and
 *    switching between them restores the correct placed roles.
 *
 * This module imports no React-backed module at top level: `run-tests.ts`
 * imports every suite before any document exists. React and the component are
 * imported inside `withDom`.
 */

import { Window } from 'happy-dom';

import {
  buildBuilderPalette,
  builderToDesignIR,
  compileBuilderSurface,
  placeRelic,
  seedBuilderSurface,
  SurfaceBuilderError,
  type BuilderViewSpecStorage,
} from '../core/surfaceBuilderModel';
import { registerRelicStubs } from './relicStubs';
import type { SurfaceLayoutModel } from '../core/surfaceLayoutModel';
import {
  activeLibrarySurface,
  deleteLibrarySurface,
  listLibrarySurfaces,
  readSurfaceLibrary,
  renameLibrarySurface,
  saveSurfaceToLibrary,
  SURFACE_LIBRARY_STORAGE_KEY,
  switchLibrarySurface,
} from '../core/surfaceLibrary';
import { widgetAbsorptionService } from '../widgetAbsorption';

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

/** Minimal storage: a Map. Separate handles over one map simulate a reload. */
class MemoryStorage implements BuilderViewSpecStorage {
  constructor(readonly map: Map<string, string> = new Map()) {}
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

/** Storage that accepts writes and silently discards them. */
class DroppedWriteStorage extends MemoryStorage {
  setItem(_key: string, _value: string): void {
    /* silently dropped */
  }
}

/** Storage that writes but stops returning what it wrote (stale read). */
class StaleReadStorage extends MemoryStorage {
  getItem(_key: string): string | null {
    return null;
  }
}

function modelWith(relicIds: readonly string[]): SurfaceLayoutModel {
  const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
  let model = seedBuilderSurface();
  for (const relicId of relicIds) {
    model = placeRelic(model, relicId, 'main', palette);
  }
  return model;
}

const ALPHA_MODEL = modelWith(['relic-wr-reducer-board']);
const BETA_MODEL = modelWith(['relic-gestalt-pressure-tables', 'relic-hierarchy-navigator']);

const DOM_GLOBALS = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLButtonElement',
  'Element',
  'Node',
  'Event',
  'MouseEvent',
  'KeyboardEvent',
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
  Object.defineProperty(scope, 'IS_REACT_ACT_ENVIRONMENT', {
    value: false,
    configurable: true,
    writable: true,
  });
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

export async function runSurfaceLibraryConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];
  // Placed roles name their relic, so the host must know the relic ids before a
  // compile can declare the mount complete. React-free stubs keep this suite
  // headless (it renders no relic).
  registerRelicStubs();

  // ── Model: create, name, list (no DOM) ──────────────────────────────────
  {
    const storage = new MemoryStorage();
    equal(listLibrarySurfaces(storage).length, 0, 'a fresh storage has no library');
    equal(activeLibrarySurface(storage), null, 'a fresh storage has no active surface');

    const alpha = saveSurfaceToLibrary(storage, 'Surface Alpha', ALPHA_MODEL, '2026-01-01T00:00:00.000Z');
    equal(alpha.entry.id, 'surface-alpha', 'the id is a stable slug of the name');
    equal(
      alpha.entry.bundle.designIR.id,
      'surface-alpha',
      'the save mints its DesignIR id from the entry id',
    );
    equal(alpha.entry.bundle.viewSpec.widgets.length, 1, 'alpha saves one compiled widget');
    equal(activeLibrarySurface(storage)?.id, 'surface-alpha', 'the newest save is active');

    const beta = saveSurfaceToLibrary(storage, '  Surface Beta  ', BETA_MODEL, '2026-01-02T00:00:00.000Z');
    equal(beta.entry.name, 'Surface Beta', 'names are trimmed');
    equal(
      beta.entry.bundle.designIR.id,
      'surface-beta',
      'the second save mints its own DesignIR id',
    );
    equal(beta.entry.bundle.viewSpec.widgets.length, 2, 'beta saves two compiled widgets');
    equal(
      JSON.stringify(beta.entry.bundle.widgetTypes),
      JSON.stringify(compileBuilderSurface(BETA_MODEL).provenance.widgetTypes),
      'the P5-E bundle records the compiled provenance widget types',
    );

    const entries = listLibrarySurfaces(storage);
    equal(entries.map((entry) => entry.name).join(','), 'Surface Alpha,Surface Beta', 'both names list');
    equal(activeLibrarySurface(storage)?.id, 'surface-beta', 'the second save is active');
    equal(entries[0]!.id === entries[1]!.id, false, 'ids are distinct');

    // Same-name save and rename are refused before they can shadow a surface.
    throwsCode(
      () => saveSurfaceToLibrary(storage, 'surface alpha', seedBuilderSurface()),
      'LIBRARY_DUPLICATE_NAME',
      'a duplicate name (case-insensitive) is refused',
    );
    throwsCode(
      () => saveSurfaceToLibrary(storage, '   ', seedBuilderSurface()),
      'LIBRARY_EMPTY_NAME',
      'an empty name is refused',
    );
    logs.push('library model: two named surfaces coexist, ids are slugs, newest is active, duplicate/empty names refused');
  }

  // ── Reload round-trip through the app's read path ───────────────────────
  {
    const bytes = new Map<string, string>();
    const before = new MemoryStorage(bytes);
    saveSurfaceToLibrary(before, 'Surface Alpha', ALPHA_MODEL, '2026-01-01T00:00:00.000Z');
    saveSurfaceToLibrary(before, 'Surface Beta', BETA_MODEL, '2026-01-02T00:00:00.000Z');

    // A reload reads the same bytes through a brand-new storage handle.
    const after = new MemoryStorage(bytes);
    const reloaded = listLibrarySurfaces(after);
    equal(reloaded.map((entry) => entry.name).join(','), 'Surface Alpha,Surface Beta', 'the library survives a reload');
    equal(activeLibrarySurface(after)?.id, 'surface-beta', 'the active pointer survives a reload');

    const loadedAlpha = switchLibrarySurface(after, 'surface-alpha', seedBuilderSurface());
    const expectedAlpha = { ...ALPHA_MODEL, surfaceId: 'surface-alpha' };
    equal(
      JSON.stringify(builderToDesignIR(loadedAlpha.model)),
      JSON.stringify(builderToDesignIR(expectedAlpha)),
      'alpha restores its exact DesignIR under its own id after reload',
    );
    equal(
      JSON.stringify(compileBuilderSurface(loadedAlpha.model).viewSpec),
      JSON.stringify(compileBuilderSurface(expectedAlpha).viewSpec),
      'alpha recompiles to the same ViewSpec after reload',
    );
    equal(activeLibrarySurface(after)?.id, 'surface-alpha', 'switching persists the new active surface');

    const loadedBeta = switchLibrarySurface(after, 'surface-beta', loadedAlpha.model);
    equal(loadedBeta.model.regions.reduce((count, region) => count + region.placements.length, 0), 2, 'beta restores both placements');
    equal(activeLibrarySurface(new MemoryStorage(bytes))?.id, 'surface-beta', 'the switched-to surface is active after a further reload');

    throwsCode(
      () => switchLibrarySurface(after, 'no-such-surface', ALPHA_MODEL),
      'LIBRARY_NOT_FOUND',
      'switching to an unknown id is refused',
    );
    logs.push('library reload: both names round-trip through storage and restore their own model/ViewSpec; active pointer persists');
  }

  // ── Rename and delete keep the library consistent ───────────────────────
  {
    const bytes = new Map<string, string>();
    const storage = new MemoryStorage(bytes);
    saveSurfaceToLibrary(storage, 'Surface Alpha', ALPHA_MODEL);
    saveSurfaceToLibrary(storage, 'Surface Beta', BETA_MODEL);

    const renamed = renameLibrarySurface(storage, 'surface-alpha', 'Alpha Renamed');
    equal(
      renamed.entries.find((entry) => entry.id === 'surface-alpha')?.name,
      'Alpha Renamed',
      'rename keeps the id and changes the name',
    );
    equal(
      listLibrarySurfaces(new MemoryStorage(bytes)).map((entry) => entry.name).join(','),
      'Alpha Renamed,Surface Beta',
      'the rename persists across a reload',
    );
    throwsCode(
      () => renameLibrarySurface(storage, 'surface-alpha', 'surface beta'),
      'LIBRARY_DUPLICATE_NAME',
      'renaming onto an existing name is refused',
    );
    throwsCode(
      () => renameLibrarySurface(storage, 'nope', 'Whatever'),
      'LIBRARY_NOT_FOUND',
      'renaming an unknown surface is refused',
    );

    const afterDelete = deleteLibrarySurface(storage, 'surface-beta');
    equal(afterDelete.entries.length, 1, 'delete removes the surface');
    equal(afterDelete.activeId, null, 'deleting the active surface clears the pointer');
    equal(activeLibrarySurface(storage), null, 'no surface is active after deleting the active one');
    equal(
      listLibrarySurfaces(new MemoryStorage(bytes)).length,
      1,
      'the delete persists across a reload',
    );
    throwsCode(() => deleteLibrarySurface(storage, 'surface-beta'), 'LIBRARY_NOT_FOUND', 'deleting twice is refused');
    logs.push('library rename/delete: names unique, ids stable, active pointer cleared on delete, all persisted');
  }

  // ── Refusals: corrupt document, incomplete mount ────────────────────────
  {
    const corrupt = new MemoryStorage(new Map([[SURFACE_LIBRARY_STORAGE_KEY, '{not json']]));
    throwsCode(() => readSurfaceLibrary(corrupt), 'LIBRARY_INVALID', 'a corrupt library document is refused');

    const wrongShape = new MemoryStorage(
      new Map([[SURFACE_LIBRARY_STORAGE_KEY, JSON.stringify({ kind: 'other', version: 9, entries: [] })]]),
    );
    throwsCode(() => readSurfaceLibrary(wrongShape), 'LIBRARY_INVALID', 'an unknown kind/version is refused');

    const danglingActive = new MemoryStorage(
      new Map([
        [
          SURFACE_LIBRARY_STORAGE_KEY,
          JSON.stringify({ kind: 'nexus.surface-builder/library', version: 1, activeId: 'gone', entries: [] }),
        ],
      ]),
    );
    throwsCode(() => readSurfaceLibrary(danglingActive), 'LIBRARY_INVALID', 'an active id with no entry is refused');

    // A model whose placement names an unknown capability cannot compile to a
    // complete mount, so the library must refuse to persist it.
    const storage = new MemoryStorage();
    const broken: SurfaceLayoutModel = {
      ...ALPHA_MODEL,
      regions: ALPHA_MODEL.regions.map((region) => ({
        ...region,
        placements: region.placements.map((placement) => ({
          ...placement,
          capability: 'NoSuchCapability' as (typeof placement)['capability'],
        })),
      })),
    };
    let refused: unknown = null;
    try {
      saveSurfaceToLibrary(storage, 'Broken Surface', broken);
    } catch (caught) {
      refused = caught;
    }
    ok(
      refused instanceof SurfaceBuilderError,
      `an uncompilable model is refused with a SurfaceBuilderError, got ${String(refused)}`,
    );
    equal(listLibrarySurfaces(storage).length, 0, 'a refused save leaves the library unchanged');
    logs.push('library refusals: corrupt/dangling documents and incomplete mounts refused, library left unchanged');
  }

  // ── Negative control A: a storage that drops writes fails loudly ────────
  {
    const dropped = new DroppedWriteStorage();
    throwsCode(
      () => saveSurfaceToLibrary(dropped, 'Surface Alpha', ALPHA_MODEL),
      'LIBRARY_WRITE_FAILED',
      'a storage that drops the write fails loudly instead of falling back to memory',
    );
    ok(
      listLibrarySurfaces(dropped).length === 0,
      'nothing is listed after a dropped write (no in-memory fallback)',
    );
    logs.push('library negative control: dropped writes throw LIBRARY_WRITE_FAILED and leave no phantom surface');
  }

  // ── Negative control B: a storage that stops returning reads ────────────
  {
    const stale = new StaleReadStorage();
    throwsCode(
      () => saveSurfaceToLibrary(stale, 'Surface Alpha', ALPHA_MODEL),
      'LIBRARY_WRITE_FAILED',
      'a storage whose read-back is empty fails loudly',
    );

    const real = new MemoryStorage();
    saveSurfaceToLibrary(real, 'Surface Alpha', ALPHA_MODEL);
    const staleOverReal = new StaleReadStorage(real.map);
    ok(
      activeLibrarySurface(staleOverReal) === null,
      'a stale read reports an empty library rather than inventing a surface',
    );
    throwsCode(
      () => switchLibrarySurface(staleOverReal, 'surface-alpha', ALPHA_MODEL),
      'LIBRARY_NOT_FOUND',
      'switching through a stale read is refused, not served from memory',
    );
    logs.push('library negative control: neutered reads refuse the write and the switch (never an in-memory single surface)');
  }

  // ── DOM: the real builder panel, reload, and switching ──────────────────
  await withDom(async (window) => {
    window.localStorage.clear();
    const { createElement } = await import('react');
    const { flushSync } = await import('react-dom');
    const { createRoot } = await import('react-dom/client');
    const { SurfaceBuilder } = await import('../components/SurfaceBuilder');

    const document = window.document as unknown as Document;
    const tick = async () => {
      for (let i = 0; i < 3; i += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    };
    const click = (selector: string) => {
      const node = document.querySelector(selector) as HTMLElement | null;
      ok(node !== null, `expected ${selector} to exist`);
      node!.click();
    };
    const type = (selector: string, value: string) => {
      const input = document.querySelector(selector) as HTMLInputElement | null;
      ok(input !== null, `expected ${selector} to exist`);
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, value);
      input!.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    };
    const placedCount = () => document.querySelectorAll('[data-placed-role]').length;

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);
    flushSync(() => root.render(createElement(SurfaceBuilder, {})));
    await tick();

    ok(document.querySelector('[data-library-empty]') !== null, 'a fresh browser shows an empty library');
    equal(placedCount(), 0, 'the seeded canvas starts empty');

    // Surface 1: place a WorkRequest board, save it under a name.
    flushSync(() => click('[data-builder-region="main"]'));
    flushSync(() => click('[data-palette-entry="relic-wr-reducer-board"]'));
    equal(placedCount(), 1, 'one relic is placed through the palette');
    flushSync(() => type('[data-library-name]', 'Beta Board'));
    flushSync(() => click('[data-library-save]'));
    ok(
      document.querySelector('[data-library-entry="beta-board"]') !== null,
      'the saved surface is listed under its slug id',
    );
    equal(
      document.querySelector('[data-library-entry="beta-board"]')!.getAttribute('data-library-entry-active'),
      'true',
      'the saved surface is active',
    );

    // Surface 2: place a second relic, save as a different name.
    flushSync(() => click('[data-palette-entry="relic-gestalt-pressure-tables"]'));
    equal(placedCount(), 2, 'a second relic is placed');
    flushSync(() => type('[data-library-name]', 'Alpha Tables'));
    flushSync(() => click('[data-library-save]'));
    equal(document.querySelectorAll('[data-library-entry]').length, 2, 'both names are listed');
    equal(
      document.querySelector('[data-library-entry="alpha-tables"]')!.getAttribute('data-library-entry-active'),
      'true',
      'the second save is active',
    );
    ok(
      !(document.querySelector('[data-library-status]')?.textContent ?? '').includes('refused'),
      'no library action was refused',
    );

    // Reload: a fresh builder over the same browser storage.
    flushSync(() => root.unmount());
    container.remove();
    const reloadedContainer = document.createElement('div');
    document.body.appendChild(reloadedContainer);
    const reloadedRoot = createRoot(reloadedContainer as unknown as Element);
    flushSync(() => reloadedRoot.render(createElement(SurfaceBuilder, {})));
    await tick();
    await tick();

    equal(
      document.querySelectorAll('[data-library-entry]').length,
      2,
      'the library survives a reload with both names',
    );
    equal(
      (document.querySelector('[data-library-active]')?.textContent ?? '').includes('alpha-tables'),
      true,
      'the active surface survives a reload',
    );
    equal(placedCount(), 2, 'the reload restores the active surface\'s two placements');
    ok(
      (document.querySelector('[data-library-status]')?.textContent ?? '').includes('Restored active surface'),
      'the reload reports restoring the active surface',
    );

    // Switch to the other surface: its own placement comes back.
    flushSync(() => click('[data-library-open="beta-board"]'));
    await tick();
    equal(placedCount(), 1, 'switching to Beta Board restores exactly its one placement');
    equal(
      document.querySelector('[data-library-entry="beta-board"]')!.getAttribute('data-library-entry-active'),
      'true',
      'the switched-to surface becomes active',
    );

    // Rename then delete through the panel.
    flushSync(() => type('[data-library-name]', 'Beta Renamed'));
    flushSync(() => click('[data-library-rename]'));
    ok(
      document.querySelector('[data-library-entry="beta-board"]')!.getAttribute('data-library-entry-name') ===
        'Beta Renamed',
      'rename updates the listed name and keeps the id',
    );
    flushSync(() => click('[data-library-delete="beta-board"]'));
    equal(document.querySelectorAll('[data-library-entry]').length, 1, 'delete removes the surface from the panel');

    flushSync(() => reloadedRoot.unmount());
    reloadedContainer.remove();
    window.localStorage.clear();
    logs.push('library dom: builder panel creates two named surfaces, a remount restores the active one, switching restores the right placements, rename/delete work');
  });

  return { allPassed: true, logs };
}
