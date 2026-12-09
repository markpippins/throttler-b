/**
 * Relic host widgets (Phase 5, backlog #1) — host-side conformance.
 *
 * Proves the five ruled relics are registered through the host seam as the
 * real components, not the generic renderers:
 *  - before registration a spec naming a relic id is refused;
 *  - after the app's bootstrap relay runs, every relic id resolves in the
 *    host registry, and the selector catalog audit still passes (every
 *    `CANONICAL_WIDGET_CATALOG` entry keeps its default implementation);
 *  - mounting a spec that names each relic renders that relic's real DOM
 *    (`data-relic` marker plus its own text) through the real mount path;
 *  - negative control: `clearHostWidgets()` then the same spec is refused and
 *    the container stays empty — the seam, not a fixture, is what mounts it;
 *  - registration is idempotent and teardown disposes the React roots.
 *
 * This module deliberately imports no React-dependent module at top level:
 * `scripts/run-tests.ts` imports every suite before any DOM exists, and
 * initializing `react-dom/client` without a document breaks other DOM suites.
 * Everything React-backed is imported inside `withDom`.
 */

import { Window } from 'happy-dom';

import { CANONICAL_WIDGET_CATALOG } from '@nexus/projection-core';

import {
  assertMountableViewSpec,
  buildBuilderPalette,
  compileBuilderSurface,
  isRegisteredWidgetType,
  placeRelic,
  seedBuilderSurface,
  SurfaceBuilderError,
} from '../core/surfaceBuilderModel';
import { withRelicStubs } from './relicStubs';
import {
  clearHostWidgets,
  createHostWidgetRegistry,
  hostWidgetIds,
  isHostRegisteredWidgetType,
} from '../core/hostWidgetSeam';
import { mountBuilderSurfaceView } from '../core/surfaceMountHost';

/** Each ruled relic and the marker its component renders. */
const RELIC_MARKERS: Readonly<Record<string, { selector: string; text: string }>> = {
  'relic-hierarchy-navigator': { selector: '[data-relic="hierarchy-navigator"]', text: 'System' },
  'relic-scd4-document-inspector': {
    selector: '[data-relic="Scd4DocumentInspector"]',
    text: 'Artifacts',
  },
  'relic-aggregate-platform-visualizer': {
    selector: '[data-relic="AggregatePlatformVisualizer"]',
    text: 'Systems',
  },
  'relic-wr-reducer-board': {
    selector: '[data-relic="WorkRequestReducerBoard"]',
    text: 'WorkRequest Reducer Board',
  },
  'relic-gestalt-pressure-tables': {
    selector: '[data-relic="GestaltPressureTables"]',
    text: 'Ballerina',
  },
};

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
  // Relic roots mount outside an act() scope on purpose; keep React quiet.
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

