/**
 * SurfaceMountHost — Phase 5 slice P5-F ("Mount as Full View"), host-side.
 *
 * `ViewSpecRuntime` is projection-core's public mount contract. P5-E made
 * every authored surface compile to registered widget types and refuses
 * incomplete specs before they reach a host; this module is the host that
 * actually mounts one.
 *
 * Under decision 080eb94e option C the runtime renders its registered
 * generic widget implementations (`Data Table: …`, `Kanban Board: …`), not
 * the five relic components. P5-H adds the host widget-implementation seam
 * (`hostWidgetSeam.ts`): the mount passes a registry containing the core
 * defaults plus every host registration through the runtime's additive
 * `RuntimeOptions.widgetRegistry` option, so a host-contributed widget
 * resolves and renders exactly like a default one — and a spec naming one
 * is no longer refused as incomplete.
 *
 * Invariants:
 * - Only a `validateViewSpec`-clean, completeness-verified spec is mounted
 *   (the caller passes `compileBuilderSurface(...).viewSpec`).
 * - After mount, every compiled widget must exist AND report mounted, and
 *   every layout node must own an element; otherwise the mount is torn down
 *   and refused with `INCOMPLETE_MOUNT`.
 * - `destroy()` is idempotent and empties the container, so exit/remount is
 *   deterministic.
 */

import {
  ViewSpecRuntime,
  type RuntimeView,
  type RuntimeWidget,
  type ViewSpec,
} from '@nexus/projection-core';
import { SurfaceBuilderError } from './surfaceBuilderModel';
import { createHostWidgetRegistry, disposeHostWidgets } from './hostWidgetSeam';
import {
  hydrateEventWiring,
  type EventWiring,
  type WireEdge,
  type WireHydrationReport,
} from './surfaceEventWiring';
import type { GridSplit, SurfaceLayoutModel } from './surfaceLayoutModel';

export interface MountBuilderSurfaceOptions {
  /** Persisted edges to validate and hydrate for this mounted view. */
  edges?: readonly WireEdge[];
  /**
   * Authored layout model whose region splits are applied as CSS grid tracks
   * to the mounted runtime region containers after a successful mount. When
   * omitted, the mounted view keeps the plain block-region fallback.
   */
  layoutModel?: SurfaceLayoutModel;
}

/** Gap used by both the builder preview and the mounted view grid tracks. */
const GRID_SPLIT_GAP = '8px';
/** Minimum track extent so an empty split grid is still visibly present. */
const GRID_SPLIT_MIN_HEIGHT = '4rem';

/**
 * Deterministic CSS grid style for one authored split: fractions are emitted
 * as authored (`0.5fr 0.5fr`), columns fill left-to-right in rows, and rows
 * fill top-to-bottom in columns. Shared by the builder preview and the
 * mounted full view so both render identical track rules.
 */
export function gridSplitStyle(split: GridSplit): {
  display: 'grid';
  gridTemplateColumns?: string;
  gridTemplateRows?: string;
  gridAutoFlow: 'row' | 'column';
  gap: string;
  minHeight: string;
} {
  const tracks = split.fractions.map((fraction) => `${fraction}fr`).join(' ');
  if (split.axis === 'columns') {
    return {
      display: 'grid',
      gridTemplateColumns: tracks,
      gridAutoFlow: 'row',
      gap: GRID_SPLIT_GAP,
      minHeight: GRID_SPLIT_MIN_HEIGHT,
    };
  }
  return {
    display: 'grid',
    gridTemplateRows: tracks,
    gridAutoFlow: 'column',
    gap: GRID_SPLIT_GAP,
    minHeight: GRID_SPLIT_MIN_HEIGHT,
  };
}

