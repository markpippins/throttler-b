/**
 * Live Canvas2d + Slot Guards conformance (Neon-07 item 7).
 *
 * Mounts the production Canvas2dGuardSurface in a real DOM (happy-dom +
 * react-dom/client) with a real GovernedDirector over VirtualFileSystem and
 * asserts that one SlotHost path does both:
 *  - evaluates guardTable/readSet/evaluator for `canvas2d.nodes-read`
 *    (`guard:target_exists`) against a real pinned governance read-set over
 *    `Local Session/Documents`; passes with default README.md and mounts the
 *    nodes canvas, refuses with the real guard reason when README.md is
 *    removed, and fails closed when the director is missing; and
 *  - mounts the unguarded `edges` slot through RendererAdapterRegistry with
 *    createDiagramSurfaceCanvas2dAdapter(), appending a real <canvas> and
 *    drawing the demo diagram through the 2d context.
 *
 * Also checks SSR safety (fail-closed without a director, loading with one),
 * F-1 demo envelope preservation, and that the live Unified Canvas shell
 * exposes the `tab-canvas2d-guards` entry point.
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Window } from 'happy-dom';

import { createGovernedDirector } from '../../governance/adapters/throttlerVfsAdapter';
import { VirtualFileSystem } from '../../services/fileSystemService';
import { SurfaceRecomposedView } from '../SurfaceRecomposedView';
import {
  Canvas2dGuardSurface,
  CANVAS2D_GUARD_HOST_ID,
  CANVAS2D_NODES_GUARD_ID,
} from '../components/Canvas2dGuardSurface';
import { GOVERNANCE_UNAVAILABLE_REASON } from '../core/governanceSlotGuards';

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

async function waitFor(check: () => boolean, message: string): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (check()) return;
    await settle();
  }
  throw new Error(`timed out waiting for ${message}`);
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

const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const DEMO_DIGEST = 'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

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
      'SSR renders the guarded host',
    );
    ok(
      markup.includes('data-governance-state="unavailable"'),
      'SSR without a director renders the fail-closed unavailable state',
    );
    ok(markup.includes('data-status="refused"'), 'SSR marks the slots refused');
    ok(
      markup.includes(`data-refusal-guard="${CANVAS2D_NODES_GUARD_ID}"`),
      'SSR names the refusing guard',
    );
    ok(
      markup.includes(`data-refusal-reason="${GOVERNANCE_UNAVAILABLE_REASON}"`),
      'SSR names the missing-director reason',
    );
    ok(markup.includes('data-governance-unavailable="true"'), 'SSR renders the fail-closed blocker');
    ok(!markup.includes('<canvas'), 'SSR fail-closed state renders no canvas');
    ok(!markup.includes('data-renderer-wired="true"'), 'SSR fail-closed state wires no occupant');
    ok(!markup.includes('demo read-set'), 'SSR does not claim a demo read-set');
    const surfaceTag =
      markup.match(/<div[^>]*data-canvas2d-guard-surface="true"[^>]*>/)?.[0] ?? '';
    ok(surfaceTag.includes('overflow-y-auto'), 'guard surface scrolls when short');
    ok(markup.includes('data-slot-density="compact"'), 'fail-closed profile keeps compact density');
    logs.push('canvas2d-guards: SSR renders fail-closed unavailable state without throwing');
    logs.push('canvas2d-guards: scrollable guard surface keeps nodes and edges reachable');

    const ssrVfs = new VirtualFileSystem(undefined, false);
    const { director: ssrDirector } = createGovernedDirector(ssrVfs);
    const loadingMarkup = renderToStaticMarkup(
      createElement(Canvas2dGuardSurface, { governanceDirector: ssrDirector }),
    );
    ok(
      loadingMarkup.includes('data-governance-state="loading"'),
      'SSR with a director renders the loading state',
    );
    ok(
      loadingMarkup.includes('data-governance-loading="true"'),
      'SSR loading state shows the loading marker',
    );
    ok(!loadingMarkup.includes('<canvas'), 'SSR loading state renders no canvas');
    logs.push('canvas2d-guards: SSR with a governance director renders loading state');

    const shell = renderToStaticMarkup(createElement(SurfaceRecomposedView));
    ok(shell.includes('id="tab-canvas2d-guards"'), 'Unified Canvas exposes the guard entry point');
    ok(shell.includes('Canvas2d + Slot Guards'), 'Unified Canvas labels the guard path');
    logs.push('canvas2d-guards: live Unified Canvas shell exposes tab-canvas2d-guards');
  }

  // ── Real DOM: real governance read-set pass, real refusal, fail closed ──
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
    const flushAnimations = async (): Promise<void> => {
      for (let tick = 0; tick < 3; tick += 1) {
        flushFrames();
        await settle();
      }
    };
    const surface = (): HTMLElement | null =>
      container.querySelector('[data-canvas2d-guard-surface="true"]') as HTMLElement | null;
    const slot = (id: 'nodes' | 'edges'): HTMLElement | null =>
      container.querySelector(`[data-slot="${id}"]`) as HTMLElement | null;

    try {
      // Default VFS: README.md exists → guard passes → both canvases mount.
      const defaultVfs = new VirtualFileSystem(undefined, false);
      const { director: defaultDirector } = createGovernedDirector(defaultVfs);
      const defaultReadSet = await defaultDirector.getDirectoryReadSet([
        'Local Session',
        'Documents',
      ]);
      ok(DIGEST_RE.test(defaultReadSet.digest), 'default governance read-set carries a real digest');
      ok(defaultReadSet.digest !== DEMO_DIGEST, 'default digest is not the old demo digest');

      flushSync(() => {
        root.render(createElement(Canvas2dGuardSurface, { governanceDirector: defaultDirector }));
      });
      await waitFor(
        () =>
          surface()?.getAttribute('data-governance-state') === 'ready' &&
          container.querySelectorAll('canvas').length === 2,
        'default governance ready surface and two canvases',
      );
      await flushAnimations();

      const readySurface = surface();
      ok(readySurface, 'guard surface renders');
      equal(readySurface!.getAttribute('data-status'), 'ready', 'surface is ready on passing guard');
      equal(
        readySurface!.getAttribute('data-digest'),
        defaultReadSet.digest,
        'surface exposes the real governance read-set digest',
      );
      equal(
        readySurface!.getAttribute('data-path'),
        'Local Session/Documents',
        'surface exposes the real governance read-set path',
      );
      equal(
        readySurface!.getAttribute('data-guard-outcome'),
        'pass',
        'surface reports the real guard pass',
      );
      equal(
        readySurface!.getAttribute('data-guard-id'),
        CANVAS2D_NODES_GUARD_ID,
        'surface names the slot guard id',
      );
      ok(
        (readySurface!.textContent ?? '').includes('guard:target_exists passed'),
        'surface summary shows the real guard condition and pass',
      );
      ok(
        !(readySurface!.textContent ?? '').includes('demo read-set'),
        'surface does not claim a demo read-set',
      );

      const nodesSlot = slot('nodes');
      ok(nodesSlot, 'nodes slot renders');
      equal(nodesSlot!.getAttribute('data-status'), 'filled', 'guarded nodes slot passes and is filled');
      equal(nodesSlot!.getAttribute('data-envelope'), 'demo', 'nodes payload keeps the demo claim (F-1)');
      equal(nodesSlot!.getAttribute('data-refusal'), 'false', 'nodes slot has no refusal overlay');
      const nodesMount = nodesSlot!.querySelector(
        '[data-renderer-wired="true"]',
      ) as HTMLElement | null;
      ok(nodesMount, 'passing nodes slot wires a renderer mount');
      equal(
        nodesMount!.getAttribute('data-renderer-mount'),
        'diagram-surface-canvas2d',
        'nodes mount names the canvas2d adapter',
      );
      equal(
        nodesMount!.getAttribute('data-renderer-kind'),
        'canvas2d',
        'nodes mount carries canvas2d kind',
      );
      const nodesCanvas = nodesMount!.querySelector('canvas');
      ok(nodesCanvas, 'passing nodes slot mounts a real canvas');
      ok(
        fake.calls.filter((call) => call === 'strokeRect').length >= 1,
        'nodes canvas draws node rectangles',
      );
      ok(fake.calls.includes('stroke'), 'adapter draws the edge line');
      ok(fake.texts.includes('Governance API'), 'canvas draws the first node label');
      ok(fake.texts.includes('VFS Projection'), 'canvas draws the second node label');
      logs.push('canvas2d-guards: real governance guard passes and nodes slot mounts canvas');

      const edgesSlot = slot('edges');
      ok(edgesSlot, 'edges slot renders');
      equal(edgesSlot!.getAttribute('data-status'), 'filled', 'edges slot stays filled');
      equal(edgesSlot!.getAttribute('data-envelope'), 'demo', 'edges payload keeps the demo claim (F-1)');
      const edgesMount = edgesSlot!.querySelector(
        '[data-renderer-wired="true"]',
      ) as HTMLElement | null;
      ok(edgesMount, 'unguarded edges slot wires a renderer mount');
      equal(
        edgesMount!.getAttribute('data-renderer-mount'),
        'diagram-surface-canvas2d',
        'edges mount names the canvas2d adapter',
      );
      equal(
        edgesMount!.getAttribute('data-renderer-kind'),
        'canvas2d',
        'edges mount carries canvas2d kind',
      );
      const edgesCanvas = edgesMount!.querySelector('canvas');
      ok(edgesCanvas, 'unguarded edges slot mounts a real canvas');
      logs.push('canvas2d-guards: unguarded edges slot mounts canvas and draws nodes/edges');

      const overlay = container.querySelector('[data-slot="overlay"]') as HTMLElement | null;
      ok(overlay, 'optional overlay slot renders');
      equal(overlay!.getAttribute('data-status'), 'empty', 'optional overlay slot is empty');
      ok(overlay!.querySelector('[data-slot-empty="true"]') !== null, 'overlay shows empty caption');
      logs.push('canvas2d-guards: unguarded optional overlay sibling still renders');

      // Real VFS mutation: README.md removed → guard refuses with real reason; edges still mounts.
      const missingVfs = new VirtualFileSystem(undefined, false);
      equal(
        missingVfs.deleteItem(['Local Session', 'Documents'], 'README.md', true),
        true,
        'test fixture removes README.md from the real VFS directory',
      );
      const { director: missingDirector } = createGovernedDirector(missingVfs);
      const missingReadSet = await missingDirector.getDirectoryReadSet([
        'Local Session',
        'Documents',
      ]);
      ok(
        DIGEST_RE.test(missingReadSet.digest) && missingReadSet.digest !== defaultReadSet.digest,
        'mutated VFS produces a changed real digest',
      );

      fake.calls.length = 0;
      fake.texts.length = 0;
      flushSync(() => {
        root.render(createElement(Canvas2dGuardSurface, { governanceDirector: missingDirector }));
      });
      await waitFor(
        () =>
          surface()?.getAttribute('data-governance-state') === 'ready' &&
          surface()?.getAttribute('data-guard-outcome') === 'refuse',
        'refusal governance ready state',
      );
      await flushAnimations();

      const refusedSurface = surface();
      ok(refusedSurface, 'guard surface renders on refusal');
      equal(refusedSurface!.getAttribute('data-status'), 'refused', 'surface reports refusal');
      equal(
        refusedSurface!.getAttribute('data-digest'),
        missingReadSet.digest,
        'refusal exposes the mutated real digest',
      );
      equal(
        refusedSurface!.getAttribute('data-guard-outcome'),
        'refuse',
        'surface reports real guard refusal',
      );
      ok(
        (refusedSurface!.getAttribute('data-refusal-reason') ?? '').includes('README.md'),
        'surface refusal reason names the missing target',
      );

      const refusedNodes = slot('nodes');
      ok(refusedNodes, 'refused nodes slot renders');
      equal(refusedNodes!.getAttribute('data-status'), 'refused', 'nodes slot is refused when target missing');
      equal(refusedNodes!.getAttribute('data-refusal'), 'true', 'nodes refusal overlay is set');
      equal(
        refusedNodes!.getAttribute('data-refusal-guard'),
        CANVAS2D_NODES_GUARD_ID,
        'nodes refusal names the guard',
      );
      const realReason = refusedNodes!.getAttribute('data-refusal-reason') ?? '';
      ok(
        realReason.includes("Target item 'README.md' does not exist"),
        'nodes refusal carries the real Aegis target_exists reason',
      );
      equal(
        refusedNodes!.getAttribute('data-stroke-pattern'),
        'double',
        'refusal carries the double stroke channel (EAC-4)',
      );
      equal(
        refusedNodes!.getAttribute('data-envelope'),
        'demo',
        'refusal preserves the demo claim (F-1)',
      );
      ok(refusedNodes!.querySelector('[data-caption="refused"]') !== null, 'refusal caption renders');
      equal(
        refusedNodes!.querySelector('[data-occupant]'),
        null,
        'refused nodes slot renders no occupant',
      );
      equal(refusedNodes!.querySelector('canvas'), null, 'refused nodes slot mounts no canvas');
      logs.push(
        'canvas2d-guards: real VFS mutation refuses nodes with Aegis reason, double stroke, demo claim',
      );

      const refusedEdges = slot('edges');
      ok(refusedEdges, 'edges slot still renders after nodes refusal');
      equal(refusedEdges!.getAttribute('data-status'), 'filled', 'edges slot stays filled on nodes refusal');
      equal(refusedEdges!.getAttribute('data-envelope'), 'demo', 'edges keeps the demo claim on nodes refusal');
      ok(
        refusedEdges!.querySelector('[data-renderer-wired="true"] canvas') !== null,
        'edges canvas still mounts when nodes is refused',
      );
      logs.push('canvas2d-guards: edges slot still mounts canvas when nodes is refused');

      // Missing director → fail closed, no demo fallback, both slots refused.
      flushSync(() => {
        root.render(createElement(Canvas2dGuardSurface, { governanceDirector: null }));
      });
      await waitFor(
        () => surface()?.getAttribute('data-governance-state') === 'unavailable',
        'fail-closed unavailable state',
      );
      await flushAnimations();

      const unavailableSurface = surface();
      ok(unavailableSurface, 'fail-closed surface renders');
      equal(unavailableSurface!.getAttribute('data-status'), 'refused', 'unavailable surface is refused');
      equal(
        unavailableSurface!.getAttribute('data-refusal-reason'),
        GOVERNANCE_UNAVAILABLE_REASON,
        'unavailable surface names the missing-director reason',
      );
      for (const slotId of ['nodes', 'edges'] as const) {
        const failedSlot = slot(slotId);
        ok(failedSlot, `${slotId} fail-closed slot renders`);
        equal(failedSlot!.getAttribute('data-status'), 'refused', `${slotId} fails closed`);
        equal(
          failedSlot!.getAttribute('data-refusal-guard'),
          CANVAS2D_NODES_GUARD_ID,
          `${slotId} names the refusing guard`,
        );
        equal(
          failedSlot!.getAttribute('data-refusal-reason'),
          GOVERNANCE_UNAVAILABLE_REASON,
          `${slotId} names the missing-director reason`,
        );
        equal(failedSlot!.getAttribute('data-envelope'), 'demo', `${slotId} preserves the demo claim (F-1)`);
        equal(failedSlot!.querySelector('canvas'), null, `${slotId} mounts no canvas when unavailable`);
      }
      equal(container.querySelectorAll('canvas').length, 0, 'unavailable state mounts no canvas');
      logs.push('canvas2d-guards: missing director fails closed on both slots with no canvas');

      flushSync(() => root.unmount());
      await settle();
      equal(edgesCanvas!.isConnected, false, 'unmount removes the mounted edges canvas');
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
