/**
 * SurfaceEventWiring — Phase 5 slice P5-C (pure data + SimpleEventBus, no DOM).
 *
 * Event edges between placed roles: an edge names an output port on a
 * source role and an input port on a target role, and is validated against
 * the ports declared for each role's capability. A port that is not
 * declared for the role's capability is refused (`UNRESOLVED_PORT`), so
 * wiring can never reference a port the receiving widget does not accept.
 *
 * Acceptance gate (discussions post cd15d084): "Unresolved port is refused;
 * valid edge publishes and is attributable." A valid edge subscribes a
 * delivery handler on the canonical `SimpleEventBus` under the source
 * role's id (the bus delivers `emit({source})` to subscribers of that
 * source), and every delivery is recorded with its edge id, source role,
 * target role, and event type — attributable, deterministic, and testable
 * without a DOM.
 *
 * Invariants (decision record 56d52847 + Q1–Q5 approval):
 * - Plain relics only (D3): wiring connects roles; it introduces no
 *   `CompositionSchema`, no `SlotHost`, and no host of any kind.
 * - Deterministic: no wall-clock time. `timestamp` is a logical clock
 *   (monotonic sequence), so identical wiring scripts produce identical
 *   delivery records.
 * - Validation never throws a bare `Error`: all failures are typed
 *   `SurfaceEventWiringError` with a stable `code`.
 */

import { SimpleEventBus, type RuntimeEvent } from '@nexus/projection-core';
import type { CapabilityId } from '@nexus/projection-core';
import type { SurfaceLayoutModel } from './surfaceLayoutModel';

/** One declared port on a role: a named output or input. */
export interface EventPort {
  id: string;
  direction: 'output' | 'input';
}

export type SurfaceEventWiringErrorCode =
  | 'UNKNOWN_ROLE'
  | 'UNRESOLVED_PORT'
  | 'SELF_EDGE'
  | 'DUPLICATE_EDGE';

export class SurfaceEventWiringError extends Error {
  readonly code: SurfaceEventWiringErrorCode;

  constructor(code: SurfaceEventWiringErrorCode, message: string) {
    super(message);
    this.name = 'SurfaceEventWiringError';
    this.code = code;
  }
}

/**
 * Ports declared per capability. The vocabulary mirrors the event names the
 * capability's `WidgetImplementation` defaults already declare in
 * `WidgetRegistry` (e.g. DataTable: click/select/sort/filter), reduced to
 * the data ports a builder edge can meaningfully carry. A capability with
 * no entry declares no ports — edges to it are refused, never guessed.
 */
const CAPABILITY_PORTS: Readonly<Record<string, { outputs: readonly string[]; inputs: readonly string[] }>> = {
  EntityCollection: { outputs: ['selection'], inputs: ['filter'] },
  InspectorPanel: { outputs: ['navigate'], inputs: ['document'] },
  StatusBoard: { outputs: ['selection'], inputs: ['filter'] },
  WorkQueue: { outputs: ['acknowledge'], inputs: ['enqueue'] },
  MetricSeries: { outputs: ['hover'], inputs: ['range'] },
  KeyMetricMatrix: { outputs: ['select'], inputs: ['threshold'] },
  AuditStream: { outputs: ['filter'], inputs: ['query'] },
  Timeline: { outputs: ['selection'], inputs: ['range'] },
  ConsensusMatrix: { outputs: ['compare'], inputs: ['inspect'] },
  SurfaceContext: { outputs: ['surfaceChange'], inputs: ['surfaceConfig'] },
};

/** Output ports declared for a capability (empty for undeclared capabilities). */
export function outputPortsForCapability(capability: CapabilityId): string[] {
  return [...(CAPABILITY_PORTS[capability as string]?.outputs ?? [])];
}

/** Input ports declared for a capability (empty for undeclared capabilities). */
export function inputPortsForCapability(capability: CapabilityId): string[] {
  return [...(CAPABILITY_PORTS[capability as string]?.inputs ?? [])];
}

function findPlacement(model: SurfaceLayoutModel, roleId: string) {
  for (const region of model.regions) {
    const placement = region.placements.find((candidate) => candidate.roleId === roleId);
    if (placement) return placement;
  }
  return undefined;
}

