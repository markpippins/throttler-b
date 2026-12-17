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

import { ViewSpecRuntime, type RuntimeView, type ViewSpec } from '@nexus/projection-core';
import { SurfaceBuilderError } from './surfaceBuilderModel';
import { createHostWidgetRegistry, disposeHostWidgets } from './hostWidgetSeam';
import {
  hydrateEventWiring,
  type EventWiring,
  type WireEdge,
  type WireHydrationReport,
} from './surfaceEventWiring';
import type { SurfaceLayoutModel } from './surfaceLayoutModel';

export interface MountBuilderSurfaceOptions {
  /** Persisted edges to validate and hydrate for this mounted view. */
  edges?: readonly WireEdge[];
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

  const roleByWidgetId = new Map<string, string>();
  for (const widget of spec.widgets) {
    if (typeof widget.role === 'string' && widget.role.trim().length > 0) {
      roleByWidgetId.set(widget.id, widget.role);
    }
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
      wiring.dispose();
      disposeHostWidgets(container);
      runtime.destroy(spec.id);
    },
  };
}
