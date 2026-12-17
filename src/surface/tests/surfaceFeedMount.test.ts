/**
 * Surface feed mounts — the five live clients bound to the selected ruled relic.
 *
 * Proven here:
 *  - server rendering runs no effect: it shows the loading state and makes no
 *    request (global fetch is replaced with a throwing stub for the whole suite);
 *  - each of the five kinds renders its own relic from feed props, not from
 *    `defaultProps`, and the dev payloads keep their truthful `demo` envelope;
 *  - an empty `items: []` is a live success with the relic's own empty state;
 *  - a refusal renders the coded error, never a relic and never fixture props,
 *    and stops polling;
 *  - polling replaces the whole payload, and unmount/selection change stops and
 *    aborts the old request so a late response cannot cross kinds;
 *  - production HTML and 404 responses become coded refusals.
 *
 * Every transport and scheduler is injected, so the suite never touches the
 * network and never waits 15 s.
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Window } from 'happy-dom';

import { SurfaceRecomposedView } from '../SurfaceRecomposedView';
import { widgetAbsorptionService } from '../widgetAbsorption';
import {
  SurfaceFeedBinding,
  surfaceFeedBadge,
  surfaceFeedEnvelope,
  type SurfaceFeedMountOptions,
  type SurfaceFeedMountState,
} from '../components/RelicFeedMount';
import {
  SURFACE_FEED_KINDS,
  SURFACE_FEED_POLL_MS,
  type SurfaceFeedKind,
  type SurfaceFeedRequest,
  type SurfaceFeedResponse,
  type SurfaceFeedScheduler,
  type SurfaceFeedTransport,
} from '../core/surfaceFeed';
import { handleSurfaceFeedRequest } from '../dev/surfaceFeedDev';
import { platformHierarchyFixture } from '../fixtures/relicMountFixtures';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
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
      configurable: true,
      writable: true,
      value: (window as unknown as GlobalBag)[key],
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

async function settle(): Promise<void> {
  for (let tick = 0; tick < 4; tick += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

interface ManualScheduler {
  scheduler: SurfaceFeedScheduler;
  pending(): number;
  intervals(): number[];
  fire(): void;
}

function manualScheduler(): ManualScheduler {
  const entries: Array<{ handle: number; callback: () => void; ms: number }> = [];
  let nextHandle = 1;
  return {
    scheduler: {
      set(callback, ms) {
        const handle = nextHandle++;
        entries.push({ handle, callback, ms });
        return handle;
      },
      clear(handle) {
        const index = entries.findIndex((entry) => entry.handle === handle);
        if (index >= 0) entries.splice(index, 1);
      },
    },
    pending: () => entries.length,
    intervals: () => entries.map((entry) => entry.ms),
    fire() {
      const due = entries.splice(0, entries.length);
      for (const entry of due) entry.callback();
    },
  };
}

const ISO = '2026-12-11T05:00:00.000Z';

function envelope(kind: SurfaceFeedKind, items: unknown[]): unknown {
  return { kind, fetchedAt: ISO, items };
}

function response(kind: SurfaceFeedKind, items: unknown[]): SurfaceFeedResponse {
  return { status: 200, body: JSON.stringify(envelope(kind, items)) };
}

function kindOf(request: SurfaceFeedRequest): string {
  return new URL(request.url, 'http://localhost').searchParams.get('kind') ?? '';
}

function transportFor(
  handler: (kind: string) => SurfaceFeedResponse | Promise<SurfaceFeedResponse>,
): SurfaceFeedTransport {
  return async (request) => handler(kindOf(request));
}

function devPayload(kind: SurfaceFeedKind): SurfaceFeedResponse {
  const result = handleSurfaceFeedRequest(kind);
  return { status: result.status, body: JSON.stringify(result.body) };
}

function devItem(kind: SurfaceFeedKind): Record<string, unknown> {
  const parsed = JSON.parse(devPayload(kind).body) as { items: Record<string, unknown>[] };
  return parsed.items[0] ?? {};
}

const hierarchyFixture = platformHierarchyFixture();

function hierarchyItem(name: string): Record<string, unknown> {
  return {
    systems: hierarchyFixture.systems.map((system, index) =>
      index === 0 ? { ...system, name } : system,
    ),
    expandedIds: [...hierarchyFixture.expandedIds],
  };
}

function scd4Item(systemId: string, name: string): Record<string, unknown> {
  return {
    document: {
      system: { id: systemId, name },
      tabs: [{ id: 'readme', content: '# Feed Readme', source: 'default' }],
      artifacts: [],
    },
    themeId: 'theme-dark',
  };
}

const LIVE_CASES: Array<{
  kind: SurfaceFeedKind;
  item: Record<string, unknown>;
  marker: string;
  text: string;
  envelope: string;
}> = [
  {
    kind: 'relic-hierarchy-navigator',
    item: hierarchyItem('Feed Hierarchy One'),
    marker: '[data-relic="hierarchy-navigator"]',
    text: 'Feed Hierarchy One',
    envelope: 'none',
  },
  {
    kind: 'relic-wr-reducer-board',
    item: { ...devItem('relic-wr-reducer-board'), title: 'Feed WR Board' },
    marker: '[data-relic="WorkRequestReducerBoard"]',
    text: 'Feed WR Board',
    envelope: 'demo',
  },
  {
    kind: 'relic-gestalt-pressure-tables',
    item: { ...devItem('relic-gestalt-pressure-tables'), title: 'Feed Gestalt Title' },
    marker: '[data-relic="GestaltPressureTables"]',
    text: 'Feed Gestalt Title',
    envelope: 'demo',
  },
  {
    kind: 'relic-aggregate-platform-visualizer',
    item: { ...devItem('relic-aggregate-platform-visualizer'), title: 'Feed Aggregate Title' },
    marker: '[data-relic="AggregatePlatformVisualizer"]',
    text: 'Feed Aggregate Title',
    envelope: 'demo',
  },
  {
    kind: 'relic-scd4-document-inspector',
    item: scd4Item('feed-system', 'Feed System'),
    marker: '[data-relic="Scd4DocumentInspector"]',
    text: 'Feed System',
    envelope: 'none',
  },
];

function selectedBody(document: Document): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-selected-relic-body="true"]');
}

function selectedSection(document: Document): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-selected-relic]');
}

export async function runSurfaceFeedMountConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];
  const originalFetch = globalThis.fetch;
  let forbiddenFetchCalls = 0;
  globalThis.fetch = (() => {
    forbiddenFetchCalls += 1;
    throw new Error('network forbidden in the surface feed mount suite');
  }) as typeof fetch;

  try {
    // ── Group A: SSR is loading and makes no request ──
    {
      const markup = renderToStaticMarkup(
        createElement(SurfaceFeedBinding, {
          kind: 'relic-wr-reducer-board',
          children: (state) => createElement('span', { 'data-state': state.status }),
        }),
      );
      ok(markup.includes('data-state="loading"'), 'SSR binding is loading');
      const shell = renderToStaticMarkup(
        createElement(SurfaceRecomposedView, {
          activeTab: 'relics',
          selectedRelicId: 'relic-wr-reducer-board',
        }),
      );
      const detailStart = shell.indexOf('data-selected-relic="');
      const detailEnd = shell.indexOf('</section>', detailStart);
      const detail = shell.slice(detailStart, detailEnd < 0 ? undefined : detailEnd);
      ok(detail.includes('data-relic-binding="loading"'), 'SSR shell shows the loading binding');
      ok(detail.includes('data-caption="feed-loading"'), 'SSR shell shows the loading caption');
      ok(!detail.includes('fixture inputs'), 'SSR ruled detail has no fixture badge');
      logs.push('ssr: loading shell, no request, no fixture props');
    }

    // ── Group A2: cards and non-ruled detail issue zero feed requests ──
    {
      const scheduler = manualScheduler();
      const requested: string[] = [];
      const options: SurfaceFeedMountOptions = {
        transport: transportFor((kind) => {
          requested.push(kind);
          return response('relic-hierarchy-navigator', [hierarchyItem('Feed Hierarchy One')]);
        }),
        scheduler: scheduler.scheduler,
      };
      await withDom(async (window) => {
        const document = window.document as unknown as Document;
        const { createRoot } = await import('react-dom/client');
        const { flushSync } = await import('react-dom');
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        try {
          flushSync(() => {
            root.render(
              createElement(SurfaceRecomposedView, { activeTab: 'relics', feedOptions: options }),
            );
          });
          await settle();
          const cards = document.querySelectorAll('[data-relic-preview="true"]');
          const entries = document.querySelectorAll('[data-relic-entry]');
          equal(cards.length, entries.length, 'every inventory card is a fixture preview');
          equal(
            cards.length,
            widgetAbsorptionService.getHarvestedWidgets().length,
            'one preview card per harvested relic',
          );
          equal(
            document.querySelectorAll('[data-relic-preview-badge="true"]').length,
            entries.length,
            'every inventory card shows one preview badge',
          );
          for (const card of Array.from(cards)) {
            equal(card.getAttribute('data-relic-binding'), 'fixture', 'card binding is fixture');
          }
          equal(requested.length, 0, 'opening the inventory requests no feeds');
          equal(scheduler.pending(), 0, 'opening the inventory schedules no polls');
          equal(forbiddenFetchCalls, 0, 'opening the inventory makes no default fetch');

          const nonRuled = document.querySelector<HTMLButtonElement>(
            '[data-relic-entry="relic-sparkline"]',
          );
          ok(nonRuled, 'non-ruled entry present');
          flushSync(() => nonRuled!.click());
          await settle();
          const selected = document.querySelector('[data-selected-relic]');
          equal(selected?.getAttribute('data-relic-binding'), 'fixture', 'non-ruled detail is fixture');
          ok(!selected?.hasAttribute('data-relic-preview'), 'selected detail is not a card preview');
          equal(requested.length, 0, 'selecting a non-ruled relic requests no feed');
          equal(scheduler.pending(), 0, 'selecting a non-ruled relic schedules no poll');

          const ruled = document.querySelector<HTMLButtonElement>(
            '[data-relic-entry="relic-hierarchy-navigator"]',
          );
          ok(ruled, 'ruled entry present');
          flushSync(() => ruled!.click());
          await settle();
          equal(
            requested.join(','),
            'relic-hierarchy-navigator',
            'only the selected ruled detail requests a feed',
          );
          equal(scheduler.pending(), 1, 'one poll scheduled for the selected ruled detail');
          equal(scheduler.intervals()[0], SURFACE_FEED_POLL_MS, 'selected detail polls every 15 s');
          ok(
            selectedBody(document)!.querySelector('[data-relic="hierarchy-navigator"]') !== null,
            'selected detail is live',
          );
          equal(forbiddenFetchCalls, 0, 'no card or host path used the default fetch');
        } finally {
          flushSync(() => root.unmount());
          container.remove();
        }
      });
      equal(scheduler.pending(), 0, 'zero-request control clears its poll on unmount');
    }
    logs.push('scope: cards and non-ruled detail make zero feed requests; only the ruled detail starts one poll');

    // ── Group B: each kind renders from feed props, not defaultProps ──
    for (const testCase of LIVE_CASES) {
      const scheduler = manualScheduler();
      const options: SurfaceFeedMountOptions = {
        transport: transportFor(() => response(testCase.kind, [testCase.item])),
        scheduler: scheduler.scheduler,
      };
      await withDom(async (window) => {
        const document = window.document as unknown as Document;
        const { createRoot } = await import('react-dom/client');
        const { flushSync } = await import('react-dom');
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        try {
          flushSync(() => {
            root.render(
              createElement(SurfaceRecomposedView, {
                activeTab: 'relics',
                selectedRelicId: testCase.kind,
                feedOptions: options,
              }),
            );
          });
          let body = selectedBody(document);
          ok(body, `${testCase.kind}: detail body present`);
          equal(
            selectedSection(document)!.getAttribute('data-relic-binding'),
            'loading',
            `${testCase.kind}: starts loading`,
          );
          ok(!body!.querySelector(testCase.marker), `${testCase.kind}: no relic before the response`);

          await settle();
          body = selectedBody(document);
          const section = selectedSection(document)!;
          equal(section.getAttribute('data-relic-binding'), 'live', `${testCase.kind}: live binding`);
          equal(
            section.getAttribute('data-feed-envelope'),
            testCase.envelope,
            `${testCase.kind}: envelope is truthful`,
          );
          ok(body!.querySelector(testCase.marker) !== null, `${testCase.kind}: relic rendered`);
          ok(body!.textContent!.includes(testCase.text), `${testCase.kind}: feed props rendered`);
          ok(!section.textContent!.includes('fixture inputs'), `${testCase.kind}: no fixture badge`);
          equal(
            section.textContent!.includes('demo feed'),
            testCase.envelope === 'demo',
            `${testCase.kind}: demo badge only for demo payloads`,
          );
          equal(scheduler.pending(), 1, `${testCase.kind}: one poll scheduled`);
          equal(scheduler.intervals()[0], SURFACE_FEED_POLL_MS, `${testCase.kind}: 15 s poll`);
        } finally {
          flushSync(() => root.unmount());
          container.remove();
        }
      });
    }
    logs.push('live: all five kinds render feed props with truthful envelopes');

    // ── Group C: empty items is a live success with the relic's own empty state ──
    {
      const scheduler = manualScheduler();
      const options: SurfaceFeedMountOptions = {
        transport: transportFor((kind) => response(kind as SurfaceFeedKind, [])),
        scheduler: scheduler.scheduler,
      };
      await withDom(async (window) => {
        const document = window.document as unknown as Document;
        const { createRoot } = await import('react-dom/client');
        const { flushSync } = await import('react-dom');
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        try {
          flushSync(() => {
            root.render(
              createElement(SurfaceRecomposedView, {
                activeTab: 'relics',
                selectedRelicId: 'relic-scd4-document-inspector',
                feedOptions: options,
              }),
            );
          });
          await settle();
          const body = selectedBody(document)!;
          const section = selectedSection(document)!;
          equal(section.getAttribute('data-relic-binding'), 'live', 'empty scd4 is live');
          equal(section.getAttribute('data-feed-envelope'), 'none', 'empty scd4 has no envelope');
          ok(section.textContent!.includes('unknown feed'), 'missing envelope shows unknown feed badge');
          ok(!section.textContent!.includes('live feed'), 'missing envelope never reads as live feed');
          const badge = section.querySelector('span[title]') as HTMLElement | null;
          ok(badge !== null, 'empty scd4 badge element present');
          equal(badge!.getAttribute('title'), 'Unknown feed response', 'missing envelope tooltip says unknown');
          ok(body.textContent!.includes('Select a system to view its documentation.'), 'scd4 empty state');
          ok(!body.querySelector('[data-system-id]'), 'no document rendered for empty scd4');
          ok(!body.textContent!.includes('Recomposed Throttler toolspace'), 'no fixture Readme');
          ok(!section.textContent!.includes('fixture inputs'), 'no fixture badge on empty success');
          equal(scheduler.pending(), 1, 'empty success keeps polling');
        } finally {
          flushSync(() => root.unmount());
          container.remove();
        }
      });
    }
    {
      const scheduler = manualScheduler();
      const options: SurfaceFeedMountOptions = {
        transport: transportFor((kind) => response(kind as SurfaceFeedKind, [])),
        scheduler: scheduler.scheduler,
      };
      await withDom(async (window) => {
        const document = window.document as unknown as Document;
        const { createRoot } = await import('react-dom/client');
        const { flushSync } = await import('react-dom');
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        try {
          flushSync(() => {
            root.render(
              createElement(SurfaceRecomposedView, {
                activeTab: 'relics',
                selectedRelicId: 'relic-hierarchy-navigator',
                feedOptions: options,
              }),
            );
          });
          await settle();
          const body = selectedBody(document)!;
          equal(selectedSection(document)!.getAttribute('data-relic-binding'), 'live', 'empty hierarchy is live');
          ok(body.querySelector('[data-relic="hierarchy-navigator"]') !== null, 'empty hierarchy renders');
          ok(!body.querySelector('[data-node-id]'), 'empty hierarchy has no nodes');
          ok(!body.textContent!.includes(hierarchyFixture.systems[0]!.name), 'no fixture system name');
        } finally {
          flushSync(() => root.unmount());
          container.remove();
        }
      });
    }
    logs.push('empty: scd4 and hierarchy render their own empty states, never fixture data');

    // ── Group D: polling replaces the whole payload and unmount clears the timer ──
    {
      const scheduler = manualScheduler();
      let call = 0;
      const options: SurfaceFeedMountOptions = {
        transport: transportFor(() => {
          call += 1;
          return response('relic-wr-reducer-board', [
            {
              ...devItem('relic-wr-reducer-board'),
              title: call === 1 ? 'Feed First' : 'Feed Second',
            },
          ]);
        }),
        scheduler: scheduler.scheduler,
      };
      await withDom(async (window) => {
        const document = window.document as unknown as Document;
        const { createRoot } = await import('react-dom/client');
        const { flushSync } = await import('react-dom');
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        try {
          flushSync(() => {
            root.render(
              createElement(SurfaceRecomposedView, {
                activeTab: 'relics',
                selectedRelicId: 'relic-wr-reducer-board',
                feedOptions: options,
              }),
            );
          });
          await settle();
          ok(selectedBody(document)!.textContent!.includes('Feed First'), 'first payload applied');
          equal(scheduler.pending(), 1, 'one poll scheduled after the first response');
          scheduler.fire();
          await settle();
          ok(selectedBody(document)!.textContent!.includes('Feed Second'), 'second payload applied');
          ok(!selectedBody(document)!.textContent!.includes('Feed First'), 'payload replaced, not merged');
          equal(scheduler.pending(), 1, 'poll continues after a live response');
        } finally {
          flushSync(() => root.unmount());
          container.remove();
        }
      });
      equal(scheduler.pending(), 0, 'unmount clears the scheduled poll');
    }
    logs.push('polling: whole payload replaced per tick, unmount clears the timer');

    // ── Group E: refusal is coded, renders no relic, and stops polling ──
    for (const refusal of [
      { label: '404', response: { status: 404, body: '{"code":"FEED_NOT_FOUND"}' }, code: 'FEED_NOT_FOUND' },
      { label: 'HTML', response: { status: 200, body: '<!doctype html><html></html>' }, code: 'INVALID_PAYLOAD' },
      { label: 'network', response: undefined, code: 'NETWORK_ERROR' },
    ] as const) {
      const scheduler = manualScheduler();
      const options: SurfaceFeedMountOptions = {
        transport: transportFor(() => {
          if (refusal.response === undefined) throw new TypeError('offline');
          return refusal.response;
        }),
        scheduler: scheduler.scheduler,
      };
      await withDom(async (window) => {
        const document = window.document as unknown as Document;
        const { createRoot } = await import('react-dom/client');
        const { flushSync } = await import('react-dom');
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        try {
          flushSync(() => {
            root.render(
              createElement(SurfaceRecomposedView, {
                activeTab: 'relics',
                selectedRelicId: 'relic-wr-reducer-board',
                feedOptions: options,
              }),
            );
          });
          await settle();
          const body = selectedBody(document)!;
          const section = selectedSection(document)!;
          equal(section.getAttribute('data-relic-binding'), 'refusal', `${refusal.label}: refusal binding`);
          equal(section.getAttribute('data-feed-error'), refusal.code, `${refusal.label}: coded error`);
          ok(section.textContent!.includes(`refusal ${refusal.code}`), `${refusal.label}: badge names code`);
          ok(body.querySelector('[data-caption="feed-refusal"]') !== null, `${refusal.label}: refusal body`);
          ok(body.textContent!.includes(refusal.code), `${refusal.label}: code in body`);
          ok(!body.querySelector('[data-relic="WorkRequestReducerBoard"]'), `${refusal.label}: no relic`);
          ok(!section.textContent!.includes('fixture inputs'), `${refusal.label}: no fixture fallback`);
          equal(scheduler.pending(), 0, `${refusal.label}: polling stopped`);
        } finally {
          flushSync(() => root.unmount());
          container.remove();
        }
      });
    }
    logs.push('refusal: 404, HTML and network errors are coded, relic-free and stop polling');

    // ── Group F: selection change aborts the old request and a late response is ignored ──
    {
      const scheduler = manualScheduler();
      const pending: Array<{
        kind: string;
        request: SurfaceFeedRequest;
        resolve: (response: SurfaceFeedResponse) => void;
      }> = [];
      const transport: SurfaceFeedTransport = (request) =>
        new Promise<SurfaceFeedResponse>((resolve) => {
          pending.push({ kind: kindOf(request), request, resolve });
        });
      const options: SurfaceFeedMountOptions = { transport, scheduler: scheduler.scheduler };
      await withDom(async (window) => {
        const document = window.document as unknown as Document;
        const { createRoot } = await import('react-dom/client');
        const { flushSync } = await import('react-dom');
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        try {
          flushSync(() => {
            root.render(
              createElement(SurfaceRecomposedView, { activeTab: 'relics', feedOptions: options }),
            );
          });
          const hierarchyEntry = document.querySelector<HTMLButtonElement>(
            '[data-relic-entry="relic-hierarchy-navigator"]',
          )!;
          const scd4Entry = document.querySelector<HTMLButtonElement>(
            '[data-relic-entry="relic-scd4-document-inspector"]',
          )!;
          flushSync(() => hierarchyEntry.click());
          await settle();
          const first = pending.find((entry) => entry.kind === 'relic-hierarchy-navigator');
          ok(first, 'hierarchy request started');
          flushSync(() => scd4Entry.click());
          await settle();
          const second = pending.find((entry) => entry.kind === 'relic-scd4-document-inspector');
          ok(second, 'scd4 request started');
          ok(first!.request.signal?.aborted === true, 'old hierarchy request aborted');

          second!.resolve(response('relic-scd4-document-inspector', [scd4Item('feed-system', 'Feed System')]));
          await settle();
          ok(
            selectedBody(document)!.querySelector('[data-relic="Scd4DocumentInspector"]') !== null,
            'scd4 response applied',
          );

          first!.resolve(response('relic-hierarchy-navigator', [hierarchyItem('Late Hierarchy')]));
          await settle();
          const body = selectedBody(document)!;
          ok(body.querySelector('[data-relic="Scd4DocumentInspector"]') !== null, 'scd4 still rendered');
          ok(body.querySelector('[data-relic="hierarchy-navigator"]') === null, 'late hierarchy ignored');
          ok(!body.textContent!.includes('Late Hierarchy'), 'late hierarchy props not applied');

          flushSync(() => {
            root.render(
              createElement(SurfaceRecomposedView, {
                activeTab: 'relics',
                selectedRelicId: null,
                feedOptions: options,
              }),
            );
          });
          equal(selectedBody(document), null, 'clearing the selection unmounts the detail');
          equal(scheduler.pending(), 0, 'clearing the selection clears the poll');
        } finally {
          flushSync(() => root.unmount());
          container.remove();
        }
      });
    }
    logs.push('race: selection change aborts the old request and ignores its late response');

    // ── Group G: the dev payloads keep their demo envelope ──
    {
      for (const kind of SURFACE_FEED_KINDS) {
        const scheduler = manualScheduler();
        const options: SurfaceFeedMountOptions = {
          transport: transportFor((requested) => devPayload(requested as SurfaceFeedKind)),
          scheduler: scheduler.scheduler,
        };
        await withDom(async (window) => {
          const document = window.document as unknown as Document;
          const { createRoot } = await import('react-dom/client');
          const { flushSync } = await import('react-dom');
          const container = document.createElement('div');
          document.body.appendChild(container);
          const root = createRoot(container);
          try {
            flushSync(() => {
              root.render(
                createElement(SurfaceRecomposedView, {
                  activeTab: 'relics',
                  selectedRelicId: kind,
                  feedOptions: options,
                }),
              );
            });
            await settle();
            const section = selectedSection(document)!;
            equal(section.getAttribute('data-relic-binding'), 'live', `${kind}: dev binding is live`);
            equal(section.getAttribute('data-feed-envelope'), 'demo', `${kind}: dev envelope is demo`);
            ok(section.textContent!.includes('demo feed'), `${kind}: dev badge says demo`);
            ok(!section.textContent!.includes('live feed'), `${kind}: dev badge never says live`);
            const badge = section.querySelector('span[title]') as HTMLElement | null;
            ok(badge !== null, `${kind}: dev badge element present`);
            const title = badge!.getAttribute('title') ?? '';
            ok(!title.includes('live feed'), `${kind}: dev tooltip never says live feed`);
            ok(title.includes('Demo feed response'), `${kind}: dev tooltip names the demo feed`);
            ok(!section.textContent!.includes('fixture inputs'), `${kind}: dev has no fixture badge`);
          } finally {
            flushSync(() => root.unmount());
            container.remove();
          }
        });
      }
    }
    logs.push('dev: demo payloads are labelled demo, never live');

    // ── Group H: the badge helpers agree with the rendered states ──
    {
      const loading: SurfaceFeedMountState<'relic-wr-reducer-board'> = {
        status: 'loading',
        props: null,
        fetchedAt: null,
        error: null,
      };
      equal(surfaceFeedBadge(loading), 'loading feed', 'loading badge');
      equal(surfaceFeedEnvelope(loading), null, 'loading has no envelope');
      const live: SurfaceFeedMountState<'relic-wr-reducer-board'> = {
        status: 'live',
        props: { requests: [], selection: null, envelope: 'demo' },
        fetchedAt: ISO,
        error: null,
      };
      equal(surfaceFeedBadge(live), 'demo feed', 'demo badge');
      equal(surfaceFeedEnvelope(live), 'demo', 'demo envelope');
      const empty: SurfaceFeedMountState<'relic-hierarchy-navigator'> = {
        status: 'live',
        props: { systems: [], expandedIds: new Set<string>() },
        fetchedAt: ISO,
        error: null,
      };
      equal(surfaceFeedBadge(empty), 'unknown feed', 'unknown badge for absent envelope');
      equal(surfaceFeedEnvelope(empty), null, 'empty hierarchy has no envelope');
      const emptyBoard: SurfaceFeedMountState<'relic-wr-reducer-board'> = {
        status: 'live',
        props: { requests: [], selection: null },
        fetchedAt: ISO,
        error: null,
      };
      equal(surfaceFeedBadge(emptyBoard), 'unknown feed', 'empty board without envelope is unknown');
      const emptyPressure: SurfaceFeedMountState<'relic-gestalt-pressure-tables'> = {
        status: 'live',
        props: {
          pressure: { packages: [], services: [], jobs: [], projects: [] },
          selection: null,
          expandedId: null,
        },
        fetchedAt: ISO,
        error: null,
      };
      equal(surfaceFeedBadge(emptyPressure), 'unknown feed', 'empty pressure without envelope is unknown');
      const emptyAggregate: SurfaceFeedMountState<'relic-aggregate-platform-visualizer'> = {
        status: 'live',
        props: {
          domains: { systems: [], services: [], servers: [], deployments: [] },
          selection: null,
        },
        fetchedAt: ISO,
        error: null,
      };
      equal(surfaceFeedBadge(emptyAggregate), 'unknown feed', 'empty aggregate without envelope is unknown');
    }
    logs.push('badges: loading/live/demo/empty labels are truthful');

    // ── Group I: feed provenance reaches mount state and the viewer ──
    {
      const scheduler = manualScheduler();
      const states: SurfaceFeedMountState<SurfaceFeedKind>[] = [];
      const options: SurfaceFeedMountOptions = {
        transport: async () => ({
          status: 200,
          body: JSON.stringify({
            kind: 'relic-wr-reducer-board',
            fetchedAt: ISO,
            sourceServerId: 'feed-state-srv',
            runId: 'feed-state-run',
            digest: 'sha256:statemount',
            items: [],
          }),
        }),
        scheduler: scheduler.scheduler,
      };
      await withDom(async (window) => {
        const document = window.document as unknown as Document;
        const { createRoot } = await import('react-dom/client');
        const { flushSync } = await import('react-dom');
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        try {
          flushSync(() => {
            root.render(
              createElement(SurfaceFeedBinding, {
                kind: 'relic-wr-reducer-board',
                options,
                children: (state) => {
                  states.push(state);
                  return null;
                },
              }),
            );
          });
          await settle();
          const live = states.find((state) => state.status === 'live');
          ok(live, 'feed mount reaches live state');
          if (live && live.status === 'live') {
            equal(live.sourceServerId, 'feed-state-srv', 'mount state carries sourceServerId');
            equal(live.runId, 'feed-state-run', 'mount state carries runId');
            equal(live.digest, 'sha256:statemount', 'mount state carries digest');
          }
        } finally {
          flushSync(() => root.unmount());
          container.remove();
        }
      });
      logs.push('provenance: live mount state carries source, runId and digest');
    }

    // ── Group J: unified toolspace makes no hidden feed request ──
    {
      const scheduler = manualScheduler();
      const requestedKinds: string[] = [];
      const options: SurfaceFeedMountOptions = {
        transport: transportFor((kind) => {
          requestedKinds.push(kind);
          return response('relic-hierarchy-navigator', []);
        }),
        scheduler: scheduler.scheduler,
      };
      await withDom(async (window) => {
        const document = window.document as unknown as Document;
        const { createRoot } = await import('react-dom/client');
        const { flushSync } = await import('react-dom');
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        const clickButton = (text: string) => {
          const button = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
            (candidate) => (candidate.textContent ?? '').includes(text),
          );
          ok(button, `button ${text} present`);
          flushSync(() => button!.click());
        };
        try {
          flushSync(() => {
            root.render(createElement(SurfaceRecomposedView, { feedOptions: options }));
          });
          await settle();
          clickButton('AI Vocabulary Studio');
          await settle();
          equal(requestedKinds.length, 0, 'unified toolspace issues no feed request');
          const select = document.querySelector<HTMLSelectElement>(
            '[aria-label="Epistemic Envelope"]',
          );
          ok(select, 'viewer envelope select present in unified toolspace');
          const descriptor = Object.getOwnPropertyDescriptor(
            window.HTMLSelectElement.prototype,
            'value',
          );
          descriptor?.set?.call(select, 'live:complete');
          const ChangeEvent = window.Event as unknown as new (
            type: string,
            opts?: { bubbles: boolean },
          ) => Event;
          flushSync(() => select!.dispatchEvent(new ChangeEvent('change', { bubbles: true })));
          await settle();
          ok(
            document.querySelector('[data-testid="ungrounded-provenance"]') !== null,
            'viewer live without feed provenance shows ungrounded state',
          );
          equal(requestedKinds.length, 0, 'selecting live makes no hidden feed request');
        } finally {
          flushSync(() => root.unmount());
          container.remove();
        }
      });
      logs.push('unified: viewer live mode never starts a hidden feed');
    }

    // ── Group K: feed provenance flows into the viewer through explicit props ──
    {
      const scheduler = manualScheduler();
      const requestedKinds: string[] = [];
      const options: SurfaceFeedMountOptions = {
        transport: transportFor((kind) => {
          requestedKinds.push(kind);
          return {
            status: 200,
            body: JSON.stringify({
              kind,
              fetchedAt: ISO,
              sourceServerId: 'feed-provenance-srv',
              runId: 'feed-run-42',
              digest: 'sha256:feeddigest',
              items: [hierarchyItem('Feed Provenance One')],
            }),
          };
        }),
        scheduler: scheduler.scheduler,
      };
      await withDom(async (window) => {
        const document = window.document as unknown as Document;
        const { createRoot } = await import('react-dom/client');
        const { flushSync } = await import('react-dom');
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);
        const clickButton = (text: string) => {
          const button = Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(
            (candidate) => (candidate.textContent ?? '').includes(text),
          );
          ok(button, `button ${text} present`);
          flushSync(() => button!.click());
        };
        try {
          flushSync(() => {
            root.render(createElement(SurfaceRecomposedView, { feedOptions: options }));
          });
          await settle();
          clickButton('Relic Inventory');
          await settle();
          equal(requestedKinds.length, 0, 'relic inventory requests no feed before selection');
          const entry = document.querySelector<HTMLButtonElement>(
            '[data-relic-entry="relic-hierarchy-navigator"]',
          );
          ok(entry, 'hierarchy relic entry present');
          flushSync(() => entry!.click());
          await settle();
          equal(
            requestedKinds.join(','),
            'relic-hierarchy-navigator',
            'selected relic requests exactly its feed',
          );
          equal(
            selectedSection(document)!.getAttribute('data-relic-binding'),
            'live',
            'selected feed is live',
          );

          flushSync(() => {
            const unifiedTab = document.querySelector<HTMLButtonElement>('#tab-unified-toolspace');
            ok(unifiedTab, 'unified toolspace tab present');
            unifiedTab!.click();
          });
          await settle();
          clickButton('AI Vocabulary Studio');
          await settle();
          equal(requestedKinds.length, 1, 'unified toolspace makes no hidden feed request');
          const select = document.querySelector<HTMLSelectElement>(
            '[aria-label="Epistemic Envelope"]',
          );
          ok(select, 'viewer envelope select present');
          const descriptor = Object.getOwnPropertyDescriptor(
            window.HTMLSelectElement.prototype,
            'value',
          );
          descriptor?.set?.call(select, 'live:complete');
          const ChangeEvent = window.Event as unknown as new (
            type: string,
            opts?: { bubbles: boolean },
          ) => Event;
          flushSync(() => select!.dispatchEvent(new ChangeEvent('change', { bubbles: true })));
          await settle();
          const section = document.querySelector<HTMLElement>(
            '[data-testid="section-provenance-sec_aegis_authority"]',
          );
          ok(section, 'viewer renders section provenance from feed provenance');
          const sectionText = section!.textContent ?? '';
          ok(
            sectionText.includes('LIVE · source=feed-provenance-srv · runId=feed-run-42'),
            'viewer live section uses the feed source and runId',
          );
          ok(
            !sectionText.includes('anchor=unavailable'),
            'feed provenance replaces the unavailable anchor',
          );
          equal(requestedKinds.length, 1, 'viewer compile makes no additional feed request');
        } finally {
          flushSync(() => root.unmount());
          container.remove();
        }
      });
      logs.push('provenance: selected feed source, runId and digest reach the viewer captions');
    }

    equal(forbiddenFetchCalls, 0, 'no test path used the default fetch transport');
    // The five kinds are the only live mounts; this also pins the set.
    equal(SURFACE_FEED_KINDS.length, 5, 'five live kinds');
    return { allPassed: true, logs };
  } finally {
    globalThis.fetch = originalFetch;
  }
}
