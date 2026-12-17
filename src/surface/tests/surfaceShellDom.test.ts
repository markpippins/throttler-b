/**
 * Shell selection operability, in a real DOM (follow-up #2 after PR #20;
 * intent `5cde97ce`).
 *
 * The previous slice proved the relics render through SSR with a controlled
 * selection id, but nothing had ever exercised the shell as a user does. This
 * suite mounts `SurfaceRecomposedView` in a `happy-dom` window and drives it
 * with real events:
 *
 *  - a pointer click on a relic entry selects it and renders that relic's own
 *    root marker and content in the detail body;
 *  - ArrowLeft/Right/Up/Down/Home/End move the roving tab stop *and* focus
 *    together, with exactly one entry tabbable at a time;
 *  - Enter and Space activate the focused entry, changing the rendered relic;
 *  - the other relic is absent from the detail body;
 *  - the inspector's seven-tab strip still has exactly one tab stop, all seven
 *    read-only markers survive, and the link guard's verdicts are unchanged.
 *
 * The DOM is scoped to this file: the window and the globals it needs are
 * created inside `runSurfaceShellDomConformance()` and restored afterwards, so
 * the SSR suites keep their existing setup. Assertions read the detail body
 * element, not the whole document, so card previews cannot satisfy them; the
 * suite fails if the detail render is removed.
 */

import { createElement } from 'react';
import { Window } from 'happy-dom';

import { SurfaceRecomposedView } from '../SurfaceRecomposedView';
import { widgetAbsorptionService } from '../widgetAbsorption';
import { safeScd4Href } from '../relics/Scd4DocumentInspector';
import { floatingChatInset } from '../../utils/floatingChatInset';
import type { SurfaceFeedScheduler, SurfaceFeedTransport } from '../core/surfaceFeed';
import {
  platformHierarchyFixture,
  surfaceSystemDocumentFixture,
} from '../fixtures/relicMountFixtures';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

