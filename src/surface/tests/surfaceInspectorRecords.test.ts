/**
 * Inspector live provenance + saved records (follow-up 0684ec47, architect
 * ruling 95283cbc).
 *
 * Proven here:
 *  - the default entity, navigator, diagram, and aegis selections stay
 *    `demo` and provenance-free even while a live feed is active;
 *  - a generative-viewer selection becomes `live` with the real feed
 *    `sourceServerId`/`runId`/`digest` in typed fields, properties, and the
 *    Feed Provenance card (copy works), and partial provenance carries only
 *    the fields present;
 *  - a generative selection while the feed is not live stays `demo` with no
 *    provenance text;
 *  - a live entity keeps its envelope across parent re-renders (no
 *    retroactive mutation);
 *  - Save Inspector Record appears only with a selected entity, persists to
 *    `nexus.inspector.records.v1` with the documented document/record shape,
 *    appends a unique record on each click, and keeps demo vs live honest;
 *  - a storage write failure shows a coded error banner and never claims
 *    success; the module throws typed `InspectorStorageError`;
 *  - malformed stored documents are refused with a typed error and a missing
 *    key reads as an empty document.
 */

import { createElement } from 'react';
import { Window } from 'happy-dom';

import { SurfaceRecomposedView } from '../SurfaceRecomposedView';
import { UniversalContextInspector } from '../../components/inspector/UniversalContextInspector';
import {
  INSPECTOR_RECORDS_KIND,
  INSPECTOR_RECORDS_STORAGE_KEY,
  InspectorStorageError,
  readInspectorRecords,
  saveInspectorRecord,
  type InspectorRecordStorage,
} from '../core/surfaceInspectorRecords';
import type { SurfaceFeedMountOptions } from '../components/RelicFeedMount';
import type {
  SurfaceFeedKind,
  SurfaceFeedRequest,
  SurfaceFeedScheduler,
  SurfaceFeedTransport,
} from '../core/surfaceFeed';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

const ISO = '2026-12-16T08:00:00.000Z';

const DOM_GLOBALS = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'HTMLButtonElement',
  'HTMLInputElement',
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

