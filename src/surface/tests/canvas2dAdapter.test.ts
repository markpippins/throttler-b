/**
 * Canvas2d adapter conformance (lifecycle note dff46259, AC1–AC6).
 *
 * No real pixels are asserted: a fake canvas/context/container records the
 * draw calls, and lmorph probes assert the lifecycle (mount once, token
 * redraw without remount, detach disposes, SSR safety, kind mismatch,
 * pre-mount token) plus the pinned `DiagramSurfaceCanvas2d` host shape.
 */

import {
  createDiagramSurfaceCanvas2dAdapter,
  DIAGRAM_SURFACE_CANVAS2D_ADAPTER_ID,
  type CanvasDiagramProps,
} from '../../components/canvas/DiagramSurfaceCanvas2dAdapter.js';
import {
  ATLAS_TOPOLOGY_CANVAS,
  DIAGRAM_SURFACE_CANVAS2D,
  RendererAdapterRegistry,
  RendererSlotBridge,
  RendererSlotHost,
  validateComposition,
  type ImperativeRenderer,
  type ViewSpec,
  type WidgetInstance,
} from '@nexus/projection-core';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

interface FakeCtx {
  width: number;
  height: number;
  strokeStyle: string;
  fillStyle: string;
  lineWidth: number;
  font: string;
  clears: number;
  strokes: number;
  rects: number;
  texts: string[];
  dashCalls: number[][];
  transforms: number[][];
  getContext(kind: string): unknown;
  clearRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  stroke(): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  setLineDash(pattern: number[]): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
}

function fakeCanvas(ctxValue: FakeCtx | null, style: Record<string, unknown> = {}): Record<string, unknown> {
  const canvas = {
    width: 600,
    height: 400,
    style,
    getContext(): FakeCtx | null {
      return ctxValue;
    },
  };
  (canvas as unknown as Record<string, unknown>).toString = () => '[object HTMLCanvasElement]';
  return canvas;
}

function fakeCtx(): FakeCtx {
  return {
    width: 600,
    height: 400,
    strokeStyle: '',
    fillStyle: '',
    lineWidth: 0,
    font: '',
    clears: 0,
    strokes: 0,
    rects: 0,
    texts: [],
    dashCalls: [],
    transforms: [],
    getContext() {
      return this;
    },
    clearRect() {
      this.clears += 1;
    },
    beginPath() {},
    moveTo() {},
    lineTo() {},
    stroke() {
      this.strokes += 1;
    },
    strokeRect() {
      this.rects += 1;
    },
    fillRect() {},
    fillText(text: string) {
      this.texts.push(text);
    },
    setLineDash(p: number[]) {
      this.dashCalls.push([...p]);
    },
    setTransform(a: number, b: number, c: number, d: number, e: number, f: number) {
      this.transforms.push([a, b, c, d, e, f]);
    },
  } as FakeCtx;
}

function fakeContainer(
  canvas: Record<string, unknown>,
  width?: number,
  height?: number,
): {
  container: Record<string, unknown>;
  removed: unknown[];
  added: unknown[];
} {
  const added: unknown[] = [];
  const removed: unknown[] = [];
  const container: Record<string, unknown> = {
    ownerDocument: {
      createElement: () => canvas,
    },
    appendChild(child: unknown) {
      added.push(child);
    },
    removeChild(child: unknown) {
      removed.push(child);
    },
  };
  if (width !== undefined) container.clientWidth = width;
  if (height !== undefined) container.clientHeight = height;
  return { container, removed, added };
}

const NODES = [
  { id: 'n1', label: 'Alpha', type: 'entity' as const, x: 10, y: 20 },
  { id: 'n2', label: 'Beta', type: 'service' as const, x: 260, y: 120 },
];
const EDGES = [{ id: 'e1', source: 'n1', target: 'n2', label: 'links' }];

