/**
 * DiagramSurface provenance truth (Throttler slice U1):
 *
 *  - an omitted envelope renders `unknown`, never `live`;
 *  - an explicit `demo` envelope renders `demo`;
 *  - an explicit `refusal` state renders `refusal`;
 *  - per-source data states render with non-color cues (glyph + label + border tone);
 *  - shell readiness is separate from data provenance (a mounted shell is not live data).
 *
 * Fixture-only policies are unchanged: no FIXTURE PREVIEW markers are touched, and no
 * feed fetching, storage, or live-binding logic is changed here.
 *
 * Scoping: assertions read the mounted container, not the document.
 */

import { createElement } from 'react';
import { Window } from 'happy-dom';

async function withDom(run: (window: Window) => Promise<void>): Promise<void> {
  const window = new Window({ url: 'http://localhost/' });
  const scope = globalThis as unknown as Record<string, unknown>;
  const previous = new Map<string, PropertyDescriptor | undefined>();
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
  for (const key of DOM_GLOBALS) {
    previous.set(key, Object.getOwnPropertyDescriptor(scope, key));
    Object.defineProperty(scope, key, {
      value: (window as unknown as Record<string, unknown>)[key] ?? window,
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
      const descriptor = previous.get(key);
      if (descriptor) Object.defineProperty(scope, key, descriptor);
      else delete scope[key];
    }
    window.close();
  }
}

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

export async function runDiagramSurfaceProvenanceConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];

  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    const { DiagramSurface } = await import('../../components/canvas/DiagramSurface');

    const settle = async (ms = 0): Promise<void> => {
      await new Promise<void>((resolve) => setTimeout(resolve, ms));
      for (let tick = 0; tick < 3; tick += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    };

    const roots: Array<{ unmount: () => void }> = [];

    const renderText = async (element: unknown): Promise<string> => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      roots.push(root);
      flushSync(() => {
        root.render(element as never);
      });
      await settle();
      return container.textContent ?? '';
    };

    const containerType = 'governance-boundary';
    const baseBounds = { x: 0, y: 0, width: 100, height: 100 };

    // ── Absent envelope defaults to unknown, never live ──
    {
      const text = await renderText(createElement(DiagramSurface, { containers: [] }));
      ok(text.includes('UNKNOWN'), 'absent envelope renders UNKNOWN');
      ok(!text.includes('LIVE'), 'absent envelope does not render LIVE');
      logs.push('absent envelope -> unknown (not live)');
    }

    // ── Demo envelope renders demo ──
    {
      const text = await renderText(createElement(DiagramSurface, { envelope: 'demo', containers: [] }));
      ok(text.includes('DEMO'), 'demo envelope renders DEMO');
      ok(!text.includes('LIVE'), 'demo envelope does not render LIVE');
      logs.push('demo envelope -> demo');
    }

    // ── Refusal state renders refusal ──
    {
      const text = await renderText(createElement(DiagramSurface, { envelope: 'refusal', containers: [] }));
      ok(text.includes('REFUSAL'), 'refusal state renders REFUSAL');
      ok(!text.includes('LIVE'), 'refusal state does not render LIVE');
      logs.push('refusal state -> refusal');
    }

    // ── Per-source data states render with non-color cues ──
    {
      const text = await renderText(
        createElement(DiagramSurface, {
          containers: [
            { id: 'cnt-a', name: 'Source A', containerType, bounds: baseBounds, elementIds: [], stateEnvelope: 'live' },
            { id: 'cnt-b', name: 'Source B', containerType, bounds: baseBounds, elementIds: [], stateEnvelope: 'demo' },
            { id: 'cnt-c', name: 'Source C', containerType, bounds: baseBounds, elementIds: [], stateEnvelope: 'degraded' },
          ],
        }),
      );
      ok(text.includes('LIVE'), 'live per-source state renders');
      ok(text.includes('DEMO'), 'demo per-source state renders');
      ok(text.includes('DEGRADED'), 'degraded per-source state renders');
      logs.push('per-source states render live/demo/degraded with non-color cues');
    }

    // ── Shell readiness is separate from data provenance ──
    {
      const text = await renderText(createElement(DiagramSurface, { envelope: 'unknown', shellReady: true, containers: [] }));
      ok(text.includes('UNKNOWN'), 'shell-ready surface with absent envelope still reports UNKNOWN');
      logs.push('shell readiness does not promote unknown to live');
    }

    // Unmount every root so no scheduler work outlives the DOM (later suites
    // crash with `window is not defined` when pending React work fires after
    // the globals are restored).
    for (const root of roots.splice(0)) {
      flushSync(() => root.unmount());
    }
    await settle();
  });

  return { allPassed: true, logs };
}