/** Output ports of a placed role, via its placement capability. */
export function outputPortsForRole(model: SurfaceLayoutModel, roleId: string): string[] {
  const placement = findPlacement(model, roleId);
  return placement ? outputPortsForCapability(placement.capability) : [];
}

/** Input ports of a placed role, via its placement capability. */
export function inputPortsForRole(model: SurfaceLayoutModel, roleId: string): string[] {
  const placement = findPlacement(model, roleId);
  return placement ? inputPortsForCapability(placement.capability) : [];
}

/** A validated output→input edge between two placed roles. */
export interface WireEdge {
  fromRoleId: string;
  fromPort: string;
  toRoleId: string;
  toPort: string;
}

/** Structural check: all four edge fields are non-empty strings. */
export function isWireEdge(value: unknown): value is WireEdge {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const edge = value as Partial<WireEdge>;
  return (
    typeof edge.fromRoleId === 'string' &&
    edge.fromRoleId.trim().length > 0 &&
    typeof edge.fromPort === 'string' &&
    edge.fromPort.trim().length > 0 &&
    typeof edge.toRoleId === 'string' &&
    edge.toRoleId.trim().length > 0 &&
    typeof edge.toPort === 'string' &&
    edge.toPort.trim().length > 0
  );
}

/** Deterministic edge id: identical edges always produce identical ids. */
export function wireEdgeId(edge: WireEdge): string {
  return `edge-${edge.fromRoleId}:${edge.fromPort}->${edge.toRoleId}:${edge.toPort}`;
}

/**
 * Validates an edge against the placed model and the existing edge list.
 * Throws `SurfaceEventWiringError` (`UNKNOWN_ROLE`, `UNRESOLVED_PORT`,
 * `SELF_EDGE`, or `DUPLICATE_EDGE`) on the first problem; otherwise
 * returns the edge unchanged.
 */
export function validateWireEdge(
  model: SurfaceLayoutModel,
  existing: readonly WireEdge[],
  edge: WireEdge,
): WireEdge {
  const from = findPlacement(model, edge.fromRoleId);
  const to = findPlacement(model, edge.toRoleId);
  if (!from) {
    throw new SurfaceEventWiringError(
      'UNKNOWN_ROLE',
      `[SurfaceEventWiring] source role "${edge.fromRoleId}" is not placed in surface "${model.surfaceId}"`,
    );
  }
  if (!to) {
    throw new SurfaceEventWiringError(
      'UNKNOWN_ROLE',
      `[SurfaceEventWiring] target role "${edge.toRoleId}" is not placed in surface "${model.surfaceId}"`,
    );
  }
  if (edge.fromRoleId === edge.toRoleId) {
    throw new SurfaceEventWiringError(
      'SELF_EDGE',
      `[SurfaceEventWiring] edge from "${edge.fromRoleId}" to itself is not a meaningful wire`,
    );
  }
  if (!outputPortsForCapability(from.capability).includes(edge.fromPort)) {
    throw new SurfaceEventWiringError(
      'UNRESOLVED_PORT',
      `[SurfaceEventWiring] role "${edge.fromRoleId}" (capability ${from.capability}) declares no output port "${edge.fromPort}"`,
    );
  }
  if (!inputPortsForCapability(to.capability).includes(edge.toPort)) {
    throw new SurfaceEventWiringError(
      'UNRESOLVED_PORT',
      `[SurfaceEventWiring] role "${edge.toRoleId}" (capability ${to.capability}) declares no input port "${edge.toPort}"`,
    );
  }
  const id = wireEdgeId(edge);
  if (existing.some((candidate) => wireEdgeId(candidate) === id)) {
    throw new SurfaceEventWiringError(
      'DUPLICATE_EDGE',
      `[SurfaceEventWiring] edge "${id}" is already connected`,
    );
  }
  return edge;
}

/** One attributable delivery recorded by the wiring bus. */
export interface WireDelivery {
  seq: number;
  edgeId: string;
  fromRoleId: string;
  fromPort: string;
  toRoleId: string;
  toPort: string;
  eventType: string;
  source: string;
  payload?: Record<string, unknown>;
}

