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
}

export interface EventWiring {
  /** Validates and connects an edge; returns its deterministic edge id. */
  connect(model: SurfaceLayoutModel, edge: WireEdge): string;
  /** Publishes an event from a source role; returns deliveries it caused. */
  publish(fromRoleId: string, eventType: string, payload?: Record<string, unknown>): number;
  /** Drops edges whose roles are no longer placed; returns dropped edge ids. */
  prune(model: SurfaceLayoutModel): string[];
  edges(): WireEdge[];
  deliveries(): WireDelivery[];
}

interface ConnectedEdge {
  edge: WireEdge;
  id: string;
  handler: (event: RuntimeEvent) => void;
}

/**
 * Creates validated edge wiring over a `SimpleEventBus`. A connected edge
 * subscribes under the source role id, so `publish(fromRoleId, …)` reaches
 * exactly the targets wired from that role, each delivery attributed to its
 * edge in the delivery log.
 */
export function createEventWiring(bus: SimpleEventBus = new SimpleEventBus()): EventWiring {
  const connected: ConnectedEdge[] = [];
  const deliveries: WireDelivery[] = [];
  let seq = 0;
  let clock = 0;

  return {
    connect(model: SurfaceLayoutModel, edge: WireEdge): string {
      const valid = validateWireEdge(model, connected.map((entry) => entry.edge), edge);
      const id = wireEdgeId(valid);
      const handler = (event: RuntimeEvent): void => {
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
        });
      };
      bus.subscribe(valid.fromRoleId, handler);
      connected.push({ edge: valid, id, handler });
      return id;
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
        if (!findPlacement(model, entry.edge.fromRoleId) || !findPlacement(model, entry.edge.toRoleId)) {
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
  };
}
