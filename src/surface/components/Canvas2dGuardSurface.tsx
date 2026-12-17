/**
 * Canvas2d + Slot Guards live surface (Neon-07 item 7).
 *
 * One production SlotHost renders the pinned DiagramSurfaceCanvas2d host so a
 * single live path exercises both halves of the renderer contract:
 *  - the `nodes` slot is refused by a deterministic demo guard before render;
 *  - the unguarded `edges` slot mounts a real <canvas> through the
 *    createDiagramSurfaceCanvas2dAdapter() registered in a RendererAdapterRegistry.
 *
 * The read-set is an in-repo demo fixture, not live/backend data.
 */

import React from 'react';

import {
  DIAGRAM_SURFACE_CANVAS2D,
  RendererAdapterRegistry,
  analyzeComposition,
  registerPinnedHosts,
  WidgetCatalog,
  type CapabilityContract,
  type CapabilityId,
  type CompositionDefinitionResolver,
  type SlotBinding,
  type SlotGuardEvaluator,
  type SlotGuardTable,
  type SlotReadSetSnapshot,
  type ViewSpec,
  type WidgetInstance,
} from '@nexus/projection-core';
import {
  createDiagramSurfaceCanvas2dAdapter,
  DIAGRAM_SURFACE_CANVAS2D_ADAPTER_ID,
} from '../../components/canvas/DiagramSurfaceCanvas2dAdapter';
import type { DiagramEdge, DiagramNode } from '../../components/canvas/DiagramSurface';
import { SlotHost } from './SlotHost';

export const CANVAS2D_GUARD_HOST_ID = 'canvas2d-guard-host';
export const CANVAS2D_NODES_GUARD_ID = 'canvas2d.nodes-read';
export const CANVAS2D_NODES_REFUSAL_REASON = 'nodes canvas slot withheld in demo scope';

const DEMO_NODES: readonly DiagramNode[] = [
  {
    id: 'demo-governance-api',
    label: 'Governance API',
    type: 'service',
    x: 48,
    y: 48,
    width: 200,
    height: 80,
  },
  {
    id: 'demo-vfs-projection',
    label: 'VFS Projection',
    type: 'entity',
    x: 320,
    y: 156,
    width: 200,
    height: 80,
  },
];

const DEMO_EDGES: readonly DiagramEdge[] = [
  {
    id: 'demo-governance-to-vfs',
    source: 'demo-governance-api',
    target: 'demo-vfs-projection',
    label: 'projects read-set',
  },
];

const DEMO_READ_SET: SlotReadSetSnapshot = {
  parentPath: ['nexus', 'throttler-ui', 'demo'],
  nodes: [{ id: 'systems-readable', name: 'systems table', type: 'catalog' }],
  digest: 'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  capturedAt: '2026-12-17T00:00:00Z',
};

const GUARD_TABLE: SlotGuardTable = {
  [`${CANVAS2D_GUARD_HOST_ID}:nodes`]: [
    {
      id: CANVAS2D_NODES_GUARD_ID,
      condition: 'demo read-set present',
      requires: ['systems-readable'],
    },
  ],
};

const EVALUATOR: SlotGuardEvaluator = {
  has: (guardId) => guardId === CANVAS2D_NODES_GUARD_ID,
  evaluate(guardId, _condition, readSet) {
    if (guardId === CANVAS2D_NODES_GUARD_ID) {
      return {
        passed: false,
        reason: CANVAS2D_NODES_REFUSAL_REASON,
        readSetDigest: readSet.digest,
      };
    }
    return { passed: true, readSetDigest: readSet.digest };
  },
};

const HOST_CATALOG = registerPinnedHosts(new WidgetCatalog());
const resolveDefinition: CompositionDefinitionResolver = (widgetType) =>
  HOST_CATALOG.getWidget(widgetType);

function instance(
  id: string,
  widgetType: string,
  contract: CapabilityId,
  props: Record<string, unknown> = {},
  renderer?: { adapterId: string; kind: 'canvas2d' },
): WidgetInstance {
  return {
    id,
    contract: {} as CapabilityContract,
    envelope: 'demo',
    widget: { id: widgetType, type: widgetType, props, contract },
    ...(renderer ? { renderer } : {}),
  };
}

const HOST_INSTANCE = instance(
  CANVAS2D_GUARD_HOST_ID,
  DIAGRAM_SURFACE_CANVAS2D.id,
  'InspectorPanel',
);

const NODES_OCCUPANT = instance(
  'occ-canvas2d-nodes',
  'DataTable',
  'InspectorPanel',
  { nodes: DEMO_NODES, edges: [] },
  { adapterId: DIAGRAM_SURFACE_CANVAS2D_ADAPTER_ID, kind: 'canvas2d' },
);

const EDGES_OCCUPANT = instance(
  'occ-canvas2d-edges',
  'DataTable',
  'InspectorPanel',
  { nodes: DEMO_NODES, edges: DEMO_EDGES },
  { adapterId: DIAGRAM_SURFACE_CANVAS2D_ADAPTER_ID, kind: 'canvas2d' },
);

const CANVAS2D_GUARD_SPEC: ViewSpec = {
  id: 'canvas2d-guard-surface',
  layout: { nodes: [] },
  widgets: [HOST_INSTANCE, NODES_OCCUPANT, EDGES_OCCUPANT],
  adapters: [],
  events: [],
  composition: [
    { hostWidgetId: CANVAS2D_GUARD_HOST_ID, slotId: 'nodes', occupant: NODES_OCCUPANT },
    { hostWidgetId: CANVAS2D_GUARD_HOST_ID, slotId: 'edges', occupant: EDGES_OCCUPANT },
  ] satisfies SlotBinding[],
};

const CANVAS2D_GUARD_SLOTS =
  analyzeComposition(CANVAS2D_GUARD_SPEC, resolveDefinition).slotsByHost.get(
    CANVAS2D_GUARD_HOST_ID,
  ) ?? [];

export const Canvas2dGuardSurface: React.FC = () => {
  const rendererRegistry = React.useMemo(() => {
    const registry = new RendererAdapterRegistry();
    registry.register(createDiagramSurfaceCanvas2dAdapter());
    return registry;
  }, []);

  return (
    <div
      data-canvas2d-guard-surface="true"
      className="flex h-full flex-col gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-slate-100">Canvas2d + Slot Guards</h3>
          <p className="text-xs text-muted-foreground">
            One SlotHost over DiagramSurfaceCanvas2d: the guarded nodes slot refuses before
            render, and the unguarded edges slot mounts the Canvas2d adapter.
          </p>
        </div>
        <span
          data-demo-provenance="true"
          title="Deterministic in-repo demo read-set; not live or backend data"
          className="rounded border border-violet-500/40 bg-violet-500/10 px-2 py-0.5 font-mono text-[10px] uppercase text-violet-300"
        >
          demo read-set
        </span>
      </div>
      <SlotHost
        hostWidgetId={CANVAS2D_GUARD_HOST_ID}
        slots={CANVAS2D_GUARD_SLOTS}
        rendererRegistry={rendererRegistry}
        guardTable={GUARD_TABLE}
        readSet={DEMO_READ_SET}
        evaluator={EVALUATOR}
      />
    </div>
  );
};

export default Canvas2dGuardSurface;
