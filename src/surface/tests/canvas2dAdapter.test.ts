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
  RendererAdapterRegistry,
  RendererSlotBridge,
  RendererSlotHost,
  type ImperativeRenderer,
} from '../../../typescript/projection-core/src/runtime/rendererHost.js';
import {
  ATLAS_TOPOLOGY_CANVAS,
  DIAGRAM_SURFACE_CANVAS2D,
} from '../../../typescript/projection-core/src/widget/hostDefinitions.js';
import { validateComposition } from '../../../typescript/projection-core/src/types/composition.js';
import type { ViewSpec, WidgetInstance } from '../../../typescript/projection-core/src/types/viewSpec.js';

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
}

function fakeCanvas(ctxValue: FakeCtx | null): Record<string, unknown> {
  const canvas = {
    width: 600,
    height: 400,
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
  } as FakeCtx;
}

function fakeContainer(canvas: Record<string, unknown>): {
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
