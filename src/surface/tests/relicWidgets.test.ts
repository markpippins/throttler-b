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
import { wireEdgeId, type WireEdge } from '../core/surfaceEventWiring';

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

    /** A valid compiled spec whose widgets name each `relicId` in order. */
    function specForRelics(relicIds: string[]): ReturnType<typeof compileBuilderSurface>['viewSpec'] {
      const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
      // A placement names its relic, so compiling needs the id mountable. The
      // stubs are removed right after, which keeps the "not registered ⇒
      // refused" control honest.
      return withRelicStubs(() => {
        let model = seedBuilderSurface();
        for (const relicId of relicIds) model = placeRelic(model, relicId, 'main', palette);
        return JSON.parse(JSON.stringify(compileBuilderSurface(model).viewSpec)) as ReturnType<
          typeof compileBuilderSurface
        >['viewSpec'];
      });
    }

    /** A valid compiled spec whose single widget names `relicId`. */
    function specForRelic(
      relicId: string,
    ): ReturnType<typeof compileBuilderSurface>['viewSpec'] {
      return specForRelics([relicId]);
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
      /** React root renders are scheduled; let the browser commit before asserting DOM. */
      const settleHost = async (): Promise<void> => {
        for (let tick = 0; tick < 12; tick += 1) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0));
        }
      };
      const originalFetch = globalThis.fetch;
      let hostFetchCalls = 0;
      globalThis.fetch = (() => {
        hostFetchCalls += 1;
        throw new Error('host preview must not request a feed');
      }) as typeof fetch;
      try {
        for (const relicId of RELIC_WIDGET_IDS) {
          const marker = RELIC_MARKERS[relicId]!;
          const spec = specForRelic(relicId);
          const host = document.createElement('div');
          document.body.appendChild(host);
          const mounted = mountBuilderSurfaceView(spec, host);
          await settleHost();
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
          const wrapper = host.querySelector(
            '[data-relic-binding="fixture"][data-relic-preview="true"]',
          );
          ok(wrapper !== null, `${relicId}: host relic is marked as a fixture preview`);
          const badge = wrapper!.querySelector('[data-relic-preview-badge="true"]');
          ok(badge !== null, `${relicId}: preview badge renders`);
          equal((badge!.textContent ?? '').trim(), 'fixture preview', `${relicId}: preview badge text`);
          ok(
            (badge!.getAttribute('title') ?? '').includes('no live feed'),
            `${relicId}: preview badge title denies live data`,
          );
          ok(
            host.querySelector('[data-feed-envelope], [data-feed-error]') === null,
            `${relicId}: host preview carries no feed provenance`,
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

        // Same relic placed twice: two independent fixture previews, no polling.
        {
          const spec = specForRelics(['relic-wr-reducer-board', 'relic-wr-reducer-board']);
          const host = document.createElement('div');
          document.body.appendChild(host);
          const mounted = mountBuilderSurfaceView(spec, host);
          await settleHost();
          equal(mounted.widgetCount, 2, 'the repeated relic mounts twice');
          equal(
            host.querySelectorAll('[data-relic-binding="fixture"][data-relic-preview="true"]').length,
            2,
            'each mounted relic instance carries its own fixture preview frame',
          );
          equal(
            host.querySelectorAll('[data-relic-preview-badge="true"]').length,
            2,
            'each mounted relic instance shows its own preview badge',
          );
          equal(
            host.querySelectorAll('[data-relic="WorkRequestReducerBoard"]').length,
            2,
            'both instances render the real relic',
          );
          equal(relicRootCount(), 2, 'two independent React roots exist for two instances');
          mounted.destroy();
          equal(host.childElementCount, 0, 'teardown removes both preview instances');
          equal(relicRootCount(), 0, 'both roots are disposed');
          host.remove();
        }
        equal(hostFetchCalls, 0, 'host previews make no feed request');
        logs.push('relics dom: repeated host instances are independent fixture previews with no feed activity');

        // ── Incoming wiring: mounted relics react to wired payloads. ──
        {
          const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
          let model = seedBuilderSurface();
          for (const relicId of RELIC_WIDGET_IDS) {
            model = placeRelic(model, relicId, 'main', palette);
          }
          const spec = compileBuilderSurface(model).viewSpec;
          const edges: WireEdge[] = [
            {
              fromRoleId: 'role-relic-wr-reducer-board',
              fromPort: 'selection',
              toRoleId: 'role-relic-hierarchy-navigator',
              toPort: 'filter',
            },
            {
              fromRoleId: 'role-relic-wr-reducer-board',
              fromPort: 'selection',
              toRoleId: 'role-relic-gestalt-pressure-tables',
              toPort: 'filter',
            },
            {
              fromRoleId: 'role-relic-wr-reducer-board',
              fromPort: 'selection',
              toRoleId: 'role-relic-aggregate-platform-visualizer',
              toPort: 'filter',
            },
            {
              fromRoleId: 'role-relic-wr-reducer-board',
              fromPort: 'selection',
              toRoleId: 'role-relic-scd4-document-inspector',
              toPort: 'document',
            },
            {
              fromRoleId: 'role-relic-hierarchy-navigator',
              fromPort: 'selection',
              toRoleId: 'role-relic-wr-reducer-board',
              toPort: 'filter',
            },
          ];
          const host = document.createElement('div');
          document.body.appendChild(host);
          const mounted = mountBuilderSurfaceView(spec, host, { edges });
          await settleHost();
          equal(mounted.wiring.edges().length, edges.length, 'all five target edges hydrate');
          equal(
            host.querySelector('[data-relic="WorkRequestReducerBoard"]')?.getAttribute('data-selection'),
            'none',
            'reducer board starts with no selection',
          );

          const findWidgetElement = (roleId: string): HTMLElement => {
            const widget = spec.widgets.find((candidate) => candidate.role === roleId);
            ok(widget !== undefined, `compiled widget exists for ${roleId}`);
            const element = Array.from(host.querySelectorAll('.runtime-widget-container')).find(
              (node) => node.getAttribute('data-widget-id') === widget!.id,
            ) as HTMLElement | undefined;
            ok(element !== undefined, `mounted widget element exists for ${roleId}`);
            return element!;
          };
          const customEvent = (detail: unknown): Event =>
            new (
              window as unknown as {
                CustomEvent: new (type: string, init: { detail: unknown; bubbles?: boolean }) => Event;
              }
            ).CustomEvent('widget-event', { detail, bubbles: true });
          const dispatchFromWrBoard = (payload: Record<string, unknown>): void => {
            findWidgetElement('role-relic-wr-reducer-board').dispatchEvent(
              customEvent({ type: 'selection', payload, source: 'role-relic-wr-reducer-board' }),
            );
          };

          // Outgoing DOM widget-event -> wiring.publish -> registered target input.
          dispatchFromWrBoard({ selection: 'sys-1' });
          await settleHost();
          equal(
            host.querySelector('[data-relic="hierarchy-navigator"] [data-node-id="sys-1"]')?.getAttribute('data-selected'),
            'true',
            'wired selection updates the hierarchy navigator',
          );
          // Payloads that do not match a target's contract are no-ops.
          dispatchFromWrBoard({ id: 'sys-2' });
          await settleHost();
          equal(
            host.querySelector('[data-relic="hierarchy-navigator"] [data-node-id="sys-1"]')?.getAttribute('data-selected'),
            'true',
            'invalid payload leaves the previous selection intact',
          );

          dispatchFromWrBoard({ selection: { source: 'jenkins', id: 'job-1' } });
          await settleHost();
          equal(
            host.querySelector('[data-relic="GestaltPressureTables"]')?.getAttribute('data-selection'),
            'jenkins:job-1',
            'wired selection updates the pressure tables',
          );
          equal(
            host.querySelector('[data-job-id="job-1"]')?.getAttribute('data-selected'),
            'true',
            'the selected pressure job is marked in the DOM',
          );

          dispatchFromWrBoard({ selection: { kind: 'system', id: 'sys-1' } });
          await settleHost();
          equal(
            host
              .querySelector('[data-relic="AggregatePlatformVisualizer"] [data-domain="system"] tr[data-row-id="sys-1"]')
              ?.getAttribute('data-selected'),
            'true',
            'wired selection updates the aggregate visualizer',
          );

          const wiredDocument = {
            system: { id: 'doc-1', name: 'Doc One' },
            tabs: [{ id: 'readme', content: 'wired readme', source: 'disk' }],
            artifacts: [],
          };
          dispatchFromWrBoard({ document: wiredDocument });
          await settleHost();
          ok(
            host.querySelector('[data-relic="Scd4DocumentInspector"] [data-system-id="doc-1"]') !== null,
            'wired document updates the system document inspector',
          );
          dispatchFromWrBoard({ activeTabId: 'readme' });
          await settleHost();
          equal(
            host.querySelector('[data-relic="Scd4DocumentInspector"] [data-tab-id="readme"]')?.getAttribute('data-active'),
            'true',
            'wired activeTabId updates the active inspector tab',
          );
          dispatchFromWrBoard({ activeTabId: 'not-a-tab' });
          await settleHost();
          equal(
            host.querySelector('[data-relic="Scd4DocumentInspector"] [data-tab-id="readme"]')?.getAttribute('data-active'),
            'true',
            'an invalid activeTabId is a no-op',
          );

          // The reverse edge updates the reducer board via direct publish.
          equal(
            mounted.wiring.publish('role-relic-hierarchy-navigator', 'selection', { selection: 'wr-3' }),
            1,
            'publishing from the hierarchy navigator delivers to the reducer board',
          );
          await settleHost();
          equal(
            host.querySelector('[data-relic="WorkRequestReducerBoard"]')?.getAttribute('data-selection'),
            'wr-3',
            'wired selection updates the reducer board',
          );
          equal(
            host.querySelector('[data-request-id="wr-3"]')?.getAttribute('data-selected'),
            'true',
            'the selected work request is marked in the DOM',
          );

          // { clear: true } resets the wired props on every target.
          dispatchFromWrBoard({ clear: true });
          await settleHost();
          equal(
            host.querySelector('[data-relic="hierarchy-navigator"] [data-node-id="sys-1"]')?.getAttribute('data-selected'),
            'false',
            'clear resets the hierarchy selection',
          );
          equal(
            host.querySelector('[data-relic="GestaltPressureTables"]')?.getAttribute('data-selection'),
            'none',
            'clear resets the pressure selection',
          );
          equal(
            host
              .querySelector('[data-relic="AggregatePlatformVisualizer"] [data-domain="system"] tr[data-row-id="sys-1"]')
              ?.getAttribute('data-selected'),
            'false',
            'clear resets the aggregate selection',
          );
          equal(
            host.querySelector('[data-relic="Scd4DocumentInspector"]')?.getAttribute('data-system-absent'),
            'true',
            'clear resets the inspector document',
          );

          // Disconnect stops delivery; reconnect resumes the same target input.
          const reverseEdge = edges[4]!;
          ok(mounted.wiring.disconnect(wireEdgeId(reverseEdge)), 'the reverse edge disconnects');
          equal(
            mounted.wiring.publish('role-relic-hierarchy-navigator', 'selection', { selection: 'wr-1' }),
            0,
            'a disconnected edge delivers nothing',
          );
          await settleHost();
          equal(
            host.querySelector('[data-relic="WorkRequestReducerBoard"]')?.getAttribute('data-selection'),
            'wr-3',
            'the disconnected target keeps its last selection',
          );
          mounted.wiring.connect(model, reverseEdge);
          equal(
            mounted.wiring.publish('role-relic-hierarchy-navigator', 'selection', { selection: 'wr-1' }),
            1,
            'a reconnected edge delivers again',
          );
          await settleHost();
          equal(
            host.querySelector('[data-relic="WorkRequestReducerBoard"]')?.getAttribute('data-selection'),
            'wr-1',
            'the reconnected target reacts again',
          );

          mounted.destroy();
          equal(host.childElementCount, 0, 'the wired mount tears down cleanly');
          host.remove();

          // Remount starts fresh and registers its target input again.
          const remountHost = document.createElement('div');
          document.body.appendChild(remountHost);
          const remounted = mountBuilderSurfaceView(spec, remountHost, { edges: [reverseEdge] });
          await settleHost();
          equal(
            remountHost.querySelector('[data-relic="WorkRequestReducerBoard"]')?.getAttribute('data-selection'),
            'none',
            'remount starts with fresh controlled state',
          );
          equal(
            remounted.wiring.publish('role-relic-hierarchy-navigator', 'selection', { selection: 'wr-2' }),
            1,
            'the remounted wiring delivers once',
          );
          await settleHost();
          equal(
            remountHost.querySelector('[data-relic="WorkRequestReducerBoard"]')?.getAttribute('data-selection'),
            'wr-2',
            'the remounted target reacts again',
          );
          equal(remounted.wiring.deliveries().length, 1, 'the remount starts with fresh delivery history');
          remounted.destroy();
          remountHost.remove();
          logs.push(
            'relics wiring: all five relics react to incoming wired payloads, reject invalid payloads, clear, and clean up on disconnect/remount',
          );
        }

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
      } finally {
        globalThis.fetch = originalFetch;
      }
    }
  });

  clearHostWidgets();
  return { allPassed: true, logs };
}