/** Applies authored split tracks to the mounted runtime region containers. */
function applyLayoutModelSplits(
  view: RuntimeView,
  layoutModel: SurfaceLayoutModel | undefined,
): void {
  if (!layoutModel) return;
  for (const region of layoutModel.regions) {
    if (!region.split) continue;
    const container = view.layout.regions[region.kind];
    if (!container) continue;
    const style = gridSplitStyle(region.split);
    container.style.display = style.display;
    container.style.gridAutoFlow = style.gridAutoFlow;
    container.style.gap = style.gap;
    container.style.minHeight = style.minHeight;
    container.style.gridTemplateColumns = style.gridTemplateColumns ?? '';
    container.style.gridTemplateRows = style.gridTemplateRows ?? '';
  }
}

const PRESSURE_SOURCES = ['ballerina', 'jenkins', 'sonarqube'] as const;
const ENTITY_KINDS = ['system', 'service', 'server', 'deployment'] as const;
const SCD4_TAB_IDS = [
  'artifacts',
  'architecture',
  'readme',
  'specification',
  'reference-guide',
  'notes',
  'harvest_context',
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isScd4SystemDocument(value: unknown): boolean {
  if (!isRecord(value) || !isRecord(value.system)) return false;
  if (typeof value.system.id !== 'string' || typeof value.system.name !== 'string') return false;
  if (value.tabs !== undefined && !Array.isArray(value.tabs)) return false;
  if (value.artifacts !== undefined && !Array.isArray(value.artifacts)) return false;
  return true;
}

/**
 * Validates an incoming wiring payload for a mounted relic's declared input
 * port and maps it to the relic's controlled prop. Invalid, missing, or
 * unknown payloads return `undefined` (no-op). `{ clear: true }` resets the
 * relic's wired prop; a valid `null` selection also clears selection.
 */
function incomingPropPatch(
  widgetType: string,
  port: string,
  payload: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!payload) return undefined;
  if (payload.clear === true) {
    switch (widgetType) {
      case 'relic-hierarchy-navigator':
      case 'relic-wr-reducer-board':
      case 'relic-gestalt-pressure-tables':
      case 'relic-aggregate-platform-visualizer':
        return port === 'filter' ? { selection: null } : undefined;
      case 'relic-scd4-document-inspector':
        return port === 'document' ? { document: undefined, activeTabId: undefined } : undefined;
      default:
        return undefined;
    }
  }
  switch (widgetType) {
    case 'relic-hierarchy-navigator':
    case 'relic-wr-reducer-board': {
      if (port !== 'filter' || !Object.prototype.hasOwnProperty.call(payload, 'selection')) return undefined;
      const selection = payload.selection;
      if (selection === null || (typeof selection === 'string' && selection.length > 0)) {
        return { selection };
      }
      return undefined;
    }
    case 'relic-gestalt-pressure-tables': {
      if (port !== 'filter' || !Object.prototype.hasOwnProperty.call(payload, 'selection')) return undefined;
      const selection = payload.selection;
      if (selection === null) return { selection: null };
      if (!isRecord(selection)) return undefined;
      const { source, id } = selection;
      if (
        typeof source === 'string' &&
        (PRESSURE_SOURCES as readonly string[]).includes(source) &&
        typeof id === 'string' &&
        id.length > 0
      ) {
        return { selection: { source, id } };
      }
      return undefined;
    }
    case 'relic-aggregate-platform-visualizer': {
      if (port !== 'filter' || !Object.prototype.hasOwnProperty.call(payload, 'selection')) return undefined;
      const selection = payload.selection;
      if (selection === null) return { selection: null };
      if (!isRecord(selection)) return undefined;
      const { kind, id } = selection;
      if (
        typeof kind === 'string' &&
        (ENTITY_KINDS as readonly string[]).includes(kind) &&
        typeof id === 'string' &&
        id.length > 0
      ) {
        return { selection: { kind, id } };
      }
      return undefined;
    }
    case 'relic-scd4-document-inspector': {
      if (port !== 'document') return undefined;
      const patch: Record<string, unknown> = {};
      let hasPatch = false;
      if (Object.prototype.hasOwnProperty.call(payload, 'document')) {
        const document = payload.document;
        if (document === null) {
          patch.document = undefined;
          hasPatch = true;
        } else if (isScd4SystemDocument(document)) {
          patch.document = document;
          hasPatch = true;
        }
      }
      if (Object.prototype.hasOwnProperty.call(payload, 'activeTabId')) {
        const activeTabId = payload.activeTabId;
        if (activeTabId === null || activeTabId === undefined) {
          patch.activeTabId = undefined;
          hasPatch = true;
        } else if (
          typeof activeTabId === 'string' &&
          (SCD4_TAB_IDS as readonly string[]).includes(activeTabId)
        ) {
          patch.activeTabId = activeTabId;
          hasPatch = true;
        }
      }
      return hasPatch ? patch : undefined;
    }
    default:
      return undefined;
  }
}

