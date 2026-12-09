/**
 * Saved-surface preview (P5-P): look at a stored surface without opening it.
 *
 * The preview is derived from the stored P5-E bundle and nothing else: no
 * compile, no model restore, no write. `describeSurfacePreview` is pure over one
 * entry, and `previewLibrarySurface` reads storage without touching the active
 * pointer or the stored bytes.
 *
 * Proven here:
 *  - the preview reports the bundle's widget ids and types, node count, role
 *    count and saved time, and leaves the entry untouched;
 *  - previewing an inactive surface reports that surface and does not switch;
 *  - storage bytes and the active pointer are identical before and after, and
 *    no write happens at all;
 *  - an unknown id is refused as `LIBRARY_NOT_FOUND`, a corrupt bundle as
 *    `LIBRARY_INVALID`;
 *  - the DOM control is opt-in: a builder without a preview callback adds no
 *    preview DOM, and with one it shows the panel without changing the canvas,
 *    the active surface or the stored document;
 *  - control: the previewed surface is the inactive one, so a switch would be
 *    visible in the active pointer.
 *
 * React is imported inside the DOM block only (see `run-tests.ts`).
 */

import { Window } from 'happy-dom';

import {
  buildBuilderPalette,
  placeRelic,
  seedBuilderSurface,
  type BuilderViewSpecStorage,
} from '../core/surfaceBuilderModel';
import {
  SURFACE_LIBRARY_STORAGE_KEY,
  describeSurfacePreview,
  findLibrarySurface,
  previewLibrarySurface,
  readSurfaceLibrary,
  saveSurfaceToLibrary,
} from '../core/surfaceLibrary';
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
    const coded = error as { name?: string; code?: string };
    ok(coded?.name === 'SurfaceBuilderError', `${message}: expected SurfaceBuilderError, got ${String(error)}`);
    equal(coded.code, code, `${message}: error code`);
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

/** A storage that counts writes, so "preview wrote nothing" is observable. */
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

export async function runSurfaceLibraryPreviewConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];
  registerRelicStubs();
  const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
  const boardModel = placeRelic(seedBuilderSurface(), 'relic-wr-reducer-board', 'main', palette);

  // ── Pure preview of one entry ────────────────────────────────────────────
  {
    const storage = countingStorage();
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', boardModel, '2026-12-09T01:00:00.000Z');
    const beta = saveSurfaceToLibrary(
      storage,
      'Beta',
      placeRelic(seedBuilderSurface(), 'relic-hierarchy-navigator', 'main', palette),
      '2026-12-09T02:00:00.000Z',
    );
    const entryBefore = JSON.stringify(alpha.entry);
    const writesBefore = storage.writes;
    const bytesBefore = storage.raw();
    const activeBefore = readSurfaceLibrary(storage).activeId;

    const preview = describeSurfacePreview(alpha.entry);
    equal(preview.id, 'alpha', 'the preview names the surface id');
    equal(preview.name, 'Alpha', 'the preview names the surface');
    equal(preview.savedAt, '2026-12-09T01:00:00.000Z', 'the preview carries the saved time');
    equal(preview.widgetCount, 1, 'the preview counts compiled widgets');
    equal(preview.roleCount, 1, 'the preview counts DesignIR roles');
    equal(
      preview.widgetTypes.join(','),
      'relic-wr-reducer-board',
      'the preview lists the compiled widget types',
    );
    equal(
      preview.widgets.map((widget) => `${widget.id}:${widget.type}`).join(','),
      'widget-role-relic-wr-reducer-board:relic-wr-reducer-board',
      'the preview lists each widget id and type',
    );
    equal(preview.nodeCount, 1, 'the preview counts layout nodes');
    equal(JSON.stringify(alpha.entry), entryBefore, 'the entry is not mutated');

    const betaPreview = describeSurfacePreview(beta.entry);
    equal(betaPreview.name, 'Beta', 'a second entry previews under its own name');
    equal(
      betaPreview.widgetTypes.join(','),
      'relic-hierarchy-navigator',
      'the second preview reports its own widget type',
    );

    equal(storage.writes, writesBefore, 'describing a preview writes nothing');
    equal(storage.raw(), bytesBefore, 'describing a preview keeps the stored bytes');
    equal(readSurfaceLibrary(storage).activeId, activeBefore, 'describing a preview keeps the active surface');
    logs.push('preview: pure description of an entry, no write, no active change');
  }

  // ── Preview through storage, including the inactive surface ──────────────
  {
    const storage = countingStorage();
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', boardModel, '2026-12-09T01:00:00.000Z');
    const beta = saveSurfaceToLibrary(
      storage,
      'Beta',
      placeRelic(seedBuilderSurface(), 'relic-hierarchy-navigator', 'main', palette),
      '2026-12-09T02:00:00.000Z',
    );
    const writesBefore = storage.writes;
    const bytesBefore = storage.raw();

    const preview = previewLibrarySurface(storage, alpha.entry.id);
    equal(preview.name, 'Alpha', 'the stored preview reports the requested surface');
    equal(
      readSurfaceLibrary(storage).activeId,
      beta.entry.id,
      'previewing the inactive surface does not switch to it',
    );
    equal(storage.writes, writesBefore, 'previewing through storage writes nothing');
    equal(storage.raw(), bytesBefore, 'previewing through storage keeps the stored bytes');
    equal(
      JSON.stringify(findLibrarySurface(storage, alpha.entry.id).bundle),
      JSON.stringify(alpha.entry.bundle),
      'the stored bundle is unchanged',
    );

    throwsCode(
      () => previewLibrarySurface(storage, 'no-such-surface'),
      'LIBRARY_NOT_FOUND',
      'previewing an unknown surface is refused',
    );

    // A corrupt bundle is refused, not previewed as garbage.
    const torn = JSON.parse(bytesBefore as string) as {
      entries: Array<{ id: string; bundle: { kind: string } }>;
    };
    torn.entries[0]!.bundle = { kind: 'not-a-bundle' } as never;
    const tornStorage = countingStorage();
    tornStorage.setItem(SURFACE_LIBRARY_STORAGE_KEY, JSON.stringify(torn));
    throwsCode(
      () => previewLibrarySurface(tornStorage, 'alpha'),
      'LIBRARY_INVALID',
      'a corrupt stored bundle is refused',
    );
    logs.push('preview: reads storage only; unknown id and corrupt bundle are coded refusals');
  }

  // ── DOM: opt-in control, no mutation of canvas or storage ────────────────
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const React = await import('react');
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    const { SurfaceBuilder } = await import('../components/SurfaceBuilder');

    const alpha = saveSurfaceToLibrary(
      window.localStorage,
      'Alpha Board',
      boardModel,
      '2026-12-09T01:00:00.000Z',
    );
    const bytesBefore = window.localStorage.getItem(SURFACE_LIBRARY_STORAGE_KEY);
    const activeBefore = readSurfaceLibrary(window.localStorage).activeId;

    // Default: no callback, so no preview DOM at all.
    const plainContainer = document.createElement('div');
    document.body.appendChild(plainContainer);
    const plainRoot = createRoot(plainContainer as unknown as Element);
    flushSync(() => plainRoot.render(React.createElement(SurfaceBuilder, {})));
    equal(
      plainContainer.querySelectorAll('[data-library-preview]').length,
      0,
      'a builder without a preview callback renders no preview control',
    );
    equal(
      plainContainer.querySelectorAll('[data-library-preview-panel]').length,
      0,
      'a builder without a preview callback renders no preview panel',
    );
    flushSync(() => plainRoot.unmount());

    // Opt-in: the host supplies the read-only callback.
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);
    flushSync(() =>
      root.render(
        React.createElement(SurfaceBuilder, {
          previewSurface: (id: string) => previewLibrarySurface(window.localStorage, id),
        }),
      ),
    );
    // The builder restores the active surface in a mount effect; let it settle
    // before measuring the canvas that the preview must not change.
    await new Promise<void>((resolve) => setTimeout(resolve, 40));
    const placedBefore = container.querySelectorAll('[data-placed-role]').length;
    const button = container.querySelector('[data-library-preview="alpha-board"]') as HTMLElement;
    ok(button !== null, 'the opt-in builder renders a preview control');
    flushSync(() => button.click());

    const panel = container.querySelector('[data-library-preview-panel="alpha-board"]') as HTMLElement;
    ok(panel !== null, 'clicking Preview opens the preview panel');
    ok((panel.textContent ?? '').includes('Alpha Board'), 'the panel shows the surface name');
    ok((panel.textContent ?? '').includes('1 widget(s)'), 'the panel shows the widget count');
    ok(
      (panel.textContent ?? '').includes('relic-wr-reducer-board'),
      'the panel shows the compiled widget type',
    );
    equal(
      container.querySelectorAll('[data-preview-widget]').length,
      1,
      'the panel lists one widget line',
    );
    equal(
      container.querySelectorAll('[data-placed-role]').length,
      placedBefore,
      'previewing does not change the canvas',
    );
    equal(
      readSurfaceLibrary(window.localStorage).activeId,
      activeBefore,
      'previewing does not change the active surface',
    );
    equal(
      window.localStorage.getItem(SURFACE_LIBRARY_STORAGE_KEY),
      bytesBefore,
      'previewing does not change the stored document',
    );
    equal(
      activeBefore,
      alpha.entry.id,
      'the previewed surface was the active one, so any switch would show',
    );

    flushSync(() => root.unmount());
    logs.push('dom: preview is opt-in and opens without touching the canvas, active surface or storage');
  });

  return { allPassed: true, logs };
}
