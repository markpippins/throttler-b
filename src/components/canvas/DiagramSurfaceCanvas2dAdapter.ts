/**
 * Canvas2d adapter for `DiagramSurface`-shaped diagrams (atlas canvas slice).
 *
 * The React `DiagramSurface` component renders with the DOM. A `canvas2d`
 * slot cannot host DOM children, so this adapter is its imperative
 * replacement: one `<canvas>` per slot, node/edge drawing driven by
 * `RendererSlotHost` mount/update/dispose plus the slot's ephemeral token.
 *
 * Contract references: lifecycle note `dff46259` (sections 1–6, as
 * corrected by the implementer), renderer occupancy `typescript/projection-core/src/runtime/rendererHost.ts`.
 *
 * Design invariants:
 * - Creation inside `mount`, disposal inside `dispose`, both idempotent.
 * - Every mount owns its canvas, context, props, resize observer and pending
 *   animation frame, so two slots sharing one adapter id never collide.
 * - Canvas pixel size tracks container CSS size × devicePixelRatio; resize
 *   observation redraws without remounting.
 * - Drawing frames are coalesced: at most one frame is pending, previous
 *   frames are cancelled, and dispose cancels the pending frame.
 * - Every failure path is non-throwing: a missing 2d context or a missing
 *   DOM records `failed = true` and renders nothing, rather than crashing
 *   the host. The host renders the labelled refusal/caption outside the
 *   canvas (same tolerance as a `degraded-missing` slot).
 * - A token change is a redraw, never a remount.
 * - No pan/zoom/drag input handling: static positions only. Coordinates are
 *   read, never mutated; coordinate changes flow through the React surface.
 */

import type { EpistemicClaim, ImperativeRenderer, RendererAdapter } from '@nexus/projection-core';
import type { DiagramEdge, DiagramNode } from './DiagramSurface';
import { globalThemeRegistry } from '../../surface/core/themeRegistry';

/** The exact props payload `mount(container, props)` receives (lifecycle note §1). */
export interface CanvasDiagramProps {
  [key: string]: unknown;
  nodes?: readonly DiagramNode[];
  edges?: readonly DiagramEdge[];
  selectedId?: string;
  stateToken?: EpistemicClaim;
}

/** Stable per-widget adapter id; registry resolution is `id` + `kind`. */
export const DIAGRAM_SURFACE_CANVAS2D_ADAPTER_ID = 'diagram-surface-canvas2d';
export const DIAGRAM_SURFACE_CANVAS2D_KIND = 'canvas2d' as const;

type Ctx = {
  clearRect(x: number, y: number, w: number, h: number): void;
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  stroke(): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  roundRect?: unknown;
  fillRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  setLineDash(pattern: number[]): void;
  strokeStyle: string;
  fillStyle: string;
  lineWidth: number;
  font: string;
};

interface CanvasLike {
  width: number;
  height: number;
  style?: { width?: string; height?: string } | null;
  getContext(kind: string): Ctx | null;
}

interface ResizeObserverLike {
  observe(target: unknown): void;
  disconnect(): void;
}

interface ContainerLike {
  appendChild(child: unknown): unknown;
  removeChild(child: unknown): unknown;
  clientWidth?: number;
  clientHeight?: number;
  ownerDocument?: { createElement(tag: string): CanvasLike } | null;
  addEventListener?(type: string, listener: () => void): void;
  removeEventListener?(type: string, listener: () => void): void;
}

interface MountState {
  canvas: CanvasLike | null;
  ctx: Ctx | null;
  container: ContainerLike | null;
  props: CanvasDiagramProps;
  rafId: number;
  rafGeneration: number;
  disposed: boolean;
  drawCount: number;
  resizeObserver?: ResizeObserverLike;
  resizeListener?: () => void;
}

function parseDasharray(dasharray: string | undefined): number[] {
  if (!dasharray || dasharray === 'none') return [];
  const parts = dasharray.trim().split(/\s+/).map(Number);
  return parts.every((n) => Number.isFinite(n) && n > 0) ? parts : [];
}

function doc(): { createElement(tag: string): CanvasLike } | null {
  const d = (globalThis as unknown as Record<string, unknown>).document as
    | { createElement?: unknown }
    | undefined;
  if (d && typeof d.createElement === 'function') {
    return d as unknown as { createElement(tag: string): CanvasLike };
  }
  return null;
}