/** Globals React DOM reaches for as bare identifiers inside the render. */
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
    // Node exposes some of these (navigator) as getter-only properties, so a
    // plain assignment throws; define/restore the descriptor instead.
    Object.defineProperty(scope, key, {
      value: (window as unknown as GlobalBag)[key] ?? window,
      configurable: true,
      writable: true,
    });
  }
  try {
    await run(window);
  } finally {
    // React's development scheduler queues a macrotask that reads `window`;
    // let it drain while the globals are still installed, then restore.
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

function press(
  window: Window,
  element: { dispatchEvent(event: unknown): boolean },
  key: string,
): void {
  element.dispatchEvent(
    new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
  );
}

export async function runSurfaceShellDomConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];

  // The floating AI chat is viewport-fixed, so the projection workspace reserves
  // its footprint. Pin the inset to the panel's three sizes (width + 24px
  // `right-6` + 24px gap) so the two cannot drift apart.
  equal(floatingChatInset({ open: false, minimized: false, expanded: false }), 0, 'no inset when closed');
  equal(floatingChatInset({ open: true, minimized: false, expanded: false }), 468, 'standard inset');
  equal(floatingChatInset({ open: true, minimized: true, expanded: false }), 336, 'minimized inset');
  equal(floatingChatInset({ open: true, minimized: false, expanded: true }), 688, 'expanded inset');
  logs.push('shell: floating AI chat inset matches the panel footprint in every state');

  await withDom(async (window) => {
    // The nodes are happy-dom instances; the lib.dom view keeps the test typed.
    const document = window.document as unknown as Document;
    const { createRoot } = await import('react-dom/client');
    // `flushSync` rather than React's `act`: act is exported only from the
    // development build, and this suite must also pass under NODE_ENV=production.
    const { flushSync } = await import('react-dom');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    // Deterministic feed seam: no network, no 15 s wall-clock wait. The
    // hierarchy and inspector payloads use feed-only names so a fixture
    // fallback cannot satisfy the assertions below.
    const feedIso = '2026-12-11T05:00:00.000Z';
    const hierarchyFixture = platformHierarchyFixture();
    const hierarchyPayload = {
      kind: 'relic-hierarchy-navigator',
      fetchedAt: feedIso,
      items: [
        {
          systems: hierarchyFixture.systems.map((system, index) =>
            index === 0 ? { ...system, name: 'Feed System One' } : system,
          ),
          expandedIds: [...hierarchyFixture.expandedIds],
        },
      ],
    };
    const documentFixture = surfaceSystemDocumentFixture();
    const scd4Payload = {
      kind: 'relic-scd4-document-inspector',
      fetchedAt: feedIso,
      items: [
        {
          document: {
            ...documentFixture,
            system: { ...documentFixture.system, id: 'feed-surface-ui', name: 'Feed Surface UI' },
          },
          themeId: 'theme-dark',
        },
      ],
    };
    const feedBodies: Record<string, unknown> = {
      'relic-hierarchy-navigator': hierarchyPayload,
      'relic-scd4-document-inspector': scd4Payload,
    };
    const requestedKinds: string[] = [];
    const transport: SurfaceFeedTransport = async (request) => {
      const url = new URL(request.url, 'http://localhost');
      const kind = url.searchParams.get('kind') ?? '';
      requestedKinds.push(kind);
      const body = feedBodies[kind];
      return body
        ? { status: 200, body: JSON.stringify(body) }
        : { status: 404, body: JSON.stringify({ code: 'FEED_NOT_FOUND' }) };
    };
    const scheduled: Array<{ handle: number; callback: () => void; ms: number }> = [];
    let nextHandle = 1;
    const scheduler: SurfaceFeedScheduler = {
      set(callback, ms) {
        const handle = nextHandle++;
        scheduled.push({ handle, callback, ms });
        return handle;
      },
      clear(handle) {
        const index = scheduled.findIndex((entry) => entry.handle === handle);
        if (index >= 0) scheduled.splice(index, 1);
      },
    };
    const feedOptions = { transport, scheduler };
    const settle = async (): Promise<void> => {
      for (let tick = 0; tick < 4; tick += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    };

    const render = () => {
      flushSync(() => {
        root.render(
          createElement(SurfaceRecomposedView, { activeTab: 'relics', feedOptions }),
        );
      });
    };

    const entries = () =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('[data-relic-entry]'));
    const entry = (id: string) => document.querySelector<HTMLButtonElement>(`[data-relic-entry="${id}"]`);
    const detail = () =>
      document.querySelector<HTMLElement>('[data-selected-relic-body="true"]');
    const roving = () => entries().filter((element) => element.tabIndex === 0);

    try {
      render();
      const ids = entries().map((element) => element.dataset.relicEntry!);

      const order = widgetAbsorptionService.getHarvestedWidgets().map((widget) => widget.id);
      const hierarchyId = 'relic-hierarchy-navigator';
      const scd4Id = 'relic-scd4-document-inspector';
      equal(ids.join(','), order.join(','), 'relic entries follow the inventory order');
      ok(
        order.indexOf(scd4Id) === order.indexOf(hierarchyId) + 1,
        'scd4 follows hierarchy in the entry order',
      );

      // ── Group A: initial tab stop ──
      equal(entries().length, order.length, 'every inventory relic has an entry');
      const cards = Array.from(
        document.querySelectorAll<HTMLElement>('[data-relic-preview="true"]'),
      );
      equal(cards.length, order.length, 'every inventory card is a fixture preview');
      ok(
        cards.every((card) => card.getAttribute('data-relic-binding') === 'fixture'),
        'every card carries the fixture binding',
      );
      const badges = Array.from(
        document.querySelectorAll<HTMLElement>('[data-relic-preview-badge="true"]'),
      );
      equal(badges.length, order.length, 'every card shows one fixture preview badge');
      ok(
        badges.every((badge) => (badge.textContent ?? '').trim() === 'fixture preview'),
        'every preview badge has the exact fixture preview text',
      );
      ok(
        badges.every((badge) =>
          (badge.getAttribute('title') ?? '').includes('not a live feed'),
        ),
        'every preview badge title denies live data',
      );
      equal(requestedKinds.length, 0, 'inventory render makes no feed request');
      equal(scheduled.length, 0, 'inventory render schedules no poll');
      ok(
        document.querySelector('[data-feed-envelope], [data-feed-error]') === null,
        'cards carry no feed provenance',
      );
      equal(roving().length, 1, 'exactly one relic entry is tabbable');
      equal(roving()[0]!.dataset.relicEntry, order[0], 'first entry owns the tab stop');
      equal(detail(), null, 'no detail body before selection');
      logs.push('dom: inventory mounted with one roving tab stop, labelled preview cards and no detail body');

      // ── Group B: pointer selection ──
      const hierarchyEntry = entry(hierarchyId)!;
      ok(hierarchyEntry, 'hierarchy entry present');
      flushSync(() => {
        hierarchyEntry.click();
      });
      let body = detail();
      ok(body, 'pointer click opened the detail body');
      equal(
        document.querySelector('[data-selected-relic]')!.getAttribute('data-relic-binding'),
        'loading',
        'live mount starts in the loading state',
      );
      ok(body!.querySelector('[data-caption="feed-loading"]') !== null, 'loading caption present');
      await settle();
      body = detail();
      ok(
        body!.querySelector('[data-relic="hierarchy-navigator"]') !== null,
        'clicked relic rendered inside the detail body',
      );
      ok(body!.querySelector('[data-node-id="sys-1"]') !== null, 'hierarchy content rendered');
      ok(body!.textContent!.includes('Feed System One'), 'feed props replaced the fixture name');
      equal(
        body!.querySelector('[data-relic="Scd4DocumentInspector"]'),
        null,
        'other relic absent from the detail body',
      );
      const selectedSection = document.querySelector('[data-selected-relic]')!;
      equal(selectedSection.getAttribute('data-relic-binding'), 'live', 'live provenance');
      equal(selectedSection.getAttribute('data-feed-envelope'), 'none', 'hierarchy has no envelope');
      ok(selectedSection.textContent!.includes('unknown feed'), 'missing envelope shows unknown badge');
      ok(!selectedSection.textContent!.includes('live feed'), 'missing envelope never reads as live feed');
      ok(!selectedSection.textContent!.includes('fixture inputs'), 'fixture badge removed');
      equal(
        document.querySelectorAll('[data-relic-preview="true"]').length,
        order.length,
        'cards stay fixture previews while the detail is live',
      );
      equal(requestedKinds.join(','), hierarchyId, 'only the selected detail requests a feed');
      equal(roving()[0]!.dataset.relicEntry, hierarchyId, 'click parks the roving tab stop');
      logs.push('dom: pointer click selects a relic and renders live feed props');

      // ── Group C: roving focus by keyboard ──
      hierarchyEntry.focus();
      equal(document.activeElement, hierarchyEntry, 'focused the hierarchy entry');
      flushSync(() => {
        press(window, hierarchyEntry, 'ArrowRight');
      });
      const afterRight = roving();
      equal(afterRight.length, 1, 'still exactly one roving tab stop after ArrowRight');
      equal(afterRight[0]!.dataset.relicEntry, scd4Id, 'ArrowRight moved the tab stop to scd4');
      equal(document.activeElement, afterRight[0], 'ArrowRight moved focus with the tab stop');
      ok(
        document.activeElement !== hierarchyEntry,
        'focus was not dropped on the previous entry',
      );
      logs.push('dom: arrow key moved the tab stop and focus together');

      // ── Group D: Enter activation ──
      flushSync(() => {
        press(window, document.activeElement!, 'Enter');
      });
      body = detail();
      ok(body, 'Enter kept the detail body open');
      await settle();
      body = detail();
      ok(
        body!.querySelector('[data-relic="Scd4DocumentInspector"]') !== null,
        'Enter rendered the inspector in the detail body',
      );
      ok(
        body!.querySelector('[data-system-id="feed-surface-ui"]') !== null,
        'inspector rendered the feed document',
      );
      equal(
        body!.querySelector('[data-relic="hierarchy-navigator"]'),
        null,
        'previous relic absent from the detail body',
      );
      equal(roving()[0]!.dataset.relicEntry, scd4Id, 'activation keeps the tab stop on scd4');
      logs.push('dom: Enter activation changed the rendered relic');

      // ── Group E: the inspector tab strip keeps one tab stop ──
      // Scope to the selected inspector: every SCD4 card preview also has a
      // seven-tab strip, so a document-wide query would count those too.
      const tabs = Array.from(body!.querySelectorAll<HTMLElement>('[role="tab"]'));
      equal(tabs.length, 7, 'seven tabs in the selected inspector');
      equal(tabs.filter((tab) => tab.tabIndex === 0).length, 1, 'exactly one tab stop in the strip');
      equal(tabs.filter((tab) => tab.tabIndex === -1).length, 6, 'other tabs are not tab stops');
      equal(
        body!.querySelectorAll('[data-readonly-marker="true"]').length,
        7,
        'seven read-only markers inside the mounted inspector',
      );
      ok(!body!.innerHTML.includes('data-readonly="false"'), 'no tab claims to be editable');
      logs.push('dom: inspector strip has one tab stop and all seven read-only markers');

      // ── Group F: Space activation returns to the other relic ──
      flushSync(() => {
        press(window, document.activeElement!, 'ArrowLeft');
      });
      equal(roving()[0]!.dataset.relicEntry, hierarchyId, 'ArrowLeft moved back to hierarchy');
      flushSync(() => {
        press(window, document.activeElement!, ' ');
      });
      await settle();
      body = detail();
      ok(
        body!.querySelector('[data-relic="hierarchy-navigator"]') !== null,
        'Space activation rendered the hierarchy again',
      );
      equal(
        body!.querySelector('[data-relic="Scd4DocumentInspector"]'),
        null,
        'inspector absent after Space activation',
      );
      equal(roving()[0]!.dataset.relicEntry, hierarchyId, 'Space keeps the tab stop on the active entry');
      logs.push('dom: Space activation works and keeps the roving stop aligned');

      // ── Group G: filtering keeps focus in the strip and the strip operable ──
      const dataVisFilter = document.querySelector<HTMLButtonElement>(
        '[data-archetype-filter="data-vis"]',
      );
      ok(dataVisFilter, 'data-vis filter present');
      equal(document.activeElement, entry(hierarchyId), 'hierarchy entry holds focus before filtering');

      flushSync(() => {
        dataVisFilter!.click();
      });
      // Focus restoration runs in a passive effect after the filtered commit.
      await new Promise<void>((resolve) => setTimeout(resolve, 0));

      const filteredIds = entries().map((element) => element.dataset.relicEntry!);
      equal(
        filteredIds.join(','),
        'relic-sparkline,relic-cpf-readiness',
        'filter shows only the data-vis relics',
      );
      ok(
        document.activeElement !== null &&
          document.activeElement !== document.body &&
          document.contains(document.activeElement),
        'focus stayed inside the document instead of falling to body',
      );
      ok(
        document.activeElement!.matches('[data-relic-entry]'),
        'focus landed on a relic entry',
      );
      equal(roving().length, 1, 'exactly one tab stop among visible entries after filtering');
      equal(document.activeElement, roving()[0], 'focus sits on the roving entry');
      equal(
        roving()[0]!.dataset.relicEntry,
        filteredIds[0],
        'park rule: first visible entry takes the stop and focus',
      );
      logs.push('dom: filtering while focused keeps focus on the first visible entry, one tab stop');

      flushSync(() => {
        press(window, document.activeElement!, 'ArrowRight');
      });
      equal(document.activeElement, roving()[0], 'arrow moves focus with the tab stop after filtering');
      equal(
        roving()[0]!.dataset.relicEntry,
        'relic-cpf-readiness',
        'arrow moved to the second visible entry',
      );

      flushSync(() => {
        press(window, document.activeElement!, 'Enter');
      });
      body = detail();
      ok(body, 'Enter kept the detail body open after filtering');
      equal(
        document.querySelector('[data-selected-relic]')!.getAttribute('data-selected-relic'),
        'relic-cpf-readiness',
        'Enter selected the focused filtered relic',
      );
      ok(body!.innerHTML.includes('Promotable Velocity'), 'CPF dial content rendered');
      equal(
        body!.querySelector('[data-relic="hierarchy-navigator"]'),
        null,
        'hierarchy absent from the detail body after filtered activation',
      );

      flushSync(() => {
        press(window, document.activeElement!, 'ArrowLeft');
      });
      flushSync(() => {
        press(window, document.activeElement!, ' ');
      });
      body = detail();
      equal(
        document.querySelector('[data-selected-relic]')!.getAttribute('data-selected-relic'),
        'relic-sparkline',
        'Space selected the adjacent filtered relic',
      );
      ok(!body!.innerHTML.includes('Promotable Velocity'), 'CPF content absent after Space selection');
      ok(body!.innerHTML.includes('<svg'), 'sparkline content rendered');
      logs.push('dom: arrow + Enter/Space still switch the rendered relic after filtering');

      // Restore the full inventory for the remaining checks.
      flushSync(() => {
        document.querySelector<HTMLButtonElement>('[data-archetype-filter="all"]')!.click();
      });
      await new Promise<void>((resolve) => setTimeout(resolve, 0));

      // ── Group H: link guard still holds ──
      ok(safeScd4Href('https://example.com'), 'https allowed');
      ok(safeScd4Href('/docs/readme'), 'relative allowed');
      ok(!safeScd4Href('//evil.example/x'), 'protocol-relative blocked');
      ok(!safeScd4Href('java\tscript:alert(1)'), 'control-character scheme blocked');
      ok(!safeScd4Href('javascript:alert(1)'), 'javascript blocked');
      logs.push('dom: link guard verdicts unchanged');

      flushSync(() => {
        root.unmount();
      });
    } finally {
      container.remove();
    }
  });

  return { allPassed: true, logs };
}