/** A target input handler invoked with the published payload after delivery. */
export type WireInputHandler = (payload: Record<string, unknown> | undefined) => void;

export interface EventWiring {
  /** Validates and connects an edge; returns its deterministic edge id. */
  connect(model: SurfaceLayoutModel, edge: WireEdge): string;
  /**
   * Removes one connected edge by id and unsubscribes its handler. Returns
   * `true` when an edge was removed and `false` for an unknown id. Delivery
   * history is retained: disconnect is an edit operation, not a log purge.
   */
  disconnect(edgeId: string): boolean;
  /**
   * Registers a target input handler for a role and input port. Handlers run
   * in FIFO registration order only after a matching delivery is recorded;
   * one handler's exception never prevents the remaining handlers from
   * running. Returns an idempotent unregister function.
   */
  registerInput(roleId: string, port: string, handler: WireInputHandler): () => void;
  /**
   * Publishes an event from a source role. Delivery is scoped to connected
   * edges whose source role matches `fromRoleId` and whose `fromPort` matches
   * `eventType`; wrong roles/ports record nothing and call no target input.
   * Returns the number of deliveries caused.
   */
  publish(fromRoleId: string, eventType: string, payload?: Record<string, unknown>): number;
  /**
   * Drops edges whose roles are no longer placed or whose ports are no longer
   * declared for their roles' capabilities; returns dropped edge ids.
   */
  prune(model: SurfaceLayoutModel): string[];
  edges(): WireEdge[];
  deliveries(): WireDelivery[];
  /** Removes all edges and target inputs; idempotent teardown. */
  dispose(): void;
}

interface ConnectedEdge {
  edge: WireEdge;
  id: string;
  handler: (event: RuntimeEvent) => void;
}

interface RegisteredInput {
  handler: WireInputHandler;
  active: boolean;
}

/**
 * Creates validated edge wiring over a `SimpleEventBus`. A connected edge
 * subscribes under the source role id, so `publish(fromRoleId, …)` reaches
 * only targets wired from that role and matching output port, each delivery
 * attributed to its edge in the delivery log and delivered to registered
 * target inputs for the edge's target role/input port.
 */