function pixelRatio(): number {
  const dpr = (globalThis as unknown as Record<string, unknown>).devicePixelRatio;
  return typeof dpr === 'number' && Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
}

/** Sizes the backing store from the container's CSS box × DPR, never the 300×150 default. */
function sizeCanvas(state: MountState): void {
  if (!state.canvas || !state.container) return;
  const dpr = pixelRatio();
  const cssWidth =
    typeof state.container.clientWidth === 'number' && Number.isFinite(state.container.clientWidth)
      ? state.container.clientWidth
      : 0;
  const cssHeight =
    typeof state.container.clientHeight === 'number' && Number.isFinite(state.container.clientHeight)
      ? state.container.clientHeight
      : 0;
  state.canvas.width = Math.max(1, Math.round(cssWidth * dpr));
  state.canvas.height = Math.max(1, Math.round(cssHeight * dpr));
  if (state.canvas.style) {
    state.canvas.style.width = cssWidth > 0 ? `${cssWidth}px` : '100%';
    state.canvas.style.height = cssHeight > 0 ? `${cssHeight}px` : '100%';
  }
}

/** One adapter instance per `adapterId`. Shared drawing logic, independent per-mount state. */
export function createDiagramSurfaceCanvas2dAdapter(
  id: string = DIAGRAM_SURFACE_CANVAS2D_ADAPTER_ID,
): RendererAdapter<CanvasDiagramProps> & { failed: boolean } {
  let failed = false;
  /** A token applied before any mount is consumed by the next mount. */
  let pendingToken: EpistemicClaim | undefined;
  const mounted = new Set<MountState>();

  function cancelPendingDraw(state: MountState): void {
    if (state.rafId < 0) return;
    const caf = (globalThis as unknown as Record<string, unknown>).cancelAnimationFrame;
    if (typeof caf === 'function') {
      (caf as (frameId: number) => void).call(globalThis, state.rafId);
    }
    state.rafId = -1;
  }

  function scheduleDraw(state: MountState): void {
    if (state.disposed) return;
    const raf = (globalThis as unknown as Record<string, unknown>).requestAnimationFrame;
    if (typeof raf === 'function') {
      cancelPendingDraw(state);
      const generation = ++state.rafGeneration;
      state.rafId = (raf as (cb: () => void) => number).call(globalThis, () => {
        if (state.disposed || generation !== state.rafGeneration) return;
        state.rafId = -1;
        draw(state);
      });
    } else {
      draw(state);
    }
  }

  function draw(state: MountState): void {
    const ctx = state.ctx;
    const canvas = state.canvas;
    if (!ctx || !canvas) return;
    const nodes = state.props.nodes ?? [];
    const edges = state.props.edges ?? [];
    try {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const dpr = pixelRatio();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const byId = new Map(nodes.map((n) => [n.id, n]));
      const treatment = state.props.stateToken
        ? globalThemeRegistry.getActiveTheme().stateTokens[state.props.stateToken]
        : undefined;
      const tokenColor = treatment?.color ?? '#64748b';
      const tokenDash = treatment ? parseDasharray(treatment.strokeDasharray) : [];
      const nodeColor = (n: DiagramNode): { color: string; dash: number[] } => {
        if (n.isHollow) return { color: '#f59e0b', dash: [5, 4] };
        if (n.statusBadge) return { color: '#34d399', dash: [] };
        return { color: tokenColor, dash: tokenDash };
      };

      for (const edge of edges) {
        const src = byId.get(edge.source);
        const tgt = byId.get(edge.target);
        if (!src || !tgt) continue;
        const x1 = src.x + (src.width ?? 200) / 2;
        const y1 = src.y + (src.height ?? 88) / 2;
        const x2 = tgt.x + (tgt.width ?? 200) / 2;
        const y2 = tgt.y + (tgt.height ?? 88) / 2;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.strokeStyle = edge.isLineageGap
          ? '#f59e0b'
          : state.props.selectedId === edge.id
            ? '#34d399'
            : '#475569';
        ctx.lineWidth = state.props.selectedId === edge.id ? 2.5 : 1.5;
        ctx.setLineDash(edge.isLineageGap ? [5, 4] : []);
        ctx.stroke();
      }

      for (const node of nodes) {
        const w = node.width ?? 200;
        const h = node.height ?? 88;
        const { color, dash } = nodeColor(node);
        const selected = state.props.selectedId === node.id;
        ctx.strokeStyle = color;
        ctx.setLineDash(dash);
        ctx.lineWidth = selected ? 2.5 : 1.5;
        ctx.strokeRect(node.x, node.y, w, h);
        ctx.fillStyle = color;
        ctx.font = '12px monospace';
        ctx.fillText(node.label, node.x + 8, node.y + 16);
        ctx.setLineDash([]);
      }
      state.drawCount += 1;
    } catch {
      // Drawing must never throw into the host (lifecycle note §2).
      failed = true;
    }
  }

  function disposeMount(state: MountState): void {
    if (state.disposed) return;
    state.disposed = true;
    state.rafGeneration += 1;
    cancelPendingDraw(state);
    mounted.delete(state);
    state.resizeObserver?.disconnect();
    state.resizeObserver = undefined;
    if (state.resizeListener && state.container?.removeEventListener) {
      state.container.removeEventListener('resize', state.resizeListener);
    }
    state.resizeListener = undefined;
    try {
      if (state.container && state.canvas) state.container.removeChild(state.canvas);
    } catch {
      // Already detached: disposal is still complete.
    }
    state.canvas = null;
    state.ctx = null;
    state.props = {};
  }

  const adapter: RendererAdapter<CanvasDiagramProps> & { failed: boolean } = {
    id,
    kind: 'canvas2d',
    get failed() {
      return failed;
    },
    mount(container: unknown, props: CanvasDiagramProps = {}): ImperativeRenderer<CanvasDiagramProps> {
      failed = false;
      const c = container as ContainerLike | null;
      const owner = c?.ownerDocument ?? doc();
      const { stateToken: propToken, ...restProps } = props;
      // A token set before mount survives the mount-args merge and is consumed by this mount.
      const initialToken = propToken ?? pendingToken;
      pendingToken = undefined;
      const state: MountState = {
        canvas: null,
        ctx: null,
        container: c ?? null,
        props: initialToken !== undefined ? { ...restProps, stateToken: initialToken } : { ...restProps },
        rafId: -1,
        rafGeneration: 0,
        disposed: false,
        drawCount: 0,
      };
      const noop = (): ImperativeRenderer<CanvasDiagramProps> => ({
        update() {},
        dispose() {},
      });

      if (!owner || !c || typeof c.appendChild !== 'function') {
        // SSR / no-DOM: record failure, return a no-op renderer (failed=true).
        failed = true;
        state.disposed = true;
        return noop();
      }

      try {
        const canvas = owner.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          failed = true;
          state.disposed = true;
          return noop();
        }
        state.canvas = canvas;
        state.ctx = ctx;
        c.appendChild(canvas);
      } catch {
        failed = true;
        state.disposed = true;
        return noop();
      }

      sizeCanvas(state);
      mounted.add(state);

      const ResizeObserverCtor = (globalThis as unknown as Record<string, unknown>).ResizeObserver;
      if (typeof ResizeObserverCtor === 'function') {
        try {
          const observer = new (ResizeObserverCtor as new (
            callback: () => void,
          ) => ResizeObserverLike)(() => {
            if (state.disposed) return;
            sizeCanvas(state);
            scheduleDraw(state);
          });
          state.resizeObserver = observer;
          observer.observe(c);
        } catch {
          state.resizeObserver = undefined;
        }
      }
      if (!state.resizeObserver && typeof c.addEventListener === 'function') {
        state.resizeListener = () => {
          if (state.disposed) return;
          sizeCanvas(state);
          scheduleDraw(state);
        };
        c.addEventListener('resize', state.resizeListener);
      }

      scheduleDraw(state);

      return {
        update(next: CanvasDiagramProps = {}) {
          if (state.disposed) return;
          state.props = { ...state.props, ...next };
          scheduleDraw(state);
        },
        dispose() {
          disposeMount(state);
        },
      };
    },
    applyStateToken(token: EpistemicClaim) {
      // A token set before any mount is applied to the next mount. Mounted
      // renderers receive their own slot's token through mount props or
      // update, so a shared adapter never broadcasts one slot's claim to another.
      if (mounted.size === 0) pendingToken = token;
    },
  };

  return adapter;
}