export async function runRelicWidgetConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];
  clearHostWidgets();

  await withDom(async (window) => {
    // DOM exists now; safe to initialize the React-backed host modules and
    // install the seam teardown hook they register at load time.
    const { bootstrapHostWidgets } = await import('../core/hostWidgetBootstrap');
    const { disposeRelicWidgets, registerRelicWidgets, relicRootCount, RELIC_WIDGET_IDS } =
      await import('../core/relicWidgets');
    const { widgetAbsorptionService } = await import('../widgetAbsorption');

    /** A valid compiled spec whose single widget names `relicId`. */
    function specForRelic(
      relicId: string,
    ): ReturnType<typeof compileBuilderSurface>['viewSpec'] {
      const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
      // A placement names its relic, so compiling needs the id mountable. The
      // stubs are removed right after, which keeps the "not registered ⇒
      // refused" control honest.
      return withRelicStubs(() => {
        const model = placeRelic(seedBuilderSurface(), relicId, 'main', palette);
        return JSON.parse(JSON.stringify(compileBuilderSurface(model).viewSpec)) as ReturnType<
          typeof compileBuilderSurface
        >['viewSpec'];
      });
    }

    // ── Before registration: a relic-named spec is refused. ──
    {
      const spec = specForRelic('relic-wr-reducer-board');
      ok(!isRegisteredWidgetType('relic-wr-reducer-board'), 'no relic id is mountable yet');
      throwsCode(
        () => assertMountableViewSpec(spec),
        'INCOMPLETE_MOUNT',
        'a spec naming a relic is refused before the host registers it',
      );
      logs.push('relics: before registration a relic-named spec is refused');
    }

    // ── Registration goes through the app's own bootstrap relay. ──
    {
      const first = bootstrapHostWidgets();
      equal(
        first.join(','),
        RELIC_WIDGET_IDS.join(','),
        'the relay registers the five ruled relics in authored order',
      );
      const second = registerRelicWidgets();
      equal(second.length, 0, 'a second registration is a no-op');
      for (const relicId of RELIC_WIDGET_IDS) {
        ok(hostWidgetIds().includes(relicId), `${relicId} is listed by the seam`);
        ok(isHostRegisteredWidgetType(relicId), `${relicId} joins the mountable vocabulary`);
      }
      logs.push('relics: five ruled relics registered once through the bootstrap relay, idempotent');
    }

    // ── Catalog audit still holds with the host registrations in place. ──
    {
      const registry = createHostWidgetRegistry();
      const missingDefaults = CANONICAL_WIDGET_CATALOG.filter(
        (entry) => registry.get(entry.id) === undefined,
      ).map((entry) => entry.id);
      equal(
        missingDefaults.join(','),
        '',
        'every selector catalog entry still has a default implementation',
      );
      const missingRelics = RELIC_WIDGET_IDS.filter(
        (relicId) => registry.get(relicId) === undefined,
      );
      equal(missingRelics.join(','), '', 'every relic registration resolves in the host registry');
      logs.push(
        `relics: catalog audit holds (${CANONICAL_WIDGET_CATALOG.length} entries) and all ${RELIC_WIDGET_IDS.length} relics resolve`,
      );
    }

    // ── DOM: each relic mounts and renders its own component markup. ──
    {
      const document = window.document as unknown as Document;
      for (const relicId of RELIC_WIDGET_IDS) {
        const marker = RELIC_MARKERS[relicId]!;
        const spec = specForRelic(relicId);
        const host = document.createElement('div');
        document.body.appendChild(host);
        const mounted = mountBuilderSurfaceView(spec, host);
        equal(mounted.widgetCount, 1, `${relicId}: one widget mounted`);
        ok(
          host.querySelector(marker.selector) !== null,
          `${relicId}: the real relic component rendered (${marker.selector})`,
        );
        ok(
          (host.textContent ?? '').includes(marker.text),
          `${relicId}: rendered text includes "${marker.text}"`,
        );
        ok(
          !(host.textContent ?? '').includes('generic runtime widgets'),
          `${relicId}: the generic renderer is not used`,
        );
        mounted.destroy();
        equal(host.childElementCount, 0, `${relicId}: teardown empties the host`);
        equal(
          document.querySelectorAll(marker.selector).length,
          0,
          `${relicId}: teardown removes the relic DOM`,
        );
        host.remove();
      }
      equal(relicRootCount(), 0, 'every relic React root is disposed after teardown');
      logs.push('relics dom: all five relics mount with their own DOM and tear down cleanly');

      // ── Negative control: unwire the seam and the same spec is refused. ──
      clearHostWidgets();
      const spec = specForRelic('relic-wr-reducer-board');
      const detached = document.createElement('div');
      throwsCode(
        () => mountBuilderSurfaceView(spec, detached),
        'INCOMPLETE_MOUNT',
        'with the relic registrations cleared the spec is refused again',
      );
      equal(detached.childElementCount, 0, 'a refused mount leaves the container empty');
      disposeRelicWidgets();
      logs.push('relics dom: clearing the seam refuses the same spec (negative control)');
    }
  });

  clearHostWidgets();
  return { allPassed: true, logs };
}