export function createEventWiring(bus: SimpleEventBus = new SimpleEventBus()): EventWiring {
  const connected: ConnectedEdge[] = [];
  const deliveries: WireDelivery[] = [];
  const inputs = new Map<string, RegisteredInput[]>();
  let seq = 0;
  let clock = 0;

  const inputKey = (roleId: string, port: string): string => `${roleId}\u0000${port}`;
  const deliverInputs = (edge: WireEdge, payload: Record<string, unknown> | undefined): void => {
    const registered = inputs.get(inputKey(edge.toRoleId, edge.toPort));
    if (!registered) return;
    for (const entry of [...registered]) {
      if (!entry.active) continue;
      try {
        entry.handler(payload);
      } catch {
        // Target input failures stay isolated so other handlers still run.
      }
    }
  };

  return {
    connect(model: SurfaceLayoutModel, edge: WireEdge): string {
      const valid = validateWireEdge(model, connected.map((entry) => entry.edge), edge);
      const id = wireEdgeId(valid);
      const handler = (event: RuntimeEvent): void => {
        if (event.source !== valid.fromRoleId || event.type !== valid.fromPort) return;
        seq += 1;
        deliveries.push({
          seq,
          edgeId: id,
          fromRoleId: valid.fromRoleId,
          fromPort: valid.fromPort,
          toRoleId: valid.toRoleId,
          toPort: valid.toPort,
          eventType: event.type,
          source: event.source,
          payload: event.payload,
        });
        deliverInputs(valid, event.payload);
      };
      bus.subscribe(valid.fromRoleId, handler);
      connected.push({ edge: valid, id, handler });
      return id;
    },

    disconnect(edgeId: string): boolean {
      const index = connected.findIndex((entry) => entry.id === edgeId);
      if (index < 0) return false;
      const [entry] = connected.splice(index, 1);
      if (entry) bus.unsubscribe(entry.edge.fromRoleId, entry.handler);
      return true;
    },

    registerInput(roleId: string, port: string, handler: WireInputHandler): () => void {
      const key = inputKey(roleId, port);
      const entry: RegisteredInput = { handler, active: true };
      const bucket = inputs.get(key);
      if (bucket) bucket.push(entry);
      else inputs.set(key, [entry]);
      return () => {
        if (!entry.active) return;
        entry.active = false;
        const current = inputs.get(key);
        if (!current) return;
        const index = current.indexOf(entry);
        if (index >= 0) current.splice(index, 1);
        if (current.length === 0) inputs.delete(key);
      };
    },

    publish(fromRoleId: string, eventType: string, payload?: Record<string, unknown>): number {
      const before = deliveries.length;
      clock += 1;
      bus.emit({ source: fromRoleId, type: eventType, payload, timestamp: clock });
      return deliveries.length - before;
    },

    prune(model: SurfaceLayoutModel): string[] {
      const dropped: string[] = [];
      for (let index = connected.length - 1; index >= 0; index -= 1) {
        const entry = connected[index]!;
        const fromPlacement = findPlacement(model, entry.edge.fromRoleId);
        const toPlacement = findPlacement(model, entry.edge.toRoleId);
        const portUnresolved =
          fromPlacement === undefined ||
          toPlacement === undefined ||
          !outputPortsForCapability(fromPlacement.capability).includes(entry.edge.fromPort) ||
          !inputPortsForCapability(toPlacement.capability).includes(entry.edge.toPort);
        if (portUnresolved) {
          bus.unsubscribe(entry.edge.fromRoleId, entry.handler);
          connected.splice(index, 1);
          dropped.push(entry.id);
        }
      }
      return dropped.reverse();
    },

    edges(): WireEdge[] {
      return connected.map((entry) => ({ ...entry.edge }));
    },

    deliveries(): WireDelivery[] {
      return deliveries.map((delivery) => ({ ...delivery }));
    },

    dispose(): void {
      for (let index = connected.length - 1; index >= 0; index -= 1) {
        const entry = connected[index]!;
        bus.unsubscribe(entry.edge.fromRoleId, entry.handler);
      }
      connected.length = 0;
      for (const bucket of inputs.values()) {
        for (const entry of bucket) entry.active = false;
      }
      inputs.clear();
    },
  };
}

/** Outcome of hydrating persisted edges into a fresh wiring instance. */
export interface WireHydrationReport {
  droppedEdges: number;
  droppedEdgeIds: string[];
}

export interface HydratedEventWiring {
  wiring: EventWiring;
  hydration: WireHydrationReport;
}

function reportEdgeId(edge: unknown): string {
  const candidate = (typeof edge === 'object' && edge !== null ? edge : {}) as Partial<WireEdge>;
  return `edge-${String(candidate.fromRoleId ?? '')}:${String(candidate.fromPort ?? '')}->${String(
    candidate.toRoleId ?? '',
  )}:${String(candidate.toPort ?? '')}`;
}

/**
 * Hydrates persisted edges into a fresh `EventWiring` in the given order.
 * Edges that fail structural or model validation are skipped and reported;
 * hydration never throws for an invalid edge, so a saved surface can still
 * load after a role or port is removed.
 */
export function hydrateEventWiring(
  model: SurfaceLayoutModel,
  edges: readonly WireEdge[] = [],
): HydratedEventWiring {
  const wiring = createEventWiring();
  const droppedEdgeIds: string[] = [];
  for (const edge of edges) {
    const id = isWireEdge(edge) ? wireEdgeId(edge) : reportEdgeId(edge);
    if (!isWireEdge(edge)) {
      droppedEdgeIds.push(id);
      continue;
    }
    try {
      wiring.connect(model, edge);
    } catch (error) {
      if (!(error instanceof SurfaceEventWiringError)) throw error;
      droppedEdgeIds.push(id);
    }
  }
  return {
    wiring,
    hydration: { droppedEdges: droppedEdgeIds.length, droppedEdgeIds },
  };
}