export interface MountedBuilderSurface {
  specId: string;
  widgetCount: number;
  nodeCount: number;
  /** Hydrated wiring for this mounted view (fresh when no edges were supplied). */
  wiring: EventWiring;
  /** Validation report for the supplied edges; `{0, []}` when none were supplied. */
  hydration: WireHydrationReport;
  /** Idempotent teardown: removes bridge listeners, disposes wiring, destroys the runtime view, and empties the host. */
  destroy(): void;
}

/** Minimal layout model for validating mounted-spec edges against compiled widget roles/capabilities. */
function layoutModelForSpec(spec: ViewSpec): SurfaceLayoutModel {
  const placements = spec.widgets.flatMap((widget) => {
    if (typeof widget.role !== 'string' || widget.role.trim().length === 0) return [];
    return [{ roleId: widget.role, capability: widget.widget.contract }];
  });
  return {
    version: 1,
    surfaceId: spec.surfaceId ?? spec.id,
    name: spec.name,
    regions: placements.length > 0 ? [{ id: 'region-main', kind: 'main', placements }] : [],
  };
}

/**
 * Mounts a complete compiled ViewSpec into `container` through the public
 * `ViewSpecRuntime`. Persisted edges supplied in `options.edges` are validated
 * against the spec's compiled widget roles and hydrated into the returned
 * wiring; invalid edges are skipped and reported. Host-side DOM `widget-event`
 * listeners route widget events by compiled role into that wiring.
 * Throws `SurfaceBuilderError` with `INCOMPLETE_MOUNT` if the runtime cannot
 * mount or if any compiled widget/layout node fails to materialize; a failed
 * mount leaves the container empty.
 */
