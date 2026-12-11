/**
 * Surface organise (P5-S): move, rename and remove on the resolved target.
 *
 * Proven here:
 *  - each operation resolves first and acts on the entry the target names,
 *    never on the mounted canvas: the result reports the target and the tier,
 *    and the stored library changes exactly as the primitive would;
 *  - the target contract is preserved: no target refuses `NO_TARGET`, a
 *    malformed target or unknown container `UNKNOWN_TARGET`, an absent entry
 *    `LIBRARY_NOT_FOUND`, an unreadable or missing library `LIBRARY_INVALID`,
 *    and a `draft:<id>` target `NOT_LIBRARY_TARGET`; every refusal writes
 *    nothing and leaves the stored bytes identical;
 *  - an explicit target wins over the default, the default is used only when
 *    the explicit target is absent, and a default-tier refusal says so;
 *  - resolution is library-only: an entry whose stored bundle is corrupt is
 *    refused by `resolveSurfaceTarget` (drift) but can still be moved, renamed
 *    and removed, so a user can repair or discard it;
 *  - a move at a boundary is a no-op that performs no write, and the document
 *    round-trips unchanged;
 *  - renaming onto a taken name stays `LIBRARY_DUPLICATE_NAME` before a write;
 *  - the panel wires Move, Rename and Delete through the resolved target: a
 *    refused rename shows a refusal and changes no DOM, a move reorders, and
 *    deleting the active entry clears the active pointer and the list.
 */

import { Window } from 'happy-dom';

