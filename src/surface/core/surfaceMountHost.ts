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

export interface MountedBuilderSurface {
  specId: string;
  widgetCount: number;
  nodeCount: number;
  /** Idempotent teardown: destroys the runtime view and empties the host. */
  destroy(): void;
}

/**
 * Mounts a complete compiled ViewSpec into `container` through the public
 * `ViewSpecRuntime`. Throws `SurfaceBuilderError` with `INCOMPLETE_MOUNT` if
 * the runtime cannot mount or if any compiled widget/layout node fails to
 * materialize; a failed mount leaves the container empty.
 */
export function mountBuilderSurfaceView(
  spec: ViewSpec,
  container: HTMLElement,
): MountedBuilderSurface {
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

  let destroyed = false;
  return {
    specId: spec.id,
    widgetCount: mountedWidgets.length,
    nodeCount: view.layout.nodes.size,
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      disposeHostWidgets(container);
      runtime.destroy(spec.id);
    },
  };
}