async function withDom(run: (window: Window, copied: string[]) => Promise<void>): Promise<void> {
  const window = new Window({ url: 'http://localhost/' });
  const copied: string[] = [];
  Object.defineProperty(window.navigator, 'clipboard', {
    value: {
      writeText: async (text: string) => {
        copied.push(text);
      },
    },
    configurable: true,
  });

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
    await run(window, copied);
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

async function settle(ms = 0): Promise<void> {
  if (ms > 0) await new Promise<void>((resolve) => setTimeout(resolve, ms));
  for (let tick = 0; tick < 5; tick += 1) {
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}

function memoryStorage(): InspectorRecordStorage {
  const data = new Map<string, string>();
  return {
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

function responseBody(kind: SurfaceFeedKind, provenance: Record<string, string>): string {
  return JSON.stringify({
    kind,
    fetchedAt: ISO,
    ...provenance,
    items: [],
  });
}

function feedOptions(
  buildProvenance: () => Record<string, string> | null,
  status = 200,
): SurfaceFeedMountOptions {
  const scheduler: SurfaceFeedScheduler = {
    set: () => 1,
    clear: () => {},
  };
  const transport: SurfaceFeedTransport = async (request: SurfaceFeedRequest) => {
    const kind = new URL(request.url, 'http://localhost').searchParams.get('kind') ?? '';
    const provenance = buildProvenance();
    if (status !== 200 || provenance === null) {
      return {
        status: 503,
        body: JSON.stringify({ code: 'SERVICE_UNAVAILABLE', message: 'Feed down' }),
      };
    }
    return {
      status,
      body: responseBody(kind as SurfaceFeedKind, provenance),
    };
  };
  return { transport, scheduler };
}

function pendingFeedOptions(): SurfaceFeedMountOptions {
  const scheduler: SurfaceFeedScheduler = {
    set: () => 1,
    clear: () => {},
  };
  const transport: SurfaceFeedTransport = () =>
    new Promise<{ status: number; body: string }>(() => {});
  return { transport, scheduler };
}

function buttons(root: ParentNode): HTMLButtonElement[] {
  return Array.from(root.querySelectorAll<HTMLButtonElement>('button'));
}

function buttonContaining(root: ParentNode, text: string): HTMLButtonElement | undefined {
  return buttons(root).find((button) => (button.textContent ?? '').includes(text));
}

function exactTextDiv(root: ParentNode, text: string): HTMLElement | undefined {
  const matches = Array.from(root.querySelectorAll<HTMLElement>('div')).filter(
    (element) => (element.textContent ?? '').trim() === text,
  );
  return matches[matches.length - 1];
}

function dispatchMouseDown(window: Window, element: Element): void {
  element.dispatchEvent(
    new window.MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: 0,
      clientY: 0,
    }) as unknown as Event,
  );
}

function inspectorOf(container: ParentNode): HTMLElement {
  const inspector = container.querySelector<HTMLElement>(
    '[data-testid="universal-context-inspector"]',
  );
  ok(inspector, 'inspector is rendered');
  return inspector!;
}

function envelopeOf(container: ParentNode): string {
  const badge = inspectorOf(container).querySelector('[data-testid="inspector-envelope"]');
  ok(badge, 'inspector envelope badge is rendered');
  return (badge!.textContent ?? '').trim();
}

function savedDocument(window: Window): {
  kind: string;
  version: number;
  records: Array<Record<string, unknown>>;
} {
  const raw = window.localStorage.getItem(INSPECTOR_RECORDS_STORAGE_KEY);
  ok(raw !== null, 'saved records key exists in browser storage');
  return JSON.parse(raw!) as {
    kind: string;
    version: number;
    records: Array<Record<string, unknown>>;
  };
}

async function openLiveRelicAndViewer(
  window: Window,
  container: HTMLElement,
  root: ReturnType<typeof import('react-dom/client').createRoot>,
  options: SurfaceFeedMountOptions,
): Promise<void> {
  const { flushSync } = await import('react-dom');
  flushSync(() => {
    root.render(createElement(SurfaceRecomposedView, { feedOptions: options }));
  });
  await settle();
  const relicTab = buttonContaining(container, 'Relic Inventory');
  ok(relicTab, 'Relic Inventory tab present');
  flushSync(() => relicTab!.click());
  await settle();
  const entry = container.querySelector<HTMLButtonElement>(
    '[data-relic-entry="relic-hierarchy-navigator"]',
  );
  ok(entry, 'hierarchy relic entry present');
  flushSync(() => entry!.click());
  await settle(20);
  const unified = container.querySelector<HTMLButtonElement>('#tab-unified-toolspace');
  ok(unified, 'Unified toolspace tab present');
  flushSync(() => unified!.click());
  await settle();
  const generative = buttonContaining(container, 'AI Vocabulary Studio');
  ok(generative, 'AI Vocabulary Studio mode button present');
  flushSync(() => generative!.click());
  await settle();
}

export async function runSurfaceInspectorRecordsConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];

  // ── Module: read/save/validation/write failure ──
  {
    const empty = memoryStorage();
    const firstRead = readInspectorRecords(empty);
    equal(firstRead.kind, INSPECTOR_RECORDS_KIND, 'missing key returns the record kind');
    equal(firstRead.version, 1, 'missing key returns version 1');
    equal(firstRead.records.length, 0, 'missing key returns an empty list');
    logs.push('records: missing key reads as an empty document');

    const demo = saveInspectorRecord(
      empty,
      {
        name: 'GovernedDirector 2026-12-16T08:00:00.000Z',
        type: 'sol-concept',
        envelope: 'demo',
        properties: { Authority: 'PEB Governance Director' },
        provenance: { sourceServerId: 'must-not-leak', runId: 'must-not-leak' },
        feedKind: 'relic-hierarchy-navigator',
      },
      ISO,
    );
    equal(demo.envelope, 'demo', 'demo record keeps the demo envelope');
    equal(Object.keys(demo.provenance).length, 0, 'demo record carries no provenance');
    equal(demo.feedKind, null, 'demo record carries no live feed kind');
    equal(demo.version, 1, 'saved record version is 1');
    equal(demo.name, 'GovernedDirector 2026-12-16T08:00:00.000Z', 'saved record preserves supplied name');
    ok(!('lineageDigest' in demo), 'saved record omits absent lineageDigest');
    equal(demo.savedAt, ISO, 'saved record stores the supplied timestamp');
    ok(demo.id.startsWith('governeddirector-'), 'record id is a slug of the name');
    const storedAfterDemo = savedDocumentLike(empty);
    equal(storedAfterDemo.kind, INSPECTOR_RECORDS_KIND, 'stored document kind');
    equal(storedAfterDemo.version, 1, 'stored document version');
    equal(storedAfterDemo.records.length, 1, 'stored document carries the demo record');

    const live = saveInspectorRecord(
      empty,
      {
        name: 'GovernedDirector 2026-12-16T08:00:00.000Z',
        type: 'aegis-state',
        envelope: 'live',
        properties: { sourceServerId: 'feed-srv-1' },
        provenance: { sourceServerId: 'feed-srv-1' },
        lineageDigest: 'sha256:live-lineage-digest',
        feedKind: 'relic-hierarchy-navigator',
      },
      ISO,
    );
    equal(live.envelope, 'live', 'live record keeps the live envelope');
    equal(live.lineageDigest, 'sha256:live-lineage-digest', 'live record preserves supplied lineageDigest');
    equal(live.provenance.sourceServerId, 'feed-srv-1', 'live record carries its source id');
    equal(
      live.provenance.runId,
      undefined,
      'live record omits absent runId instead of fabricating one',
    );
    equal(
      live.provenance.digest,
      undefined,
      'live record omits absent digest instead of fabricating one',
    );
    equal(live.feedKind, 'relic-hierarchy-navigator', 'live record keeps the active feed kind');
    equal(live.id, `${demo.id}-2`, 'a second save of the same name gets a unique id suffix');
    const both = readInspectorRecords(empty);
    equal(both.records.length, 2, 'append-only save keeps the first record');
    equal(both.records[0]!.id, demo.id, 'first saved record is untouched');
    equal(both.records[0]!.properties.Authority, 'PEB Governance Director', 'first record intact');
    logs.push('records: demo/live saves are append-only with honest provenance');

    const neutered: InspectorRecordStorage = {
      getItem: () => null,
      setItem: () => {},
    };
    let writeFailure: unknown;
    try {
      saveInspectorRecord(
        neutered,
        {
          name: 'Dropped record',
          type: 'generic',
          envelope: 'demo',
          properties: {},
          provenance: {},
        },
        ISO,
      );
    } catch (error) {
      writeFailure = error;
    }
    ok(writeFailure instanceof InspectorStorageError, 'dropped write throws InspectorStorageError');
    equal(
      (writeFailure as InspectorStorageError).code,
      'STORAGE_WRITE_FAILED',
      'dropped write uses STORAGE_WRITE_FAILED',
    );

    const throwing: InspectorRecordStorage = {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
    };
    let throwingFailure: unknown;
    try {
      saveInspectorRecord(
        throwing,
        {
          name: 'Throwing record',
          type: 'generic',
          envelope: 'demo',
          properties: {},
          provenance: {},
        },
        ISO,
      );
    } catch (error) {
      throwingFailure = error;
    }
    ok(
      throwingFailure instanceof InspectorStorageError,
      'throwing storage throws InspectorStorageError',
    );
    equal(
      (throwingFailure as InspectorStorageError).code,
      'STORAGE_WRITE_FAILED',
      'throwing storage uses STORAGE_WRITE_FAILED',
    );
    logs.push('records: write failures are typed STORAGE_WRITE_FAILED');

    const malformedCases = [
      '{not json',
      JSON.stringify({ kind: INSPECTOR_RECORDS_KIND, version: 2, records: [] }),
      JSON.stringify({ kind: INSPECTOR_RECORDS_KIND, version: 1, records: 'nope' }),
      JSON.stringify({
        kind: INSPECTOR_RECORDS_KIND,
        version: 1,
        records: [
          {
            id: 'bad-demo',
            name: 'Bad demo',
            type: 'generic',
            envelope: 'demo',
            properties: {},
            provenance: { sourceServerId: 'should-not-exist' },
            savedAt: ISO,
            version: 1,
            feedKind: null,
          },
        ],
      }),
    ];
    for (const raw of malformedCases) {
      const storage: InspectorRecordStorage = {
        getItem: () => raw,
        setItem: () => {
          throw new Error('save must not run on a malformed document');
        },
      };
      let refusal: unknown;
      try {
        readInspectorRecords(storage);
      } catch (error) {
        refusal = error;
      }
      ok(refusal instanceof InspectorStorageError, 'malformed document throws typed refusal');
      equal(
        (refusal as InspectorStorageError).code,
        'INVALID_RECORDS',
        'malformed document uses INVALID_RECORDS',
      );
      let saveRefusal: unknown;
      try {
        saveInspectorRecord(
          storage,
          {
            name: 'Blocked',
            type: 'generic',
            envelope: 'demo',
            properties: {},
            provenance: {},
          },
          ISO,
        );
      } catch (error) {
        saveRefusal = error;
      }
      ok(saveRefusal instanceof InspectorStorageError, 'save refuses a malformed document');
      equal(
        (saveRefusal as InspectorStorageError).code,
        'INVALID_RECORDS',
        'save on malformed document uses INVALID_RECORDS',
      );
    }
    logs.push('records: malformed stored documents are refused, never discarded or overwritten');
  }

  await withDom(async (window, copied) => {
    const document = window.document as unknown as Document;
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');

    // ── DOM 1: initial entity + empty inspector state ──
    {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        flushSync(() => {
          root.render(createElement(SurfaceRecomposedView, {}));
        });
        await settle();
        const inspector = inspectorOf(container);
        equal(envelopeOf(container), 'demo', 'initial entity is demo');
        equal(
          inspector.querySelector('[data-testid="inspector-feed-provenance"]'),
          null,
          'initial entity renders no Feed Provenance card',
        );
        const text = inspector.textContent ?? '';
        ok(!text.includes('sourceServerId'), 'initial inspector has no sourceServerId property');
        ok(!text.includes('runId'), 'initial inspector has no runId property');
        ok(!text.includes('digest'), 'initial inspector has no digest property');
        ok(
          container.querySelector('[data-testid="inspector-save-record"]') !== null,
          'Save Record button is present when an entity is selected',
        );

        flushSync(() => {
          root.render(createElement(UniversalContextInspector, { entity: null }));
        });
        await settle();
        ok(
          container.querySelector('[data-testid="inspector-save-record"]') === null,
          'Save Record button is absent when no entity is selected',
        );
        logs.push('dom: initial entity stays demo; Save Record appears only with a selection');
      } finally {
        flushSync(() => root.unmount());
        container.remove();
      }
    }

    // ── DOM 2: live generative selection carries full provenance + saves ──
    {
      window.localStorage.clear();
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        await openLiveRelicAndViewer(
          window,
          container,
          root,
          feedOptions(() => ({
            sourceServerId: 'feed-srv-42',
            runId: 'feed-run-7',
            digest: 'sha256:livefeeddigest',
          })),
        );
        const node = container.querySelector('[data-node="true"]');
        ok(node, 'generative viewer renders a selectable entity node');
        flushSync(() => dispatchMouseDown(window, node!));
        await settle();

        const inspector = inspectorOf(container);
        equal(envelopeOf(container), 'live', 'live generative selection is live');
        const card = inspector.querySelector<HTMLElement>(
          '[data-testid="inspector-feed-provenance"]',
        );
        ok(card, 'Feed Provenance card renders for a live selection');
        const cardText = card!.textContent ?? '';
        ok(cardText.includes('feed-srv-42'), 'Feed Provenance card shows sourceServerId');
        ok(cardText.includes('feed-run-7'), 'Feed Provenance card shows runId');
        ok(cardText.includes('sha256:livefeeddigest'), 'Feed Provenance card shows digest');
        const propertiesText = inspector.textContent ?? '';
        ok(propertiesText.includes('sourceServerId'), 'properties list sourceServerId');
        ok(propertiesText.includes('runId'), 'properties list runId');
        ok(propertiesText.includes('digest'), 'properties list digest');

        const copyButtons = Array.from(card!.querySelectorAll<HTMLButtonElement>('button'));
        ok(copyButtons.length === 3, 'Feed Provenance card has a copy button for each field');
        copied.length = 0;
        flushSync(() => copyButtons[0]!.click());
        equal(copied[0], 'feed-srv-42', 'Feed Provenance copy copies sourceServerId');
        flushSync(() => copyButtons[1]!.click());
        equal(copied[1], 'feed-run-7', 'Feed Provenance copy copies runId');
        flushSync(() => copyButtons[2]!.click());
        equal(copied[2], 'sha256:livefeeddigest', 'Feed Provenance copy copies digest');

        const entityName = inspector.querySelector('h3')?.textContent?.trim() ?? '';
        ok(entityName.length > 0, 'inspector header shows the selected entity name');
        const saveButton = container.querySelector<HTMLButtonElement>(
          '[data-testid="inspector-save-record"]',
        );
        ok(saveButton, 'Save Record button present on live entity');
        equal(saveButton!.getAttribute('aria-label'), 'Save Inspector Record', 'save aria-label');
        flushSync(() => saveButton!.click());
        await settle();
        ok(
          container.querySelector('[data-testid="inspector-save-status"]') !== null,
          'saved status line renders after save',
        );
        const firstDoc = savedDocument(window);
        equal(firstDoc.kind, INSPECTOR_RECORDS_KIND, 'stored document kind');
        equal(firstDoc.version, 1, 'stored document version');
        equal(firstDoc.records.length, 1, 'one live record saved');
        const liveRecord = firstDoc.records[0]!;
        equal(liveRecord.envelope, 'live', 'live record keeps live envelope');
        equal(liveRecord.type, 'aegis-state', 'live record stores the entity type');
        equal(liveRecord.version, 1, 'live record version');
        equal(liveRecord.feedKind, 'relic-hierarchy-navigator', 'live record stores the feed kind');
        ok(
          typeof liveRecord.savedAt === 'string' && !Number.isNaN(Date.parse(String(liveRecord.savedAt))),
          'live record savedAt is an ISO timestamp',
        );
        equal(
          liveRecord.name,
          `${entityName} ${String(liveRecord.savedAt)}`,
          'saved record name combines the selected entity name and savedAt',
        );
        ok(
          (liveRecord.properties as Record<string, unknown>).sourceServerId === 'feed-srv-42',
          'live record properties include sourceServerId',
        );
        const liveProvenance = liveRecord.provenance as Record<string, unknown>;
        equal(liveProvenance.sourceServerId, 'feed-srv-42', 'live record provenance source');
        equal(liveProvenance.runId, 'feed-run-7', 'live record provenance runId');
        equal(liveProvenance.digest, 'sha256:livefeeddigest', 'live record provenance digest');

        flushSync(() => saveButton!.click());
        await settle();
        const secondDoc = savedDocument(window);
        equal(secondDoc.records.length, 2, 'second save appends a new record');
        ok(
          secondDoc.records[0]!.id !== secondDoc.records[1]!.id,
          'second save mints a unique record id',
        );
        equal(
          JSON.stringify(secondDoc.records[0]),
          JSON.stringify(liveRecord),
          'second save does not modify the first record',
        );

        // A parent re-render (theme change) keeps the on-screen live entity live.
        const themeSelect = container.querySelector<HTMLSelectElement>(
          '[aria-label="Active Theme Palette"]',
        );
        ok(themeSelect, 'theme select present');
        const setter = Object.getOwnPropertyDescriptor(
          window.HTMLSelectElement.prototype,
          'value',
        )!.set!;
        const otherTheme = Array.from(themeSelect!.options).find(
          (option) => option.value !== themeSelect!.value,
        );
        if (otherTheme) {
          flushSync(() => {
            setter.call(themeSelect!, otherTheme.value);
            themeSelect!.dispatchEvent(
              new window.Event('change', { bubbles: true }) as unknown as Event,
            );
          });
          await settle();
          equal(envelopeOf(container), 'live', 'live entity stays live across re-render');
          ok(
            inspectorOf(container).querySelector('[data-testid="inspector-feed-provenance"]') !==
              null,
            'Feed Provenance card stays after re-render',
          );
        }
        logs.push(
          'dom: generative selection carries full live provenance, copy works, saves append truthfully',
        );
      } finally {
        flushSync(() => root.unmount());
        container.remove();
        window.localStorage.clear();
      }
    }

    // ── DOM 2b: direct inspector save preserves optional lineageDigest ──
    {
      window.localStorage.clear();
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        const entity = {
          id: 's_lineage',
          name: 'Lineage Digest Entity',
          type: 'aegis-state' as const,
          envelope: 'demo' as const,
          properties: {},
          lineageDigest: 'sha256:direct-lineage-digest',
        };
        flushSync(() => {
          root.render(createElement(UniversalContextInspector, { entity }));
        });
        await settle();
        const saveButton = container.querySelector<HTMLButtonElement>(
          '[data-testid="inspector-save-record"]',
        );
        ok(saveButton, 'Save Record button present on direct inspector render');
        flushSync(() => saveButton!.click());
        await settle();
        const record = savedDocument(window).records[0]!;
        equal(record.name, `Lineage Digest Entity ${String(record.savedAt)}`, 'direct inspector save names the record');
        equal(record.lineageDigest, 'sha256:direct-lineage-digest', 'direct inspector save preserves lineageDigest');
        logs.push('dom: direct inspector save keeps name and lineageDigest');
      } finally {
        flushSync(() => root.unmount());
        container.remove();
        window.localStorage.clear();
      }
    }

    // ── DOM 3: partial provenance renders only the present field ──
    {
      window.localStorage.clear();
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        await openLiveRelicAndViewer(
          window,
          container,
          root,
          feedOptions(() => ({ sourceServerId: 'feed-srv-only' })),
        );
        const node = container.querySelector('[data-node="true"]');
        ok(node, 'generative viewer renders a selectable entity node');
        flushSync(() => dispatchMouseDown(window, node!));
        await settle();

        const inspector = inspectorOf(container);
        equal(envelopeOf(container), 'live', 'partial live provenance stays live');
        const card = inspector.querySelector<HTMLElement>(
          '[data-testid="inspector-feed-provenance"]',
        );
        ok(card, 'Feed Provenance card renders for partial provenance');
        const cardText = card!.textContent ?? '';
        ok(cardText.includes('feed-srv-only'), 'card shows the present sourceServerId');
        ok(!cardText.includes('Run ID'), 'card omits the absent Run ID row');
        ok(!cardText.includes('Digest'), 'card omits the absent Digest row');
        const inspectorText = inspector.textContent ?? '';
        ok(!inspectorText.includes('runId'), 'partial provenance has no runId property');
        ok(!inspectorText.includes('digest'), 'partial provenance has no digest property');
        const propertiesText = inspectorText;
        ok(
          propertiesText.includes('sourceServerId'),
          'partial provenance still lists sourceServerId',
        );

        const saveButton = container.querySelector<HTMLButtonElement>(
          '[data-testid="inspector-save-record"]',
        );
        ok(saveButton, 'Save Record button present on partial live entity');
        flushSync(() => saveButton!.click());
        await settle();
        const record = savedDocument(window).records[0]!;
        const provenance = record.provenance as Record<string, unknown>;
        equal(provenance.sourceServerId, 'feed-srv-only', 'partial record keeps sourceServerId');
        ok(!('runId' in provenance), 'partial record omits runId');
        ok(!('digest' in provenance), 'partial record omits digest');
        logs.push('dom: partial live provenance carries only the present field');
      } finally {
        flushSync(() => root.unmount());
        container.remove();
        window.localStorage.clear();
      }
    }

    // ── DOM 4: non-live feed keeps generative selection demo ──
    {
      window.localStorage.clear();
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        await openLiveRelicAndViewer(
          window,
          container,
          root,
          feedOptions(() => null),
        );
        const node = container.querySelector('[data-node="true"]');
        ok(node, 'generative viewer renders a selectable entity node');
        flushSync(() => dispatchMouseDown(window, node!));
        await settle();

        const inspector = inspectorOf(container);
        equal(envelopeOf(container), 'demo', 'generative selection stays demo when feed is refused');
        equal(
          inspector.querySelector('[data-testid="inspector-feed-provenance"]'),
          null,
          'refused feed renders no Feed Provenance card',
        );
        const text = inspector.textContent ?? '';
        ok(!text.includes('sourceServerId'), 'refused feed has no sourceServerId');
        ok(!text.includes('runId'), 'refused feed has no runId');
        ok(!/sha256/i.test(text), 'refused feed renders no sha256 text');

        const saveButton = container.querySelector<HTMLButtonElement>(
          '[data-testid="inspector-save-record"]',
        );
        ok(saveButton, 'Save Record button present on demo entity');
        flushSync(() => saveButton!.click());
        await settle();
        const record = savedDocument(window).records[0]!;
        equal(record.envelope, 'demo', 'saved demo record keeps demo envelope');
        equal(Object.keys(record.provenance as Record<string, unknown>).length, 0, 'demo record has no provenance fields');
        equal(record.feedKind, null, 'demo record has no live feed kind');
        logs.push('dom: not-live feed keeps generative selection demo and provenance-free');
      } finally {
        flushSync(() => root.unmount());
        container.remove();
        window.localStorage.clear();
      }
    }

    // ── DOM 4b: loading feed keeps generative selection demo and shows loading caption ──
    {
      window.localStorage.clear();
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        flushSync(() => {
          root.render(createElement(SurfaceRecomposedView, { feedOptions: pendingFeedOptions() }));
        });
        await settle();
        const relicTab = buttonContaining(container, 'Relic Inventory');
        ok(relicTab, 'Relic Inventory tab present');
        flushSync(() => relicTab!.click());
        await settle();
        const entry = container.querySelector<HTMLButtonElement>(
          '[data-relic-entry="relic-hierarchy-navigator"]',
        );
        ok(entry, 'hierarchy relic entry present');
        flushSync(() => entry!.click());
        await settle(20);
        ok(
          container.querySelector('[data-caption="feed-loading"]') !== null,
          'loading feed shows the loading caption',
        );
        ok(
          container.querySelector('[data-relic-binding="loading"]') !== null,
          'loading feed stays in the loading binding',
        );
        ok(
          container.querySelector('[data-relic-binding="refusal"]') === null,
          'loading feed is not rendered as refusal',
        );

        const unified = container.querySelector<HTMLButtonElement>('#tab-unified-toolspace');
        ok(unified, 'Unified toolspace tab present');
        flushSync(() => unified!.click());
        await settle();
        const generative = buttonContaining(container, 'AI Vocabulary Studio');
        ok(generative, 'AI Vocabulary Studio mode button present');
        flushSync(() => generative!.click());
        await settle();
        const node = container.querySelector('[data-node="true"]');
        ok(node, 'generative viewer renders a selectable entity while loading');
        flushSync(() => dispatchMouseDown(window, node!));
        await settle();

        const inspector = inspectorOf(container);
        equal(envelopeOf(container), 'demo', 'loading feed generative selection stays demo');
        equal(
          inspector.querySelector('[data-testid="inspector-feed-provenance"]'),
          null,
          'loading feed renders no Feed Provenance card',
        );
        const text = inspector.textContent ?? '';
        ok(!text.includes('sourceServerId'), 'loading feed shows no sourceServerId key name');
        ok(!text.includes('runId'), 'loading feed shows no runId key name');
        ok(!text.includes('digest'), 'loading feed shows no digest key name');
        logs.push('dom: loading feed stays demo, provenance-free, with the loading caption');
      } finally {
        flushSync(() => root.unmount());
        container.remove();
        window.localStorage.clear();
      }
    }

    // ── DOM 5: feed flips to refusal; live entity stays live, next selection demo ──
    {
      window.localStorage.clear();
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      let feedLive = true;
      try {
        await openLiveRelicAndViewer(
          window,
          container,
          root,
          feedOptions(() =>
            feedLive
              ? {
                  sourceServerId: 'flip-srv',
                  runId: 'flip-run',
                  digest: 'sha256:flipdigest',
                }
              : null,
          ),
        );
        const node = container.querySelector('[data-node="true"]');
        ok(node, 'generative viewer renders a selectable entity node');
        flushSync(() => dispatchMouseDown(window, node!));
        await settle();
        equal(envelopeOf(container), 'live', 'live feed selection starts live');
        ok(
          inspectorOf(container).querySelector('[data-testid="inspector-feed-provenance"]') !== null,
          'live selection starts with its Feed Provenance card',
        );

        // Return to the Relics tab with the transport now refusing: the
        // remounted feed reports a refusal and clears feed provenance.
        feedLive = false;
        const relicTab = buttonContaining(container, 'Relic Inventory');
        ok(relicTab, 'Relic Inventory tab present');
        flushSync(() => relicTab!.click());
        await settle(20);
        ok(
          container.querySelector('[data-relic-binding="refusal"]') !== null,
          'remounted feed shows the refusal',
        );

        // Back in Unified Toolspace, the retained on-screen entity is still
        // live with its provenance card: no retroactive mutation.
        const unified = container.querySelector<HTMLButtonElement>('#tab-unified-toolspace');
        ok(unified, 'Unified toolspace tab present');
        flushSync(() => unified!.click());
        await settle();
        const retained = inspectorOf(container);
        equal(envelopeOf(container), 'live', 'retained entity keeps its live envelope after refusal');
        ok(
          retained.querySelector('[data-testid="inspector-feed-provenance"]') !== null,
          'retained entity keeps its Feed Provenance card after refusal',
        );
        ok(
          (retained.textContent ?? '').includes('flip-srv'),
          'retained entity keeps its recorded source after refusal',
        );

        // A new generative selection after the refusal is demo and carries no
        // provenance.
        const freshNode = container.querySelector('[data-node="true"]');
        ok(freshNode, 'generative viewer renders a selectable entity node again');
        flushSync(() => dispatchMouseDown(window, freshNode!));
        await settle();
        const freshInspector = inspectorOf(container);
        equal(envelopeOf(container), 'demo', 'new selection after feed refusal is demo');
        equal(
          freshInspector.querySelector('[data-testid="inspector-feed-provenance"]'),
          null,
          'new selection after feed refusal renders no Feed Provenance card',
        );
        const freshText = freshInspector.textContent ?? '';
        ok(!freshText.includes('flip-srv'), 'new selection shows no stale source id');
        ok(!freshText.includes('flip-run'), 'new selection shows no stale run id');
        ok(!freshText.includes('sha256:flipdigest'), 'new selection shows no stale digest');
        logs.push(
          'dom: feed flip to refusal leaves the retained live entity live; next selection is demo',
        );
      } finally {
        flushSync(() => root.unmount());
        container.remove();
        window.localStorage.clear();
      }
    }

    // ── DOM 6: navigator, diagram, and aegis stay demo despite live feed ──
    {
      window.localStorage.clear();
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        flushSync(() => {
          root.render(
            createElement(SurfaceRecomposedView, {
              feedOptions: feedOptions(() => ({
                sourceServerId: 'live-srv-structural',
                runId: 'live-run-structural',
                digest: 'sha256:structuraldigest',
              })),
            }),
          );
        });
        await settle();
        const relicTab = buttonContaining(container, 'Relic Inventory');
        ok(relicTab, 'Relic Inventory tab present');
        flushSync(() => relicTab!.click());
        await settle();
        const entry = container.querySelector<HTMLButtonElement>(
          '[data-relic-entry="relic-hierarchy-navigator"]',
        );
        ok(entry, 'hierarchy relic entry present');
        flushSync(() => entry!.click());
        await settle(20);
        const unified = container.querySelector<HTMLButtonElement>('#tab-unified-toolspace');
        ok(unified, 'Unified toolspace tab present');
        flushSync(() => unified!.click());
        await settle();

        const assertDemo = (label: string) => {
          const inspector = inspectorOf(container);
          equal(envelopeOf(container), 'demo', `${label} selection stays demo with a live feed`);
          equal(
            inspector.querySelector('[data-testid="inspector-feed-provenance"]'),
            null,
            `${label} selection renders no Feed Provenance card`,
          );
          const text = inspector.textContent ?? '';
          ok(!text.includes('live-srv-structural'), `${label} selection shows no real source`);
          ok(!text.includes('live-run-structural'), `${label} selection shows no real run id`);
          ok(!text.includes('sha256:structuraldigest'), `${label} selection shows no real digest`);
          ok(!text.includes('sourceServerId'), `${label} selection shows no sourceServerId key name`);
          ok(!text.includes('runId'), `${label} selection shows no runId key name`);
          ok(!text.includes('digest'), `${label} selection shows no digest key name`);
        };

        const navItem = exactTextDiv(container, 'App.tsx');
        ok(navItem, 'navigator leaf rendered');
        flushSync(() => navItem!.click());
        await settle();
        assertDemo('navigator');

        const diagramNode = exactTextDiv(container, 'KeychainsRegistry');
        ok(diagramNode, 'diagram node rendered');
        flushSync(() => dispatchMouseDown(window, diagramNode!));
        await settle();
        assertDemo('diagram');

        const aegisMode = buttonContaining(container, 'Aegis State Machine (TLA+/TLC)');
        ok(aegisMode, 'Aegis canvas mode button present');
        flushSync(() => aegisMode!.click());
        await settle();
        const aegisNode = container.querySelector('[data-node="true"]');
        ok(aegisNode, 'Aegis state node rendered');
        flushSync(() => dispatchMouseDown(window, aegisNode!));
        await settle();
        assertDemo('aegis');

        const saveButton = container.querySelector<HTMLButtonElement>(
          '[data-testid="inspector-save-record"]',
        );
        ok(saveButton, 'Save Record button present on demo structural selection');
        flushSync(() => saveButton!.click());
        await settle();
        const record = savedDocument(window).records[0]!;
        equal(record.envelope, 'demo', 'structural demo selection saves a demo record');
        equal(
          Object.keys(record.provenance as Record<string, unknown>).length,
          0,
          'structural demo record carries no provenance',
        );
        logs.push('dom: navigator, diagram, and aegis stay demo with a live feed active');
      } finally {
        flushSync(() => root.unmount());
        container.remove();
        window.localStorage.clear();
      }
    }

    // ── DOM 7: inspector storage failure shows a coded error banner ──
    {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        const liveEntity = {
          id: 's_live_failure',
          name: 'Live failure entity',
          type: 'aegis-state' as const,
          envelope: 'live' as const,
          sourceServerId: 'feed-fail-srv',
          properties: { sourceServerId: 'feed-fail-srv' },
        };
        const neutered: InspectorRecordStorage = {
          getItem: () => null,
          setItem: () => {},
        };
        flushSync(() => {
          root.render(
            createElement(UniversalContextInspector, {
              entity: liveEntity,
              feedKind: 'relic-hierarchy-navigator',
              recordStorage: neutered,
            }),
          );
        });
        await settle();
        const saveButton = container.querySelector<HTMLButtonElement>(
          '[data-testid="inspector-save-record"]',
        );
        ok(saveButton, 'Save Record button present on direct inspector render');
        flushSync(() => saveButton!.click());
        await settle();
        const errorBanner = container.querySelector<HTMLElement>(
          '[data-testid="inspector-save-error"]',
        );
        ok(errorBanner, 'storage write failure renders an error banner');
        equal(errorBanner!.getAttribute('role'), 'alert', 'save error banner uses alert role');
        ok(
          (errorBanner!.textContent ?? '').includes('STORAGE_WRITE_FAILED'),
          'error banner names the typed code',
        );
        ok(
          container.querySelector('[data-testid="inspector-save-status"]') === null,
          'failed save never claims success',
        );
        logs.push('dom: inspector storage write failure shows a coded error banner');
      } finally {
        flushSync(() => root.unmount());
        container.remove();
      }
    }
  });

  return { allPassed: true, logs };
}

function savedDocumentLike(storage: InspectorRecordStorage): {
  kind: string;
  version: number;
  records: Array<Record<string, unknown>>;
} {
  const raw = storage.getItem(INSPECTOR_RECORDS_STORAGE_KEY);
  ok(raw !== null, 'stored records document exists');
  return JSON.parse(raw!) as {
    kind: string;
    version: number;
    records: Array<Record<string, unknown>>;
  };
}