import {
  SurfaceBuilderError,
  buildBuilderPalette,
  placeRelic,
  seedBuilderSurface,
  type BuilderViewSpecStorage,
} from '../core/surfaceBuilderModel';
import {
  SURFACE_LIBRARY_STORAGE_KEY,
  findLibrarySurface,
  readSurfaceLibrary,
  saveSurfaceToLibrary,
  writeSurfaceLibrary,
} from '../core/surfaceLibrary';
import {
  moveSurfaceAtTarget,
  removeSurfaceAtTarget,
  renameSurfaceAtTarget,
} from '../core/surfaceOrganize';
import {
  draftSurfaceTarget,
  librarySurfaceTarget,
  resolveLibraryTarget,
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
    ok(
      error instanceof SurfaceBuilderError,
      `${message}: expected SurfaceBuilderError, got ${String(error)}`,
    );
    equal((error as SurfaceBuilderError).code, code, `${message}: error code`);
    return (error as SurfaceBuilderError).message;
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

function orderOf(storage: BuilderViewSpecStorage): string {
  return readSurfaceLibrary(storage)
    .entries.map((entry) => entry.name)
    .join(',');
}

export async function runSurfaceOrganizeConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];
  registerRelicStubs();
  const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
  const board = placeRelic(seedBuilderSurface('draft-board'), 'relic-wr-reducer-board', 'main', palette);
  const navigator = placeRelic(
    seedBuilderSurface('draft-nav'),
    'relic-hierarchy-navigator',
    'main',
    palette,
  );

  // ── Each operation acts on the entry its target names ────────────────────
  {
    const storage = countingStorage();
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', board, '2026-12-11T01:00:00.000Z');
    const beta = saveSurfaceToLibrary(storage, 'Beta', navigator, '2026-12-11T02:00:00.000Z');
    const gamma = saveSurfaceToLibrary(storage, 'Gamma', board, '2026-12-11T03:00:00.000Z');
    equal(orderOf(storage), 'Alpha,Beta,Gamma', 'saves append in order');
    const writesBefore = storage.writes;

    // The library-only resolver returns the address, not a restored model.
    const resolved = resolveLibraryTarget(storage, librarySurfaceTarget(alpha.entry.id));
    equal(resolved.libraryId, alpha.entry.id, 'library-only resolution returns the entry id');
    equal(resolved.target.container, 'library', 'library-only resolution keeps the container');
    equal(resolved.target.surfaceId, alpha.entry.id, 'library-only resolution keeps the entry id');
    equal(resolved.source, 'explicit', 'library-only resolution reports the tier');
    ok(!('model' in resolved), 'library-only resolution restores no model');
    equal(
      resolveLibraryTarget(storage, null, librarySurfaceTarget(beta.entry.id)).source,
      'default',
      'library-only resolution uses the default tier',
    );

    const moved = moveSurfaceAtTarget(
      storage,
      librarySurfaceTarget(gamma.entry.id),
      null,
      'up',
    );
    equal(moved.source, 'explicit', 'a move reports the target tier');
    equal(moved.target.container, 'library', 'the resolved target keeps the library container');
    equal(moved.target.surfaceId, gamma.entry.id, 'the target keeps the entry id');
    equal(moved.entry?.id, gamma.entry.id, 'a move returns the moved entry');
    equal(orderOf(storage), 'Alpha,Gamma,Beta', 'a move reorders the stored library');
    equal(storage.writes, writesBefore + 1, 'a move performs exactly one write');

    const renamed = renameSurfaceAtTarget(
      storage,
      librarySurfaceTarget(beta.entry.id),
      null,
      '  Beta Renamed  ',
    );
    equal(renamed.entry?.id, beta.entry.id, 'a rename keeps the entry id');
    equal(renamed.entry?.name, 'Beta Renamed', 'a rename trims and returns the new name');
    equal(
      findLibrarySurface(storage, beta.entry.id).name,
      'Beta Renamed',
      'the rename persists',
    );

    const removed = removeSurfaceAtTarget(storage, librarySurfaceTarget(beta.entry.id), null);
    equal(removed.entry, undefined, 'a remove reports no surviving entry');
    equal(orderOf(storage), 'Alpha,Gamma', 'a remove drops the resolved entry');
    equal(readSurfaceLibrary(storage).activeId, gamma.entry.id, 'a non-active remove keeps the pointer');

    removeSurfaceAtTarget(storage, librarySurfaceTarget(gamma.entry.id), null);
    equal(readSurfaceLibrary(storage).activeId, null, 'removing the active entry clears the pointer');
    equal(orderOf(storage), 'Alpha', 'the remaining entry is untouched');
  }

  // ── Every refusal happens before a write ─────────────────────────────────
  {
    const storage = countingStorage();
    saveSurfaceToLibrary(storage, 'Alpha', board, '2026-12-11T01:00:00.000Z');
    saveSurfaceToLibrary(storage, 'Beta', navigator, '2026-12-11T02:00:00.000Z');
    const bytesBefore = storage.raw();
    const writesBefore = storage.writes;

    throwsCode(
      () => moveSurfaceAtTarget(storage, draftSurfaceTarget('draft-board'), null, 'up'),
      'NOT_LIBRARY_TARGET',
      'a draft target is not a library entry',
    );
    throwsCode(
      () => moveSurfaceAtTarget(storage, null, null, 'up'),
      'NO_TARGET',
      'no explicit target and no default',
    );
    throwsCode(
      () => renameSurfaceAtTarget(storage, { container: '', surfaceId: 'alpha' }, null, 'X'),
      'UNKNOWN_TARGET',
      'a target without a container',
    );
    throwsCode(
      () => removeSurfaceAtTarget(storage, { container: 'tab:3', surfaceId: 'alpha' }, null),
      'UNKNOWN_TARGET',
      'an unknown container',
    );
    throwsCode(
      () => moveSurfaceAtTarget(storage, librarySurfaceTarget('missing'), null, 'up'),
      'LIBRARY_NOT_FOUND',
      'an unknown library entry',
    );
    throwsCode(
      () => renameSurfaceAtTarget(storage, draftSurfaceTarget('draft-board'), null, 'X'),
      'NOT_LIBRARY_TARGET',
      'rename refuses a draft target',
    );
    throwsCode(
      () => removeSurfaceAtTarget(storage, draftSurfaceTarget('draft-board'), null),
      'NOT_LIBRARY_TARGET',
      'remove refuses a draft target',
    );

    equal(storage.raw(), bytesBefore, 'refused organise operations leave the stored bytes unchanged');
    equal(storage.writes, writesBefore, 'refused organise operations perform no write');

    // The default is used only when the explicit target is absent, and an
    // explicit target wins over a stale default.
    const fromDefault = renameSurfaceAtTarget(
      storage,
      null,
      librarySurfaceTarget('alpha'),
      'Alpha Two',
    );
    equal(fromDefault.source, 'default', 'a default target reports its tier');
    equal(fromDefault.entry?.name, 'Alpha Two', 'a default target renames its entry');
    const fromExplicit = moveSurfaceAtTarget(
      storage,
      librarySurfaceTarget('beta'),
      librarySurfaceTarget('missing'),
      'up',
    );
    equal(fromExplicit.source, 'explicit', 'an explicit target wins over the default');
    const defaultRefusal = throwsCode(
      () => removeSurfaceAtTarget(storage, null, librarySurfaceTarget('missing')),
      'LIBRARY_NOT_FOUND',
      'a missing default entry',
    );
    ok(
      defaultRefusal.includes('(from the default target)'),
      'a refusal from the default tier says so',
    );

    const corrupt = countingStorage();
    corrupt.setItem(SURFACE_LIBRARY_STORAGE_KEY, '{not json');
    throwsCode(
      () => moveSurfaceAtTarget(corrupt, librarySurfaceTarget('alpha'), null, 'up'),
      'LIBRARY_INVALID',
      'a corrupt library document',
    );
    throwsCode(
      () => resolveLibraryTarget(null, librarySurfaceTarget('alpha')),
      'LIBRARY_INVALID',
      'a library target without storage',
    );
  }

  // ── Library-only resolution keeps a broken entry organisable ─────────────
  {
    const storage = countingStorage();
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', board, '2026-12-11T01:00:00.000Z');
    const beta = saveSurfaceToLibrary(storage, 'Beta', navigator, '2026-12-11T02:00:00.000Z');
    const library = readSurfaceLibrary(storage);
    // Corrupt only the stored ViewSpec: the document and the entry shape stay
    // valid, so the entry is readable but cannot be restored.
    const broken = library.entries.map((entry) =>
      entry.id === beta.entry.id
        ? {
            ...entry,
            bundle: {
              ...entry.bundle,
              viewSpec: {
                ...entry.bundle.viewSpec,
                widgets: [],
                layout: { ...entry.bundle.viewSpec.layout, nodes: [] },
              },
            },
          }
        : entry,
    );
    writeSurfaceLibrary(storage, { ...library, entries: broken });
    throwsCode(
      () => resolveSurfaceTarget(storage, board, librarySurfaceTarget(beta.entry.id)),
      'VIEWSPEC_DRIFT',
      'the full resolver refuses the corrupt-bundle entry',
    );

    let moved;
    try {
      moved = moveSurfaceAtTarget(storage, librarySurfaceTarget(beta.entry.id), null, 'up');
    } catch (error) {
      throw new Error(
        `a corrupt-bundle entry still moves through the library-only resolver: ${String(error)}`,
      );
    }
    equal(moved.entry?.id, beta.entry.id, 'the corrupt-bundle entry moves');
    equal(orderOf(storage), 'Beta,Alpha', 'the corrupt-bundle move persists');

    const renamed = renameSurfaceAtTarget(
      storage,
      librarySurfaceTarget(beta.entry.id),
      null,
      'Beta Recovered',
    );
    equal(renamed.entry?.name, 'Beta Recovered', 'the corrupt-bundle entry can be renamed');

    const removed = removeSurfaceAtTarget(storage, librarySurfaceTarget(beta.entry.id), null);
    equal(removed.entry, undefined, 'the corrupt-bundle entry can be removed');
    equal(findLibrarySurface(storage, alpha.entry.id).name, 'Alpha', 'the healthy entry is untouched');
  }

  // ── Boundary move is a no-op; a taken name refuses before a write ────────
  {
    const storage = countingStorage();
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', board, '2026-12-11T01:00:00.000Z');
    saveSurfaceToLibrary(storage, 'Beta', navigator, '2026-12-11T02:00:00.000Z');
    const bytesBefore = storage.raw();
    const writesBefore = storage.writes;

    const noop = moveSurfaceAtTarget(storage, librarySurfaceTarget(alpha.entry.id), null, 'up');
    equal(noop.entry?.id, alpha.entry.id, 'a boundary move returns the entry');
    equal(storage.raw(), bytesBefore, 'a boundary move writes the same document back');
    equal(storage.writes, writesBefore, 'a boundary move performs no write');

    throwsCode(
      () => renameSurfaceAtTarget(storage, librarySurfaceTarget(alpha.entry.id), null, 'beta'),
      'LIBRARY_DUPLICATE_NAME',
      'renaming onto a taken name',
    );
    equal(storage.raw(), bytesBefore, 'a refused rename leaves the stored bytes unchanged');
    equal(storage.writes, writesBefore, 'a refused rename performs no write');
  }

  // ── DOM: the panel wires the three controls through the target ───────────
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    const { createElement } = await import('react');
    const { SurfaceBuilder } = await import('../components/SurfaceBuilder');

    const storage = window.localStorage;
    saveSurfaceToLibrary(storage, 'Alpha Board', board, '2026-12-11T01:00:00.000Z');
    saveSurfaceToLibrary(storage, 'Beta Board', navigator, '2026-12-11T02:00:00.000Z');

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
    const typeName = (value: string) => {
      const input = document.querySelector('[data-library-name]') as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value',
      )!.set!;
      setter.call(input, value);
      input.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);
    flushSync(() => root.render(createElement(SurfaceBuilder, {})));
    await new Promise<void>((resolve) => setTimeout(resolve, 50));

    equal(listOrder(), 'alpha-board,beta-board', 'the panel lists both surfaces');
    equal(
      document.querySelector('[data-library-entry-active="true"]')?.getAttribute('data-library-entry'),
      'beta-board',
      'the last saved surface is active',
    );

    // Rename (active = beta-board) onto a taken name: refusal, no DOM change.
    flushSync(() => typeName('Alpha Board'));
    flushSync(() => click('[data-library-rename]'));
    ok(status().includes('refused'), 'a duplicate rename reports a refusal');
    equal(listOrder(), 'alpha-board,beta-board', 'a refused rename changes no entry');
    equal(
      document.querySelector('[data-library-entry="beta-board"]')?.getAttribute('data-library-entry-name'),
      'Beta Board',
      'a refused rename keeps the stored name',
    );

    flushSync(() => typeName('Beta Renamed'));
    flushSync(() => click('[data-library-rename]'));
    ok(status().includes('Renamed the active surface to "Beta Renamed"'), 'the rename reports its name');
    equal(
      document.querySelector('[data-library-entry="beta-board"]')?.getAttribute('data-library-entry-name'),
      'Beta Renamed',
      'the panel shows the renamed entry under the same id',
    );

    flushSync(() => click('[data-library-move-up="beta-board"]'));
    equal(listOrder(), 'beta-board,alpha-board', 'the move control reorders through the target');

    flushSync(() => click('[data-library-delete="beta-board"]'));
    equal(listOrder(), 'alpha-board', 'the delete control removes the active entry');
    ok(
      (document.querySelector('[data-library-active]')?.textContent ?? '').includes('none'),
      'deleting the active entry clears the active pointer',
    );

    flushSync(() => click('[data-library-delete="alpha-board"]'));
    ok(document.querySelector('[data-library-empty]') !== null, 'deleting the last entry shows the empty state');

    flushSync(() => root.unmount());
    logs.push('dom: move, rename and delete go through the resolved target');
  });

  logs.push('surface/organize: 5 groups passed');
  return { allPassed: true, logs };
}
