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
 * - Every failure path is non-throwing: a missing 2d context or a missing
 *   DOM records `failed = true` and renders nothing, rather than crashing
 *   the host. The host renders the labelled refusal/caption outside the
 *   canvas (same tolerance as a `degraded-missing` slot).
 * - A token change is a redraw, never a remount.
 * - No pan/zoom/drag input handling: static positions only. Coordinates are
 *   read, never mutated; coordinate changes flow through the React surface.
 */

import type {
  ImperativeRenderer,
  RendererAdapter,
} from '../../../typescript/projection-core/src/runtime/rendererHost.js';
import type { EpistemicClaim } from '../../../typescript/projection-core/src/types/composition.js';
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
  getContext(kind: string): Ctx | null;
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

/** One adapter instance per `adapterId`. Shared drawing logic, independent canvases. */
export function createDiagramSurfaceCanvas2dAdapter(
  id: string = DIAGRAM_SURFACE_CANVAS2D_ADAPTER_ID,
): RendererAdapter<CanvasDiagramProps> & { failed: boolean } {
  const state = {
    failed: false,
    canvas: null as CanvasLike | null,
    ctx: null as Ctx | null,
    container: null as ContainerLike | null,
    props: {} as CanvasDiagramProps,
    token: undefined as EpistemicClaim | undefined,
    rafId: -1,
    disposed: true,
    drawCount: 0,
  };

  function scheduleDraw(): void {
    if (state.disposed) return;
    const raf = (globalThis as unknown as Record<string, unknown>).requestAnimationFrame;
    if (typeof raf === 'function') {
      state.rafId = (raf as (cb: () => void) => number).call(globalThis, () => {
        if (state.disposed) return;
        state.rafId = -1;
        draw();
      });
    } else {
      draw();
    }
  }

  function draw(): void {
    const ctx = state.ctx;
    const canvas = state.canvas;
    if (!ctx || !canvas) return;
    const nodes = state.props.nodes ?? [];
    const edges = state.props.edges ?? [];
    try {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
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
      state.failed = true;
    }
  }

  function merge(next: CanvasDiagramProps): void {
    state.props = { ...state.props, ...next };
  }

  const adapter: RendererAdapter<CanvasDiagramProps> & { failed: boolean } = {
    id,
    kind: 'canvas2d',
    get failed() {
      return state.failed;
    },
    mount(container: unknown, props: CanvasDiagramProps = {}): ImperativeRenderer<CanvasDiagramProps> {
      // A token set before mount (applyStateToken while unmounted) survives the
      // mount-args merge: the adapter records it and the first draw uses it.
      state.props = { ...(state.token ? { stateToken: state.token } : {}), ...props };
      state.token = props.stateToken ?? state.token;
      const c = container as ContainerLike | null;
      const owner = c?.ownerDocument ?? doc();
      state.container = c ?? null;
      state.failed = false;

      if (!owner || !c || typeof c.appendChild !== 'function') {
        // SSR / no-DOM: record failure, return a no-op renderer (failed=true).
        state.failed = true;
        state.disposed = false;
        return {
          update() {},
          dispose() {},
        };
      }

      try {
        const canvas = owner.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          state.failed = true;
          state.disposed = false;
          return {
            update() {},
            dispose() {},
          };
        }
        state.canvas = canvas;
        state.ctx = ctx;
        c.appendChild(canvas);
        state.disposed = false;
        scheduleDraw();
      } catch {
        state.failed = true;
        state.disposed = false;
        return {
          update() {},
          dispose() {},
        };
      }

      let lastResize = 0;
      const onResize = (): void => {
        const now = Date.now();
        if (now - lastResize < 100) return;
        lastResize = now;
        scheduleDraw();
      };
      if (typeof c.addEventListener === 'function') c.addEventListener('resize', onResize);

      return {
        update(next: CanvasDiagramProps = {}) {
          if (state.disposed) return;
          merge(next);
          scheduleDraw();
        },
        dispose() {
          if (state.disposed) return;
          state.disposed = true;
          const caf = (globalThis as unknown as Record<string, unknown>).cancelAnimationFrame;
          if (typeof caf === 'function' && state.rafId >= 0) {
            (caf as (id: number) => void).call(globalThis, state.rafId);
            state.rafId = -1;
          }
          if (typeof c.removeEventListener === 'function') {
            c.removeEventListener('resize', onResize);
          }
          try {
            if (state.container && state.canvas) state.container.removeChild(state.canvas);
          } catch {
            // Already detached: disposal is still complete.
          }
          state.canvas = null;
          state.ctx = null;
          state.props = {};
        },
      };
    },
    applyStateToken(token: EpistemicClaim) {
      state.token = token;
      merge({ stateToken: token });
      if (!state.disposed) scheduleDraw();
    },
  };

  return adapter;
}
