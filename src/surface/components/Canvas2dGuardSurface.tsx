/**
 * Canvas2d + Slot Guards live surface (Neon-07 item 7).
 *
 * One production SlotHost renders the pinned DiagramSurfaceCanvas2d host so a
 * single live path exercises both halves of the renderer contract:
 *  - the `nodes` slot evaluates `canvas2d.nodes-read` (condition
 *    `guard:target_exists`) against a real pinned governance read-set captured
 *    from `GovernedDirector.getDirectoryReadSet` over `Local Session/Documents`;
 *    it passes when `README.md` exists and refuses with the real guard reason
 *    when it is missing; and
 *  - the unguarded `edges` slot mounts a real <canvas> through the
 *    createDiagramSurfaceCanvas2dAdapter() registered in a RendererAdapterRegistry.
 *
 * The diagram payloads remain demo fixtures (F-1: slot envelope stays `demo`);
 * only the guard data source and evaluation are live governance.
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
  type ViewSpec,
  type WidgetInstance,
} from '@nexus/projection-core';
import {
  createDiagramSurfaceCanvas2dAdapter,
  DIAGRAM_SURFACE_CANVAS2D_ADAPTER_ID,
} from '../../components/canvas/DiagramSurfaceCanvas2dAdapter';
import type { DiagramEdge, DiagramNode } from '../../components/canvas/DiagramSurface';
import type { GovernedDirector } from '../../governance/director';
import {
  CANVAS2D_GUARD_HOST_ID,
  CANVAS2D_NODES_GUARD_ID,
  GOVERNANCE_UNAVAILABLE_REASON,
  loadGovernanceSlotGuardState,
  type GovernanceSlotGuardState,
} from '../core/governanceSlotGuards';
import { SlotHost } from './SlotHost';

export {
  CANVAS2D_GUARD_HOST_ID,
  CANVAS2D_NODES_GUARD_CONDITION,
  CANVAS2D_NODES_GUARD_ID,
} from '../core/governanceSlotGuards';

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

export interface Canvas2dGuardSurfaceProps {
  governanceDirector?: GovernedDirector | null;
}

type GuardSurfaceState =
  | { status: 'loading' }
  | { status: 'ready'; guard: GovernanceSlotGuardState }
  | { status: 'unavailable'; reason: string };

const FailClosedSlots: React.FC<{ reason: string }> = ({ reason }) => (
  <div
    data-slot-host={CANVAS2D_GUARD_HOST_ID}
    data-governance-unavailable="true"
    data-slot-density="compact"
    role="alert"
    className="flex flex-col gap-0.5"
  >
    {(['nodes', 'edges'] as const).map((slotId) => (
      <section
        key={slotId}
        data-slot={slotId}
        data-status="refused"
        data-envelope="demo"
        data-stroke-pattern="double"
        data-refusal="true"
        data-refusal-guard={CANVAS2D_NODES_GUARD_ID}
        data-refusal-reason={reason}
        className="flex flex-col gap-0.5 rounded-md border border-destructive/60 bg-destructive/10 p-1"
      >
        <header className="flex items-center justify-between gap-2">
          <span className="font-mono uppercase tracking-wide text-muted-foreground text-[10px]">
            {slotId}
          </span>
        </header>
        <p data-caption="refused" className="text-[10px] leading-tight text-destructive">
          🛑 Refused by guard &quot;{CANVAS2D_NODES_GUARD_ID}&quot;: {reason}
        </p>
      </section>
    ))}
  </div>
);

export const Canvas2dGuardSurface: React.FC<Canvas2dGuardSurfaceProps> = ({
  governanceDirector = null,
}) => {
  const rendererRegistry = React.useMemo(() => {
    const registry = new RendererAdapterRegistry();
    registry.register(createDiagramSurfaceCanvas2dAdapter());
    return registry;
  }, []);

  const [state, setState] = React.useState<GuardSurfaceState>(() =>
    governanceDirector
      ? { status: 'loading' }
      : { status: 'unavailable', reason: GOVERNANCE_UNAVAILABLE_REASON },
  );

  React.useEffect(() => {
    let cancelled = false;
    if (!governanceDirector) {
      setState({ status: 'unavailable', reason: GOVERNANCE_UNAVAILABLE_REASON });
      return () => {
        cancelled = true;
      };
    }
    setState({ status: 'loading' });
    loadGovernanceSlotGuardState(governanceDirector)
      .then((guard) => {
        if (!cancelled) setState({ status: 'ready', guard });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : String(error);
          setState({
            status: 'unavailable',
            reason: `governance-readset-unavailable:${message}`,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [governanceDirector]);

  const ready = state.status === 'ready';
  const passed = ready && state.guard.provenance.passed;
  const surfaceStatus =
    state.status === 'loading'
      ? 'loading'
      : state.status === 'unavailable'
        ? 'refused'
        : passed
          ? 'ready'
          : 'refused';
  const digest = ready ? state.guard.provenance.digest : '';
  const pathLabel = ready ? state.guard.provenance.path.join('/') : '';
  const guardOutcome = ready ? (passed ? 'pass' : 'refuse') : '';
  const refusalReason =
    state.status === 'unavailable'
      ? state.reason
      : ready && !passed
        ? state.guard.provenance.reason ?? 'governance-guard-refused'
        : '';

  return (
    <div
      data-canvas2d-guard-surface="true"
      data-governance-state={state.status}
      data-status={surfaceStatus}
      data-digest={digest}
      data-path={pathLabel}
      data-guard-outcome={guardOutcome}
      data-guard-id={CANVAS2D_NODES_GUARD_ID}
      data-refusal-reason={refusalReason}
      className="flex h-full min-h-0 flex-col gap-0.5 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/60 p-1.5"
    >
      <div className="space-y-0.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-100">Canvas2d + Slot Guards</h3>
          <span
            data-governance-provenance="true"
            data-governance-state={state.status}
            title={
              ready
                ? `Pinned governance read-set at ${pathLabel} (${digest}); guard ${state.guard.provenance.condition} ${passed ? 'passed' : 'refused'}`
                : state.status === 'loading'
                  ? 'Capturing the pinned governance read-set'
                  : `Governance read-set unavailable: ${state.reason}`
            }
            className="shrink-0 rounded border border-cyan-500/40 bg-cyan-500/10 px-1.5 py-0.5 font-mono text-[9px] uppercase text-cyan-300"
          >
            {ready
              ? 'governance read-set'
              : state.status === 'loading'
                ? 'loading read-set'
                : 'read-set unavailable'}
          </span>
        </div>
        <p data-governance-summary="true" className="text-[10px] leading-tight text-muted-foreground">
          {ready
            ? `${pathLabel} · ${digest.slice(0, 19)}… · ${state.guard.provenance.condition} ${passed ? 'passed' : 'refused'}`
            : state.status === 'loading'
              ? 'Capturing pinned governance read-set…'
              : `Governance read-set unavailable: ${state.reason}`}
        </p>
      </div>
      {state.status === 'loading' ? (
        <p
          role="status"
          data-governance-loading="true"
          className="rounded-md border border-border/60 bg-surface/60 p-2 text-[10px] text-muted-foreground"
        >
          Loading governance read-set…
        </p>
      ) : state.status === 'unavailable' ? (
        <FailClosedSlots reason={state.reason} />
      ) : (
        <SlotHost
          hostWidgetId={CANVAS2D_GUARD_HOST_ID}
          slots={CANVAS2D_GUARD_SLOTS}
          rendererRegistry={rendererRegistry}
          guardTable={state.guard.guardTable}
          readSet={state.guard.readSet}
          evaluator={state.guard.evaluator}
          compact
        />
      )}
    </div>
  );
};

export default Canvas2dGuardSurface;