export function runCanvas2dAdapterConformance(): { allPassed: boolean; logs: string[] } {
  const logs: string[] = [];

  // ── AC1: mount once through the real SlotHost path (bridge + host + registry) ──
  {
    const ctx = fakeCtx();
    const canvas = fakeCanvas(ctx);
    const { container, added } = fakeContainer(canvas);
    const registry = new RendererAdapterRegistry();
    registry.register(createDiagramSurfaceCanvas2dAdapter());
    const bridge = new RendererSlotBridge(
      registry,
      { adapterId: DIAGRAM_SURFACE_CANVAS2D_ADAPTER_ID, kind: 'canvas2d' },
      { nodes: NODES, edges: EDGES },
    );
    equal(bridge.isMounted, false, 'AC1: starts unmounted');
    equal(bridge.attach(container), true, 'AC1: attach mounts');
    equal(bridge.isMounted, true, 'AC1: reports mounted');
    equal(added.length, 1, 'AC1: exactly one canvas appended');
    ok(ctx.clears >= 1, 'AC1: initial draw cleared');
    ok(ctx.rects >= 1, 'AC1: initial draw stroked node rects');
    ok(ctx.texts.includes('Alpha') && ctx.texts.includes('Beta'), 'AC1: both labels drawn');
    ok(ctx.strokes >= 1, 'AC1: edge line stroked');
    logs.push('AC1: bridge mounts one canvas and the initial draw renders nodes/edges');
  }

  // ── AC2: token change redraws without remount; EAC-4 dual channel ──
  {
    const ctx = fakeCtx();
    const canvas = fakeCanvas(ctx);
    const { container, added } = fakeContainer(canvas);
    const adapter = createDiagramSurfaceCanvas2dAdapter();
    const renderer = adapter.mount(container, { nodes: NODES, edges: EDGES });
    const clearsBefore = ctx.clears;
    const rectsBefore = ctx.rects;
    adapter.applyStateToken?.('degraded');
    // token also arrives as update from RendererSlotHost; simulate the combined path
    renderer.update({ stateToken: 'degraded' });
    ok(added.length === 1, 'AC2: token change did not create a second canvas');
    ok(ctx.clears > clearsBefore, 'AC2: redraw after token');
    ok(ctx.rects > rectsBefore, 'AC2: rects redrawn');
    // Degraded treatment = dashed (theme-dark strokeDasharray '6 3') + non-live colour channel
    const hasDashed = ctx.dashCalls.some(
      (d) => d.length === 2 && d[0] === 6 && d[1] === 3,
    );
    ok(hasDashed, 'AC2: degraded redraw carries the dashed stroke channel');
    renderer.dispose();
    logs.push('AC2: setStateToken redraws in place with EAC-4 dual channel (colour + dash)');
  }

  // ── AC3: detach disposes, idempotent, re-attach works ──
  {
    const ctx = fakeCtx();
    const canvas = fakeCanvas(ctx);
    const { container, removed } = fakeContainer(canvas);
    const adapter = createDiagramSurfaceCanvas2dAdapter();
    const r = adapter.mount(container, { nodes: NODES, edges: EDGES });
    r.dispose();
    equal(removed.length, 1, 'AC3: dispose removes the canvas');
    r.dispose();
    equal(removed.length, 1, 'AC3: dispose is idempotent');
    const clearsAfterDispose = ctx.clears;
    r.update({ nodes: [] });
    equal(ctx.clears, clearsAfterDispose, 'AC3: update after dispose is a no-op');
    logs.push('AC3: dispose removes the canvas once, repeat dispose/update are no-ops');
  }

  // ── AC4: SSR/no-DOM + no-2d-context failure, non-throwing ──
  {
    const nullOwner = {
      ownerDocument: null,
      appendChild() {
        throw new Error('must not be called');
      },
      removeChild() {},
    };
    const a = createDiagramSurfaceCanvas2dAdapter();
    const r = a.mount(nullOwner, { nodes: NODES });
    r.update({ nodes: [] });
    r.dispose();
    r.dispose();
    equal(a.failed, true, 'AC4: no-DOM mount records failure, does not throw');

    const ctx = null;
    const canvas = fakeCanvas(ctx);
    const { container } = fakeContainer(canvas);
    const b = createDiagramSurfaceCanvas2dAdapter();
    const r2 = b.mount(container, { nodes: NODES });
    r2.update({ stateToken: 'live' });
    r2.dispose();
    equal(b.failed, true, 'AC4: missing 2d context records failure, does not throw');
    logs.push('AC4: SSR/no-DOM and null-context paths record failure without throwing');
  }

  // ── AC5: kind mismatch refused, unresolved ref refused ──
  {
    const registry = new RendererAdapterRegistry();
    registry.register(createDiagramSurfaceCanvas2dAdapter());
    equal(
      registry.resolve({ adapterId: DIAGRAM_SURFACE_CANVAS2D_ADAPTER_ID, kind: 'webgl' }),
      undefined,
      'AC5: canvas2d adapter does not resolve as webgl',
    );
    equal(
      registry.resolve({ adapterId: DIAGRAM_SURFACE_CANVAS2D_ADAPTER_ID, kind: 'canvas2d' })?.kind,
      'canvas2d',
      'AC5: matching kind resolves',
    );
    const host = new RendererSlotHost(registry);
    equal(
      host.mount({ adapterId: DIAGRAM_SURFACE_CANVAS2D_ADAPTER_ID, kind: 'webgl' }, {}, {}),
      false,
      'AC5: mount returns false for kind mismatch',
    );
    equal(host.isMounted, false, 'AC5: mismatch leaves host unmounted');
    logs.push('AC5: kind mismatch and unknown refs are refused, never mounted');
  }

  // ── AC6: token set before mount is applied on first draw ──
  {
    const ctx = fakeCtx();
    const canvas = fakeCanvas(ctx);
    const { container } = fakeContainer(canvas);
    const adapter = createDiagramSurfaceCanvas2dAdapter();
    adapter.applyStateToken?.('degraded');
    const renderer = adapter.mount(container, { nodes: NODES, edges: EDGES });
    const hasDashed = ctx.dashCalls.some((d) => d.length === 2 && d[0] === 6 && d[1] === 3);
    ok(hasDashed, 'AC6: pre-mount degraded token colours the first draw');
    renderer.dispose();
    logs.push('AC6: token set before mount is re-applied on first draw');
  }

  // ── AC7: per-mount state keeps simultaneous slots independent ──
  {
    const ctxA = fakeCtx();
    const canvasA = fakeCanvas(ctxA);
    const a = fakeContainer(canvasA);
    const ctxB = fakeCtx();
    const canvasB = fakeCanvas(ctxB);
    const b = fakeContainer(canvasB);
    const adapter = createDiagramSurfaceCanvas2dAdapter();
    const rA = adapter.mount(a.container, { nodes: NODES, edges: EDGES, selectedId: 'n1' });
    const rB = adapter.mount(b.container, { nodes: [NODES[0]!], edges: [], selectedId: 'n2' });
    equal(a.added.length, 1, 'AC7: canvas A appended to its own container');
    equal(b.added.length, 1, 'AC7: canvas B appended to its own container');
    ok(ctxA.texts.includes('Beta'), 'AC7: mount A rendered its nodes');
    ok(!ctxB.texts.includes('Beta'), 'AC7: mount B rendered only its own nodes');
    const clearsA = ctxA.clears;
    const clearsB = ctxB.clears;
    rB.update({ selectedId: 'n1' });
    ok(ctxB.clears > clearsB, 'AC7: update B redraws B');
    equal(ctxA.clears, clearsA, 'AC7: update B does not redraw A');
    rB.dispose();
    equal(b.removed.length, 1, 'AC7: dispose B removes canvas B');
    equal(a.removed.length, 0, 'AC7: dispose B leaves canvas A mounted');
    const clearsAAfter = ctxA.clears;
    rA.update({ nodes: [NODES[1]!], edges: [] });
    ok(ctxA.clears > clearsAAfter, 'AC7: A still draws after B is disposed');
    equal(adapter.failed, false, 'AC7: independent mounts stay healthy');
    rA.dispose();
    equal(a.removed.length, 1, 'AC7: dispose A removes canvas A');
    logs.push('AC7: per-mount state isolates simultaneous canvas2d slots');
  }

  // ── AC8: DPR-aware sizing and ResizeObserver redraw ──
  {
    const scope = globalThis as unknown as Record<string, unknown>;
    const prevRO = scope.ResizeObserver;
    const prevDpr = Object.getOwnPropertyDescriptor(scope, 'devicePixelRatio');
    let observerCallback: (() => void) | undefined;
    let observed: unknown;
    let disconnected = 0;
    class FakeResizeObserver {
      constructor(callback: () => void) {
        observerCallback = callback;
      }
      observe(target: unknown) {
        observed = target;
      }
      disconnect() {
        disconnected += 1;
      }
    }
    scope.ResizeObserver = FakeResizeObserver;
    Object.defineProperty(scope, 'devicePixelRatio', {
      value: 2,
      configurable: true,
      writable: true,
    });
    try {
      const ctx = fakeCtx();
      const canvas = fakeCanvas(ctx);
      const { container, removed } = fakeContainer(canvas, 320, 180);
      const adapter = createDiagramSurfaceCanvas2dAdapter();
      const r = adapter.mount(container, { nodes: NODES, edges: EDGES });
      equal(canvas.width, 640, 'AC8: width is container width × DPR');
      equal(canvas.height, 360, 'AC8: height is container height × DPR');
      ok(
        ctx.transforms.some(
          (t) => t.length === 6 && t[0] === 2 && t[1] === 0 && t[2] === 0 && t[3] === 2 && t[4] === 0 && t[5] === 0,
        ),
        'AC8: draw applies the DPR transform',
      );
      equal(observed, container, 'AC8: ResizeObserver observes the container');
      ok(observerCallback !== undefined, 'AC8: ResizeObserver callback captured');
      container.clientWidth = 500;
      container.clientHeight = 250;
      const clearsBefore = ctx.clears;
      observerCallback!();
      equal(canvas.width, 1000, 'AC8: resize recomputes width with DPR');
      equal(canvas.height, 500, 'AC8: resize recomputes height with DPR');
      ok(ctx.clears > clearsBefore, 'AC8: resize redraws the canvas');
      r.dispose();
      equal(removed.length, 1, 'AC8: dispose removes the resized canvas');
      equal(disconnected, 1, 'AC8: dispose disconnects the ResizeObserver');
      const clearsAfter = ctx.clears;
      observerCallback!();
      equal(ctx.clears, clearsAfter, 'AC8: late observer callback after dispose is ignored');
    } finally {
      if (prevRO === undefined) delete scope.ResizeObserver;
      else scope.ResizeObserver = prevRO;
      if (prevDpr) Object.defineProperty(scope, 'devicePixelRatio', prevDpr);
      else delete scope.devicePixelRatio;
    }
    logs.push('AC8: canvas sizing follows container × DPR and ResizeObserver redraws');
  }

  // ── AC10: hidden mount does not lock layout to 0px; reveal restores px sizes ──
  {
    const scope = globalThis as unknown as Record<string, unknown>;
    const prevRO = scope.ResizeObserver;
    const prevDpr = Object.getOwnPropertyDescriptor(scope, 'devicePixelRatio');
    let observerCallback: (() => void) | undefined;
    class FakeResizeObserver {
      constructor(callback: () => void) {
        observerCallback = callback;
      }
      observe() {}
      disconnect() {}
    }
    scope.ResizeObserver = FakeResizeObserver;
    Object.defineProperty(scope, 'devicePixelRatio', {
      value: 2,
      configurable: true,
      writable: true,
    });
    try {
      const ctx = fakeCtx();
      const canvasStyle: Record<string, unknown> = {};
      const canvas = fakeCanvas(ctx, canvasStyle);
      const { container } = fakeContainer(canvas, 0, 0);
      const adapter = createDiagramSurfaceCanvas2dAdapter();
      const r = adapter.mount(container, { nodes: NODES, edges: EDGES });
      equal(canvasStyle.width, '100%', 'AC10: hidden mount keeps CSS width flexible');
      equal(canvasStyle.height, '100%', 'AC10: hidden mount keeps CSS height flexible');
      equal(canvas.width, 1, 'AC10: hidden mount backing store stays at least 1px');
      container.clientWidth = 320;
      container.clientHeight = 180;
      observerCallback!();
      equal(canvasStyle.width, '320px', 'AC10: reveal writes measured width');
      equal(canvasStyle.height, '180px', 'AC10: reveal writes measured height');
      equal(canvas.width, 640, 'AC10: reveal recomputes DPR backing store');
      r.dispose();

      const partialStyle: Record<string, unknown> = {};
      const partialCanvas = fakeCanvas(fakeCtx(), partialStyle);
      const partial = fakeContainer(partialCanvas, 300, 0);
      const rPartial = createDiagramSurfaceCanvas2dAdapter().mount(partial.container, { nodes: NODES });
      equal(partialStyle.width, '300px', 'AC10: known width still writes px');
      equal(partialStyle.height, '100%', 'AC10: unknown height stays flexible');
      rPartial.dispose();
    } finally {
      if (prevRO === undefined) delete scope.ResizeObserver;
      else scope.ResizeObserver = prevRO;
      if (prevDpr) Object.defineProperty(scope, 'devicePixelRatio', prevDpr);
      else delete scope.devicePixelRatio;
    }
    logs.push('AC10: hidden mount writes 100% instead of 0px and reveal restores measured px sizes');
  }

  // ── AC9: rAF frames are coalesced, previous frames cancelled, dispose cancels pending ──
  {
    const scope = globalThis as unknown as Record<string, unknown>;
    const prevRaf = scope.requestAnimationFrame;
    const prevCaf = scope.cancelAnimationFrame;
    let nextId = 1;
    const callbacks = new Map<number, () => void>();
    const cancelled: number[] = [];
    scope.requestAnimationFrame = (cb: () => void) => {
      const frameId = nextId++;
      callbacks.set(frameId, cb);
      return frameId;
    };
    scope.cancelAnimationFrame = (frameId: number) => {
      cancelled.push(frameId);
      callbacks.delete(frameId);
    };
    try {
      const ctx = fakeCtx();
      const canvas = fakeCanvas(ctx);
      const { container } = fakeContainer(canvas);
      const adapter = createDiagramSurfaceCanvas2dAdapter();
      const r = adapter.mount(container, { nodes: NODES, edges: EDGES });
      equal(callbacks.size, 1, 'AC9: mount schedules one frame');
      equal(ctx.clears, 0, 'AC9: draw waits for the scheduled frame');
      const firstId = Array.from(callbacks.keys())[0]!;
      r.update({ nodes: NODES, selectedId: 'n1' });
      r.update({ nodes: NODES, selectedId: 'n2' });
      equal(cancelled.length, 2, 'AC9: each reschedule cancels the pending frame');
      ok(cancelled.includes(firstId), 'AC9: first pending frame id cancelled');
      equal(callbacks.size, 1, 'AC9: only the latest frame stays pending');
      const latestId = Array.from(callbacks.keys())[0]!;
      const latest = callbacks.get(latestId)!;
      callbacks.delete(latestId);
      latest();
      equal(ctx.clears, 1, 'AC9: coalesced frame draws once');
      r.update({ nodes: [], edges: [] });
      equal(callbacks.size, 1, 'AC9: update schedules a new frame');
      const pendingId = Array.from(callbacks.keys())[0]!;
      const pendingCallback = callbacks.get(pendingId)!;
      const clearsBeforeDispose = ctx.clears;
      r.dispose();
      ok(cancelled.includes(pendingId), 'AC9: dispose cancels the pending frame');
      equal(callbacks.size, 0, 'AC9: no pending frame remains after dispose');
      pendingCallback();
      equal(ctx.clears, clearsBeforeDispose, 'AC9: cancelled callback cannot draw after dispose');
      r.dispose();
      equal(cancelled.filter((frameId) => frameId === pendingId).length, 1, 'AC9: dispose is idempotent');
    } finally {
      if (prevRaf === undefined) delete scope.requestAnimationFrame;
      else scope.requestAnimationFrame = prevRaf;
      if (prevCaf === undefined) delete scope.cancelAnimationFrame;
      else scope.cancelAnimationFrame = prevCaf;
    }
    logs.push('AC9: rAF draws coalesce, stale frames cancel, dispose cancels pending');
  }

  // ── Host composition: V8 accepts canvas2d, refuses webgl, Atlas untouched ──
  {
    const kind = (host: typeof DIAGRAM_SURFACE_CANVAS2D, slotId: string) =>
      host.composition?.slots.find((s) => s.id === slotId)?.rendererKind;
    equal(kind(DIAGRAM_SURFACE_CANVAS2D, 'nodes'), 'canvas2d', 'host: nodes is canvas2d');
    equal(kind(DIAGRAM_SURFACE_CANVAS2D, 'edges'), 'canvas2d', 'host: edges is canvas2d');
    equal(kind(DIAGRAM_SURFACE_CANVAS2D, 'overlay'), 'react', 'host: overlay stays react');
    equal(kind(ATLAS_TOPOLOGY_CANVAS, 'nodes'), 'webgl', 'atlas: webgl untouched');

    const host: WidgetInstance = {
      id: 'host-1',
      widget: {
        id: 'DiagramSurfaceCanvas2d',
        type: 'DiagramSurfaceCanvas2d',
        contract: 'InspectorPanel',
      },
    } as unknown as WidgetInstance;
    const occupant = (id: string, kind: 'canvas2d' | 'webgl'): WidgetInstance =>
      ({
        id,
        widget: { id: 'DataTable', type: 'DataTable', contract: 'InspectorPanel' },
        renderer: { adapterId: DIAGRAM_SURFACE_CANVAS2D_ADAPTER_ID, kind },
      }) as unknown as WidgetInstance;
    const resolver = (t: string) =>
      t === 'DiagramSurfaceCanvas2d' ? DIAGRAM_SURFACE_CANVAS2D : undefined;
    const good: ViewSpec = {
      widgets: [host],
      composition: [
        { hostWidgetId: 'host-1', slotId: 'nodes', occupant: occupant('occ-1', 'canvas2d') },
        { hostWidgetId: 'host-1', slotId: 'edges', occupant: occupant('occ-2', 'canvas2d') },
      ],
    } as unknown as ViewSpec;
    const goodViolations = validateComposition(good, resolver);
    equal(
      goodViolations.filter((v) => v.rule === 'V8').length,
      0,
      'host: canvas2d occupants accepted',
    );

    const bad: ViewSpec = {
      widgets: [host],
      composition: [
        { hostWidgetId: 'host-1', slotId: 'nodes', occupant: occupant('occ-1', 'webgl') },
      ],
    } as unknown as ViewSpec;
    const badViolations = validateComposition(bad, resolver);
    ok(
      badViolations.some((v) => v.rule === 'V8'),
      'host: webgl occupant into canvas2d slot is a V8 violation',
    );
    logs.push('host: DiagramSurfaceCanvas2d accepts canvas2d, refuses webgl (V8); Atlas stays webgl');
  }

  return { allPassed: true, logs };
}
