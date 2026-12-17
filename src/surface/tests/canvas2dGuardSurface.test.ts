/**
 * Live Canvas2d + Slot Guards conformance (Neon-07 item 7).
 *
 * Mounts the production Canvas2dGuardSurface in a real DOM (happy-dom +
 * react-dom/client) and asserts that one SlotHost path does both:
 *  - evaluates guardTable/readSet/evaluator and renders the refused `nodes`
 *    slot without an occupant or canvas (claim preserved, F-1); and
 *  - mounts the unguarded `edges` slot through RendererAdapterRegistry with
 *    createDiagramSurfaceCanvas2dAdapter(), appending a real <canvas> and
 *    drawing the demo diagram through the 2d context.
 *
 * Also checks SSR safety and that the live Unified Canvas shell exposes the
 * `tab-canvas2d-guards` entry point.
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Window } from 'happy-dom';

import { SurfaceRecomposedView } from '../SurfaceRecomposedView';
import {
  Canvas2dGuardSurface,
  CANVAS2D_GUARD_HOST_ID,
  CANVAS2D_NODES_GUARD_ID,
  CANVAS2D_NODES_REFUSAL_REASON,
} from '../components/Canvas2dGuardSurface';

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
  'HTMLCanvasElement',
  'Element',
  'Node',
  'Event',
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

async function settle(): Promise<void> {
  await Promise.resolve();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function createFakeContext(): {
  ctx: Record<string, unknown>;
  calls: string[];
  texts: string[];
} {
  const calls: string[] = [];
  const texts: string[] = [];
  const ctx: Record<string, unknown> = {
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 1,
    font: '',
    clearRect() {
      calls.push('clearRect');
    },
    setTransform() {
      calls.push('setTransform');
    },
    beginPath() {
      calls.push('beginPath');
    },
    moveTo() {
      calls.push('moveTo');
    },
    lineTo() {
      calls.push('lineTo');
    },
    stroke() {
      calls.push('stroke');
    },
    strokeRect() {
      calls.push('strokeRect');
    },
    fillRect() {
      calls.push('fillRect');
    },
    fillText(text: string) {
      calls.push('fillText');
      texts.push(String(text));
    },
    setLineDash() {
      calls.push('setLineDash');
    },
  };
  return { ctx, calls, texts };
}

export async function runCanvas2dGuardSurfaceConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];

  // ── SSR safety + live shell reachability ──
  {
    const markup = renderToStaticMarkup(createElement(Canvas2dGuardSurface));
    ok(
      markup.includes(`data-slot-host="${CANVAS2D_GUARD_HOST_ID}"`),
      'SSR renders the guarded SlotHost',
    );
    ok(markup.includes('data-status="refused"'), 'SSR renders the refused nodes slot');
    ok(
      markup.includes(`data-refusal-guard="${CANVAS2D_NODES_GUARD_ID}"`),
      'SSR names the refusing guard',
    );
    ok(markup.includes('data-renderer-wired="true"'), 'SSR wires the unguarded renderer occupant');
    const surfaceTag =
      markup.match(/<div[^>]*data-canvas2d-guard-surface="true"[^>]*>/)?.[0] ?? '';
    ok(surfaceTag.includes('overflow-y-auto'), 'guard surface scrolls when short');
    ok(markup.includes('data-slot-density="compact"'), 'guard surface uses compact SlotHost density');
    ok(markup.includes('h-[130px]'), 'compact renderer mount bounds the canvas height');
    logs.push('canvas2d-guards: SSR renders the guarded host without throwing');
    logs.push('canvas2d-guards: scrollable compact surface keeps nodes and edges reachable');

    const shell = renderToStaticMarkup(createElement(SurfaceRecomposedView));
    ok(shell.includes('id="tab-canvas2d-guards"'), 'Unified Canvas exposes the guard entry point');
    ok(shell.includes('Canvas2d + Slot Guards'), 'Unified Canvas labels the guard path');
    logs.push('canvas2d-guards: live Unified Canvas shell exposes tab-canvas2d-guards');
  }

  // ── Real DOM: guarded slot refuses, unguarded slot mounts canvas2d adapter ──
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');

    const fake = createFakeContext();
    const canvasProto = window.HTMLCanvasElement.prototype as unknown as {
      getContext: (kind: string) => unknown;
    };
    const previousGetContext = canvasProto.getContext;
    canvasProto.getContext = (kind: string) => (kind === '2d' ? fake.ctx : null);

    const scope = globalThis as unknown as Record<string, unknown>;
    const previousRaf = scope.requestAnimationFrame;
    const previousCaf = scope.cancelAnimationFrame;
    let nextFrame = 1;
    const frames = new Map<number, () => void>();
    scope.requestAnimationFrame = (callback: () => void): number => {
      const id = nextFrame++;
      frames.set(id, callback);
      return id;
    };
    scope.cancelAnimationFrame = (frameId: number): void => {
      frames.delete(frameId);
    };
    const flushFrames = (): void => {
      const callbacks = [...frames.values()];
      frames.clear();
      for (const callback of callbacks) callback();
    };

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    try {
      flushSync(() => {
        root.render(createElement(Canvas2dGuardSurface));
      });
      await settle();
      for (let tick = 0; tick < 3; tick += 1) {
        flushFrames();
        await settle();
      }

      ok(
        container.querySelector(`[data-slot-host="${CANVAS2D_GUARD_HOST_ID}"]`) !== null,
        'host renders data-slot-host',
      );

      const nodesSlot = container.querySelector('[data-slot="nodes"]') as HTMLElement | null;
      ok(nodesSlot, 'nodes slot renders');
      equal(nodesSlot!.getAttribute('data-status'), 'refused', 'nodes slot is refused');
      equal(nodesSlot!.getAttribute('data-refusal'), 'true', 'nodes refusal overlay is set');
      equal(
        nodesSlot!.getAttribute('data-refusal-guard'),
        CANVAS2D_NODES_GUARD_ID,
        'nodes refusal names the guard',
      );
      equal(
        nodesSlot!.getAttribute('data-refusal-reason'),
        CANVAS2D_NODES_REFUSAL_REASON,
        'nodes refusal names the reason',
      );
      equal(
        nodesSlot!.getAttribute('data-stroke-pattern'),
        'double',
        'refusal carries the double stroke channel (EAC-4)',
      );
      equal(nodesSlot!.getAttribute('data-envelope'), 'demo', 'refusal preserves the demo claim (F-1)');
      ok(nodesSlot!.querySelector('[data-caption="refused"]') !== null, 'refusal caption renders');
      equal(
        nodesSlot!.querySelector('[data-occupant]'),
        null,
        'refused nodes slot renders no occupant',
      );
      equal(nodesSlot!.querySelector('canvas'), null, 'refused nodes slot mounts no canvas');
      logs.push(
        'canvas2d-guards: guarded nodes slot is refused with guard, reason, double stroke, demo claim',
      );

      const edgesSlot = container.querySelector('[data-slot="edges"]') as HTMLElement | null;
      ok(edgesSlot, 'edges slot renders');
      equal(edgesSlot!.getAttribute('data-status'), 'filled', 'edges slot stays filled');
      const mountNode = edgesSlot!.querySelector(
        '[data-renderer-wired="true"]',
      ) as HTMLElement | null;
      ok(mountNode, 'unguarded edges slot wires a renderer mount');
      equal(
        mountNode!.getAttribute('data-renderer-mount'),
        'diagram-surface-canvas2d',
        'renderer mount names the canvas2d adapter',
      );
      equal(
        mountNode!.getAttribute('data-renderer-kind'),
        'canvas2d',
        'renderer mount carries canvas2d kind',
      );
      const canvas = mountNode!.querySelector('canvas');
      ok(canvas, 'canvas2d adapter appends a real canvas');
      ok(
        fake.calls.filter((call) => call === 'clearRect').length >= 1,
        'adapter clears the canvas context',
      );
      ok(fake.calls.includes('setTransform'), 'adapter applies the DPR transform');
      ok(
        fake.calls.filter((call) => call === 'strokeRect').length >= 1,
        'adapter draws node rectangles',
      );
      ok(fake.calls.includes('stroke'), 'adapter draws the edge line');
      ok(fake.texts.includes('Governance API'), 'adapter draws the first node label');
      ok(fake.texts.includes('VFS Projection'), 'adapter draws the second node label');
      logs.push('canvas2d-guards: unguarded edges slot mounts canvas and draws nodes/edges');

      const overlay = container.querySelector('[data-slot="overlay"]') as HTMLElement | null;
      ok(overlay, 'optional overlay slot renders');
      equal(overlay!.getAttribute('data-status'), 'empty', 'optional overlay slot is empty');
      ok(overlay!.querySelector('[data-slot-empty="true"]') !== null, 'overlay shows empty caption');
      logs.push('canvas2d-guards: unguarded optional overlay sibling still renders');

      flushSync(() => root.unmount());
      await settle();
      equal(canvas!.isConnected, false, 'unmount removes the mounted canvas');
      logs.push('canvas2d-guards: unmount disposes the canvas mount');
    } finally {
      flushSync(() => root.unmount());
      container.remove();
      canvasProto.getContext = previousGetContext;
      if (previousRaf === undefined) delete scope.requestAnimationFrame;
      else scope.requestAnimationFrame = previousRaf;
      if (previousCaf === undefined) delete scope.cancelAnimationFrame;
      else scope.cancelAnimationFrame = previousCaf;
    }
  });

  return { allPassed: true, logs };
}
