/**
 * Uncontrolled relic interaction, in a real DOM (visual QA 2026-12-03).
 *
 * Browser QA on the live shell found that WorkRequestReducerBoard and
 * GestaltPressureTables were dead controls there: both are controlled
 * components and the catalog host renders them without change handlers, so
 * every row click was a silent no-op. These relics now fall back to internal
 * state when the handler prop is absent.
 *
 * This suite proves the fallback with real clicks in a happy-dom window:
 *  - WR board: clicking a request button selects it (data-selection +
 *    data-selected), clicking again deselects (toggle);
 *  - Gestalt: clicking a service selects it, clicking a package row expands
 *    its dependency graph, clicking a job row selects AND expands build
 *    history (clearing the previous expansion);
 *  - controlled contract preserved: with handlers supplied, the relics do
 *    NOT own the state — the host's value wins and the handler receives the
 *    toggle, exactly as before.
 *
 * The grid is container-width based (auto-fit minmax) so columns follow the
 * card/detail width rather than the viewport; the SSR suites pin the markup,
 * this suite pins the interaction.
 */

import { createElement } from 'react';
import { Window } from 'happy-dom';

import { GestaltPressureTables } from '../relics/GestaltPressureTables';
import { WorkRequestReducerBoard } from '../relics/WorkRequestReducerBoard';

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

export async function withDom(run: (window: Window) => Promise<void>): Promise<void> {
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

export async function runRelicInteractionDomConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];

  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');

    // ── WR board: uncontrolled selection toggles ──
    {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      const board = () => container.querySelector<HTMLElement>('[data-relic="WorkRequestReducerBoard"]');
      const row = () => container.querySelector<HTMLButtonElement>('[data-request-id="wr-3"]');

      flushSync(() => {
        root.render(createElement(WorkRequestReducerBoard, {}));
      });
      equal(board()?.getAttribute('data-selection'), 'none', 'no selection initially');
      flushSync(() => {
        row()!.click();
      });
      equal(board()?.getAttribute('data-selection'), 'wr-3', 'click selects the request');
      equal(row()?.getAttribute('data-selected'), 'true', 'selected row is marked');
      flushSync(() => {
        row()!.click();
      });
      equal(board()?.getAttribute('data-selection'), 'none', 'second click deselects (toggle)');
      logs.push('wr board: uncontrolled click selects, second click deselects');

      // ── WR board: controlled contract preserved ──
      const seen: Array<string | null> = [];
      flushSync(() => {
        root.render(
          createElement(WorkRequestReducerBoard, {
            selection: 'wr-1',
            onSelectionChange: (id: string | null) => {
              seen.push(id);
            },
          }),
        );
      });
      equal(board()?.getAttribute('data-selection'), 'wr-1', 'controlled value wins over internal state');
      flushSync(() => {
        row()!.click();
      });
      equal(seen.join(','), 'wr-3', 'controlled handler receives the toggle');
      equal(board()?.getAttribute('data-selection'), 'wr-1', 'relic does not own state when controlled');
      logs.push('wr board: controlled mode unchanged (handler owns state)');

      flushSync(() => {
        root.unmount();
      });
      container.remove();
    }

    // ── Gestalt: uncontrolled selection + expansion ──
    {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      const relic = () => container.querySelector<HTMLElement>('[data-relic="GestaltPressureTables"]');

      flushSync(() => {
        root.render(createElement(GestaltPressureTables, {}));
      });
      equal(relic()?.getAttribute('data-selection'), 'none', 'no selection initially');

      flushSync(() => {
        container.querySelector<HTMLButtonElement>('[data-service-id="bsvc-1"]')!.click();
      });
      equal(relic()?.getAttribute('data-selection'), 'ballerina:bsvc-1', 'service click selects');
      equal(
        container.querySelector('[data-service-id="bsvc-1"]')?.getAttribute('data-selected'),
        'true',
        'selected service is marked',
      );

      flushSync(() => {
        container.querySelector<HTMLElement>('[data-package-id="bpkg-1"]')!.click();
      });
      ok(
        container.querySelector('[data-dependency-graph="bpkg-1"]') !== null,
        'package row click expands the dependency graph',
      );
      equal(
        container.querySelector('[data-package-id="bpkg-1"]')?.getAttribute('data-expanded'),
        'true',
        'expanded package is marked',
      );

      flushSync(() => {
        container.querySelector<HTMLElement>('[data-job-id="job-1"]')!.click();
      });
      equal(relic()?.getAttribute('data-selection'), 'jenkins:job-1', 'job click selects across sources');
      ok(
        container.querySelector('[data-build-history="job-1"]') !== null,
        'job click expands build history',
      );
      equal(
        container.querySelector('[data-package-id="bpkg-1"]')?.getAttribute('data-expanded'),
        'false',
        'expanding a job collapses the package (single expansion slot)',
      );

      flushSync(() => {
        container.querySelector<HTMLElement>('[data-job-id="job-1"]')!.click();
      });
      equal(relic()?.getAttribute('data-selection'), 'none', 'second job click deselects');
      ok(
        container.querySelector('[data-build-history="job-1"]') === null,
        'second job click collapses build history',
      );
      logs.push('gestalt: uncontrolled select + expand + toggle, single expansion slot');

      // ── Gestalt: controlled contract preserved ──
      const selections: string[] = [];
      const toggles: string[] = [];
      flushSync(() => {
        root.render(
          createElement(GestaltPressureTables, {
            selection: null,
            expandedId: 'bpkg-2',
            onSelectionChange: (next) => {
              selections.push(next ? `${next.source}:${next.id}` : 'null');
            },
            onToggleExpanded: (id) => {
              toggles.push(id);
            },
          }),
        );
      });
      ok(
        container.querySelector('[data-dependency-graph="bpkg-2"]') !== null,
        'controlled expansion renders without any click',
      );
      flushSync(() => {
        container.querySelector<HTMLButtonElement>('[data-service-id="bsvc-2"]')!.click();
      });
      equal(selections.join(','), 'ballerina:bsvc-2', 'controlled handler receives the selection');
      equal(relic()?.getAttribute('data-selection'), 'none', 'relic does not own state when controlled');
      flushSync(() => {
        container.querySelector<HTMLElement>('[data-package-id="bpkg-1"]')!.click();
      });
      equal(toggles.join(','), 'bpkg-1', 'controlled handler receives the toggle');
      ok(
        container.querySelector('[data-dependency-graph="bpkg-1"]') === null,
        'controlled expansion does not change without the host',
      );
      logs.push('gestalt: controlled mode unchanged (handlers own state)');

      flushSync(() => {
        root.unmount();
      });
      container.remove();
    }
  });

  return { allPassed: true, logs };
}