export function mountBuilderSurfaceView(
  spec: ViewSpec,
  container: HTMLElement,
  options?: MountBuilderSurfaceOptions,
): MountedBuilderSurface {
  const hydrated = hydrateEventWiring(layoutModelForSpec(spec), options?.edges ?? []);
  const wiring = hydrated.wiring;
  const hydration = hydrated.hydration;
  const runtime = new ViewSpecRuntime({ widgetRegistry: createHostWidgetRegistry() });
  let view: RuntimeView;
  try {
    view = runtime.mount(spec, container);
  } catch (error) {
    disposeHostWidgets(container);
    container.innerHTML = '';
    throw new SurfaceBuilderError(
      'INCOMPLETE_MOUNT',
      `[SurfaceMount] mount failed for "${spec.id}": ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  const expectedWidgets = spec.widgets.length;
  const mountedWidgets = [...view.widgets.values()].filter((widget) => widget.mounted);
  const orphanNodes = [...view.layout.nodes.values()].filter((node) => node.element === undefined);
  if (!view.mounted || mountedWidgets.length !== expectedWidgets || orphanNodes.length > 0) {
    disposeHostWidgets(container);
    runtime.destroy(spec.id);
    container.innerHTML = '';
    throw new SurfaceBuilderError(
      'INCOMPLETE_MOUNT',
      `[SurfaceMount] refusing an incomplete mount for "${spec.id}": ` +
        `${mountedWidgets.length}/${expectedWidgets} widget(s) mounted, ` +
        `${orphanNodes.length} layout node(s) without an element`,
    );
  }

  // Apply authored region splits after the completeness gate so a failed
  // mount never leaves partial grid styling behind. Inline styles win over
  // the runtime's block/none layout pass for split regions only.
  applyLayoutModelSplits(view, options?.layoutModel);

  const roleByWidgetId = new Map<string, string>();
  for (const widget of spec.widgets) {
    if (typeof widget.role === 'string' && widget.role.trim().length > 0) {
      roleByWidgetId.set(widget.id, widget.role);
    }
  }
  const targetsByRole = new Map<
    string,
    { widget: RuntimeWidget; element: HTMLElement; widgetType: string }
  >();
  for (const widget of spec.widgets) {
    if (typeof widget.role !== 'string' || widget.role.trim().length === 0) continue;
    const runtimeWidget = view.widgets.get(widget.id);
    if (!runtimeWidget) continue;
    const node = [...view.layout.nodes.values()].find((candidate) => candidate.widgetId === widget.id);
    if (!node?.element) continue;
    targetsByRole.set(widget.role, {
      widget: runtimeWidget,
      element: node.element,
      widgetType: widget.widget.type,
    });
  }
  const propsByWidgetId = new Map<string, Record<string, unknown>>();
  for (const { widget } of targetsByRole.values()) {
    propsByWidgetId.set(widget.id, { ...widget.props });
  }

  const bridgeCleanups: Array<() => void> = [];
  for (const node of view.layout.nodes.values()) {
    const roleId = roleByWidgetId.get(node.widgetId);
    const element = node.element;
    if (!roleId || !element) continue;
    const onWidgetEvent = (event: Event): void => {
      const detail = (event as CustomEvent).detail as
        | { type?: unknown; payload?: unknown; source?: unknown }
        | undefined;
      if (!detail || typeof detail.type !== 'string' || detail.type.trim().length === 0) return;
      if (typeof detail.source === 'string' && detail.source !== roleId) return;
      const payload =
        typeof detail.payload === 'object' && detail.payload !== null && !Array.isArray(detail.payload)
          ? (detail.payload as Record<string, unknown>)
          : undefined;
      wiring.publish(roleId, detail.type, payload);
    };
    element.addEventListener('widget-event', onWidgetEvent);
    bridgeCleanups.push(() => element.removeEventListener('widget-event', onWidgetEvent));
  }

  const inputCleanups: Array<() => void> = [];
  const registeredInputs = new Set<string>();
  for (const edge of wiring.edges()) {
    const target = targetsByRole.get(edge.toRoleId);
    if (!target || typeof target.widget.impl.update !== 'function') continue;
    const inputKey = `${edge.toRoleId}\u0000${edge.toPort}`;
    if (registeredInputs.has(inputKey)) continue;
    registeredInputs.add(inputKey);
    const cleanup = wiring.registerInput(edge.toRoleId, edge.toPort, (payload) => {
      const patch = incomingPropPatch(target.widgetType, edge.toPort, payload);
      if (!patch) return;
      const current = propsByWidgetId.get(target.widget.id) ?? { ...target.widget.props };
      const next = { ...current, ...patch };
      propsByWidgetId.set(target.widget.id, next);
      target.widget.impl.update?.(next, target.element);
    });
    inputCleanups.push(cleanup);
  }

  let destroyed = false;
  return {
    specId: spec.id,
    widgetCount: mountedWidgets.length,
    nodeCount: view.layout.nodes.size,
    wiring,
    hydration,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      for (const cleanup of bridgeCleanups) cleanup();
      bridgeCleanups.length = 0;
      for (const cleanup of inputCleanups) cleanup();
      inputCleanups.length = 0;
      registeredInputs.clear();
      propsByWidgetId.clear();
      wiring.dispose();
      disposeHostWidgets(container);
      runtime.destroy(spec.id);
    },
  };
}
