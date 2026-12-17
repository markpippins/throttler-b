/**
 * SurfaceEventWiring P5-C + builder P5-D model checks (Phase 5, Q1–Q5).
 *
 * Acceptance gates from discussions post cd15d084:
 * - P5-C: "Unresolved port is refused; valid edge publishes and is
 *   attributable." Proven here against `SimpleEventBus`: a connected edge
 *   delivers on publish, and the delivery record names the edge, source,
 *   and target. Unknown roles, undeclared ports, self-edges, and
 *   duplicates all throw typed errors with stable codes.
 * - P5-D: "Round-trip identity; provenance survives edit; no dependency on
 *   the deprecated studio." `applyDesignIREdit` reproduces the model from
 *   the emitted document unchanged; a roles edit applies; a layoutTree
 *   edit applies; `compileBuilderDesignIR` is deterministic and its
 *   caption names the surface it compiled.
 *
 * No DOM here — that is `surfaceBuilderDom.test.ts`.
 */

import {
  createEventWiring,
  inputPortsForCapability,
  outputPortsForCapability,
  outputPortsForRole,
  SurfaceEventWiringError,
  validateWireEdge,
  wireEdgeId,
  type WireEdge,
} from '../core/surfaceEventWiring';
import {
  applyDesignIREdit,
  builderToDesignIR,
  buildBuilderPalette,
  compileBuilderDesignIR,
  loadBuilderViewSpec,
  parseBuilderViewSpecBundle,
  placeRelic,
  restoreBuilderViewSpec,
  saveBuilderViewSpec,
  seedBuilderSurface,
  SurfaceBuilderError,
  SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY,
} from '../core/surfaceBuilderModel';
import { registerRelicStubs } from './relicStubs';
import {
  serializeSurfaceLayoutModel,
  type SurfaceLayoutModel,
} from '../core/surfaceLayoutModel';
import { widgetAbsorptionService } from '../widgetAbsorption';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function throwsWiringCode(fn: () => unknown, code: string, message: string): void {
  try {
    fn();
  } catch (error) {
    ok(error instanceof SurfaceEventWiringError, `${message}: expected SurfaceEventWiringError, got ${String(error)}`);
    equal((error as SurfaceEventWiringError).code, code, `${message}: error code`);
    return;
  }
  throw new Error(`${message}: expected a throw, but nothing was thrown`);
}

function throwsBuilderCode(fn: () => unknown, code: string, message: string): void {
  try {
    fn();
  } catch (error) {
    ok(error instanceof SurfaceBuilderError, `${message}: expected SurfaceBuilderError, got ${String(error)}`);
    equal((error as SurfaceBuilderError).code, code, `${message}: error code`);
    return;
  }
  throw new Error(`${message}: expected a throw, but nothing was thrown`);
}

function twoRoleModel(): SurfaceLayoutModel {
  const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
  let model = seedBuilderSurface();
  model = placeRelic(model, 'relic-hierarchy-navigator', 'main', palette);
  model = placeRelic(model, 'relic-gestalt-pressure-tables', 'sidebar', palette);
  return model;
}

function memoryStorage() {
  const cells = new Map<string, string>();
  return {
    getItem: (key: string): string | null => cells.get(key) ?? null,
    setItem: (key: string, value: string): void => {
      cells.set(key, value);
    },
  };
}

export async function runSurfaceEventWiringConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];
  // Placed roles name their relic, so the host must know the relic ids before a
  // compile can declare the mount complete. React-free stubs keep this suite
  // headless (it renders no relic).
  registerRelicStubs();

  // ── Port declarations per capability ──
  {
    const portTable: ReadonlyArray<readonly [string, string, string]> = [
      ['EntityCollection', 'selection', 'filter'],
      ['InspectorPanel', 'navigate', 'document'],
      ['StatusBoard', 'selection', 'filter'],
      ['WorkQueue', 'acknowledge', 'enqueue'],
      ['MetricSeries', 'hover', 'range'],
      ['KeyMetricMatrix', 'select', 'threshold'],
      ['AuditStream', 'filter', 'query'],
      ['Timeline', 'selection', 'range'],
      ['ConsensusMatrix', 'compare', 'inspect'],
      ['SurfaceContext', 'surfaceChange', 'surfaceConfig'],
    ];
    for (const [capability, outputs, inputs] of portTable) {
      equal(outputPortsForCapability(capability as never).join(','), outputs, `${capability} outputs ${outputs}`);
      equal(inputPortsForCapability(capability as never).join(','), inputs, `${capability} inputs ${inputs}`);
    }
    equal(outputPortsForCapability('NoSuchCapability' as never).join(','), '', 'undeclared capability declares no ports (never guessed)');
    equal(inputPortsForCapability('NoSuchCapability' as never).join(','), '', 'undeclared capability declares no input ports (never guessed)');
    equal(outputPortsForCapability('TimelineExtra' as never).join(','), '', 'a capability outside the closed table declares no ports');
    const model = twoRoleModel();
    equal(
      outputPortsForRole(model, 'role-relic-hierarchy-navigator').join(','),
      'selection',
      'a placed EntityCollection role outputs selection',
    );
    equal(outputPortsForRole(model, 'role-absent').join(','), '', 'an unplaced role has no ports');
    logs.push('ports: capability-declared ports resolve; undeclared capabilities and unplaced roles declare none');
  }

  // ── Validation: unknown roles, unresolved ports, self-edges, duplicates ──
  {
    const model = twoRoleModel();
    const good: WireEdge = {
      fromRoleId: 'role-relic-hierarchy-navigator',
      fromPort: 'selection',
      toRoleId: 'role-relic-gestalt-pressure-tables',
      toPort: 'filter',
    };
    equal(validateWireEdge(model, [], good), good, 'a declared output→input edge validates');
    equal(wireEdgeId(good), 'edge-role-relic-hierarchy-navigator:selection->role-relic-gestalt-pressure-tables:filter', 'edge id is deterministic');

    throwsWiringCode(
      () => validateWireEdge(model, [], { ...good, fromRoleId: 'role-absent' }),
      'UNKNOWN_ROLE',
      'an unplaced source role is refused',
    );
    throwsWiringCode(
      () => validateWireEdge(model, [], { ...good, toRoleId: 'role-absent' }),
      'UNKNOWN_ROLE',
      'an unplaced target role is refused',
    );
    throwsWiringCode(
      () => validateWireEdge(model, [], { ...good, fromPort: 'filter' }),
      'UNRESOLVED_PORT',
      'an input port used as an output is refused',
    );
    throwsWiringCode(
      () => validateWireEdge(model, [], { ...good, toPort: 'selection' }),
      'UNRESOLVED_PORT',
      'an undeclared input port is refused',
    );
    throwsWiringCode(
      () => validateWireEdge(model, [], { ...good, toRoleId: good.fromRoleId, toPort: 'filter' }),
      'SELF_EDGE',
      'a self-edge is refused',
    );
    throwsWiringCode(
      () => validateWireEdge(model, [good], good),
      'DUPLICATE_EDGE',
      'a duplicate edge is refused',
    );
    logs.push('validation: unknown roles, unresolved ports, self-edges, and duplicates are all refused');
  }

  // ── Publish: a valid edge delivers, attributable ──
  {
    const model = twoRoleModel();
    const wiring = createEventWiring();
    const id = wiring.connect(model, {
      fromRoleId: 'role-relic-hierarchy-navigator',
      fromPort: 'selection',
      toRoleId: 'role-relic-gestalt-pressure-tables',
      toPort: 'filter',
    });
    equal(wiring.edges().length, 1, 'one edge connected');
    const delivered = wiring.publish('role-relic-hierarchy-navigator', 'selection', { id: 'sys-1' });
    equal(delivered, 1, 'publish delivers through the connected edge');
    const [delivery] = wiring.deliveries();
    equal(delivery.edgeId, id, 'delivery is attributed to its edge');
    equal(delivery.fromRoleId, 'role-relic-hierarchy-navigator', 'delivery names the source role');
    equal(delivery.toRoleId, 'role-relic-gestalt-pressure-tables', 'delivery names the target role');
    equal(delivery.eventType, 'selection', 'delivery carries the event type');
    equal(delivery.source, 'role-relic-hierarchy-navigator', 'delivery source is the publishing role');
    equal(wiring.publish('role-relic-gestalt-pressure-tables', 'selection'), 0, 'publishing from an unwired role delivers nothing');
    equal(wiring.deliveries().length, 1, 'delivery log is append-only and deterministic');
    logs.push('publish: a valid edge publishes and the delivery is attributable (edge, source, target, type)');
  }

  // ── Port-scoped publish + target inputs (item 2) ──
  {
    const model = twoRoleModel();
    const wiring = createEventWiring();
    const edge: WireEdge = {
      fromRoleId: 'role-relic-hierarchy-navigator',
      fromPort: 'selection',
      toRoleId: 'role-relic-gestalt-pressure-tables',
      toPort: 'filter',
    };
    wiring.connect(model, edge);
    const calls: string[] = [];
    const received: Array<Record<string, unknown> | undefined> = [];
    const offFirst = wiring.registerInput(edge.toRoleId, edge.toPort, (payload) => {
      calls.push('first');
      if (payload?.boom === true) throw new Error('target input failed');
      received.push(payload);
    });
    const offSecond = wiring.registerInput(edge.toRoleId, edge.toPort, (payload) => {
      calls.push('second');
      received.push(payload);
    });

    equal(wiring.publish(edge.fromRoleId, 'filter', { wrongPort: true }), 0, 'wrong output port causes no delivery');
    equal(wiring.deliveries().length, 0, 'wrong output port records no delivery');
    equal(calls.length, 0, 'wrong output port does not call target inputs');
    equal(
      wiring.publish('role-relic-wr-reducer-board', 'selection', { wrongRole: true }),
      0,
      'wrong source role causes no delivery',
    );
    equal(wiring.deliveries().length, 0, 'wrong source role records no delivery');

    const payload = { id: 'sys-2', at: edge.fromRoleId };
    equal(wiring.publish(edge.fromRoleId, 'selection', payload), 1, 'matching role and port delivers once');
    equal(calls.join(','), 'first,second', 'multiple target inputs run in FIFO registration order');
    equal(received.length, 2, 'all target inputs receive the payload');
    ok(received[0] === payload, 'target input receives payload as-is');
    equal(wiring.deliveries().length, 1, 'matching delivery is recorded once');
    ok(wiring.deliveries()[0]!.payload === payload, 'delivery records payload as-is');

    const boomPayload = { boom: true };
    calls.length = 0;
    received.length = 0;
    equal(wiring.publish(edge.fromRoleId, 'selection', boomPayload), 1, 'throwing target input does not stop delivery');
    equal(calls.join(','), 'first,second', 'throwing handler still lets later handlers run');
    equal(received.length, 1, 'later target input receives payload after earlier handler throws');
    ok(received[0] === boomPayload, 'later target input gets the same payload reference');

    const wrongPortCalls: unknown[] = [];
    const offWrongPort = wiring.registerInput(edge.toRoleId, 'wrong-port', (value) => wrongPortCalls.push(value));
    wiring.publish(edge.fromRoleId, 'selection', { id: 'sys-3' });
    equal(wrongPortCalls.length, 0, 'target input on another input port is not called');

    calls.length = 0;
    received.length = 0;
    equal(wiring.publish(edge.fromRoleId, 'selection'), 1, 'matching publish without payload delivers');
    equal(received.length, 2, 'target inputs are called with undefined payload');
    equal(received[0], undefined, 'target input receives undefined when payload is omitted');
    equal(wiring.deliveries().at(-1)?.payload, undefined, 'delivery records undefined payload when omitted');

    offFirst();
    offFirst();
    offWrongPort();
    calls.length = 0;
    received.length = 0;
    equal(wiring.publish(edge.fromRoleId, 'selection', { id: 'sys-4' }), 1, 'delivery continues after input unregister');
    equal(calls.join(','), 'second', 'unregistered target input is removed');
    offSecond();
    offSecond();
    calls.length = 0;
    equal(wiring.publish(edge.fromRoleId, 'selection', { id: 'sys-5' }), 1, 'delivery proceeds with no target inputs');
    equal(calls.length, 0, 'no target inputs are called after all unregister');
    ok(
      wiring.deliveries().every((delivery) => delivery.edgeId === wireEdgeId(edge)),
      'every delivery is attributed to the matching edge',
    );
    logs.push(
      'port routing: wrong port/role records nothing, matching port calls FIFO target inputs with payload as-is, handler failures stay isolated',
    );

    // Missing handler is safe and dispose tears down edges and target inputs.
    const fresh = createEventWiring();
    fresh.connect(model, edge);
    equal(fresh.publish(edge.fromRoleId, 'selection', { id: 'none' }), 1, 'publish with no registered inputs still delivers');
    let disposedCalls = 0;
    fresh.registerInput(edge.toRoleId, edge.toPort, () => {
      disposedCalls += 1;
    });
    fresh.dispose();
    fresh.dispose();
    equal(fresh.edges().length, 0, 'dispose removes all edges');
    equal(fresh.publish(edge.fromRoleId, 'selection', { id: 'after' }), 0, 'disposed wiring causes no deliveries');
    equal(disposedCalls, 0, 'disposed wiring does not call target inputs');
    logs.push('dispose: removes edges and target inputs idempotently with no further deliveries');
  }

  // ── Disconnect: remove one edge without purging delivery history ──
  {
    const wiring = createEventWiring();
    const model = twoRoleModel();
    const id = wiring.connect(model, {
      fromRoleId: 'role-relic-hierarchy-navigator',
      fromPort: 'selection',
      toRoleId: 'role-relic-gestalt-pressure-tables',
      toPort: 'filter',
    });
    equal(wiring.publish('role-relic-hierarchy-navigator', 'selection'), 1, 'disconnect: edge delivers before removal');
    equal(wiring.disconnect(id), true, 'disconnect removes a connected edge by id');
    equal(wiring.edges().length, 0, 'disconnect removes the edge from edges()');
    equal(wiring.publish('role-relic-hierarchy-navigator', 'selection'), 0, 'disconnected edge no longer delivers');
    equal(wiring.deliveries().length, 1, 'disconnect keeps prior delivery history');
    equal(wiring.disconnect(id), false, 'disconnect returns false for an unknown id');
    equal(
      wiring.connect(model, {
        fromRoleId: 'role-relic-hierarchy-navigator',
        fromPort: 'selection',
        toRoleId: 'role-relic-gestalt-pressure-tables',
        toPort: 'filter',
      }),
      id,
      'a disconnected edge can be connected again with the same id',
    );
    logs.push('disconnect: removes one edge and unsubscribes it while retaining delivery history');
  }

  // ── Prune: roles removed by a P5-D edit drop their edges ──
  {
    const wiring = createEventWiring();
    const model = twoRoleModel();
    wiring.connect(model, {
      fromRoleId: 'role-relic-hierarchy-navigator',
      fromPort: 'selection',
      toRoleId: 'role-relic-gestalt-pressure-tables',
      toPort: 'filter',
    });
    const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
    const rebuilt = placeRelic(seedBuilderSurface(), 'relic-wr-reducer-board', 'main', palette);
    const dropped = wiring.prune(rebuilt);
    equal(dropped.length, 1, 'prune drops the edge whose roles vanished');
    equal(wiring.edges().length, 0, 'no edges survive their roles');
    equal(wiring.publish('role-relic-hierarchy-navigator', 'selection'), 0, 'a pruned edge no longer delivers');
    logs.push('prune: edges for roles removed by an edit are unsubscribed and dropped');
  }

  // ── Port-aware prune: capability edits that leave ports unresolved ──
  {
    const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
    let threeRole = twoRoleModel();
    threeRole = placeRelic(threeRole, 'relic-wr-reducer-board', 'main', palette);
    const edgeA: WireEdge = {
      fromRoleId: 'role-relic-hierarchy-navigator',
      fromPort: 'selection',
      toRoleId: 'role-relic-gestalt-pressure-tables',
      toPort: 'filter',
    };
    const edgeB: WireEdge = {
      fromRoleId: 'role-relic-hierarchy-navigator',
      fromPort: 'selection',
      toRoleId: 'role-relic-wr-reducer-board',
      toPort: 'filter',
    };
    type EditableIR = {
      roles: Record<string, { capability: { id: string } }>;
      layoutTree?: unknown;
    };

    // Source output port unresolved while both roles stay placed.
    {
      const wiring = createEventWiring();
      const idA = wiring.connect(threeRole, edgeA);
      const idB = wiring.connect(threeRole, edgeB);
      equal(
        wiring.publish('role-relic-hierarchy-navigator', 'selection'),
        2,
        'port-prune: edges deliver before capability edit',
      );
      equal(wiring.deliveries().length, 2, 'port-prune: deliveries recorded before prune');
      const edited = JSON.parse(JSON.stringify(builderToDesignIR(threeRole))) as EditableIR;
      edited.roles['role-relic-hierarchy-navigator']!.capability.id = 'MetricSeries';
      const changed = applyDesignIREdit(edited, threeRole);
      const dropped = wiring.prune(changed);
      equal(dropped.length, 2, 'port-prune: drops edges whose source output port is unresolved');
      equal(
        dropped.join(','),
        `${idA},${idB}`,
        'port-prune: returns dropped ids in original connection order',
      );
      equal(wiring.edges().length, 0, 'port-prune: no source-port-unresolved edges survive');
      equal(
        wiring.publish('role-relic-hierarchy-navigator', 'selection'),
        0,
        'port-prune: source-invalid edges no longer deliver',
      );
      equal(wiring.deliveries().length, 2, 'port-prune: prune retains delivery history');
      equal(wiring.prune(changed).length, 0, 'port-prune: second prune is idempotent');
      logs.push('prune: source output port invalidated by a capability edit drops edges in order');
    }

    // Target input port unresolved while both roles stay placed; valid edge survives.
    {
      const wiring = createEventWiring();
      const idA = wiring.connect(threeRole, edgeA);
      const idB = wiring.connect(threeRole, edgeB);
      equal(
        wiring.publish('role-relic-hierarchy-navigator', 'selection'),
        2,
        'port-prune: target-case edges deliver before edit',
      );
      const edited = JSON.parse(JSON.stringify(builderToDesignIR(threeRole))) as EditableIR;
      edited.roles['role-relic-gestalt-pressure-tables']!.capability.id = 'MetricSeries';
      const changed = applyDesignIREdit(edited, threeRole);
      const dropped = wiring.prune(changed);
      equal(dropped.length, 1, 'port-prune: drops edge whose target input port is unresolved');
      equal(dropped[0], idA, 'port-prune: returns the target-invalid edge id');
      equal(wiring.edges().length, 1, 'port-prune: valid edge survives another edge pruning');
      equal(wiring.edges()[0]!.toPort, 'filter', 'port-prune: surviving edge keeps its input port');
      equal(
        wiring.publish('role-relic-hierarchy-navigator', 'selection'),
        1,
        'port-prune: surviving valid edge still delivers',
      );
      equal(
        wiring.deliveries().length,
        3,
        'port-prune: delivery history retained and valid edge recorded',
      );
      equal(wiring.prune(changed).length, 0, 'port-prune: second target prune is idempotent');
      ok(wiring.edges().some((edge) => wireEdgeId(edge) === idB), 'port-prune: other valid edge id survives');
      logs.push('prune: target input port invalidated by a capability edit drops only that edge');
    }
  }

  // ── Per-surface isolation: separate wiring instances ─────────────────────
  {
    const model = twoRoleModel();
    const edge: WireEdge = {
      fromRoleId: 'role-relic-hierarchy-navigator',
      fromPort: 'selection',
      toRoleId: 'role-relic-gestalt-pressure-tables',
      toPort: 'filter',
    };
    const surfaceA = createEventWiring();
    const surfaceB = createEventWiring();
    const idA = surfaceA.connect(model, edge);
    equal(surfaceA.edges().length, 1, 'surface A has its own edge');
    equal(surfaceB.edges().length, 0, 'surface B does not see surface A edge');
    equal(surfaceA.publish('role-relic-hierarchy-navigator', 'selection'), 1, 'surface A delivers');
    equal(surfaceB.publish('role-relic-hierarchy-navigator', 'selection'), 0, 'surface B publishes nothing');
    equal(surfaceA.deliveries().length, 1, 'surface A keeps its own delivery');
    equal(surfaceB.deliveries().length, 0, 'surface B keeps its own delivery log');

    // The same deterministic edge is allowed on a different surface.
    const idB = surfaceB.connect(model, edge);
    equal(idB, idA, 'the deterministic edge id is unchanged');
    equal(surfaceB.edges().length, 1, 'surface B accepts the same edge independently');
    const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
    const rebuilt = placeRelic(seedBuilderSurface(), 'relic-wr-reducer-board', 'main', palette);
    equal(surfaceA.prune(rebuilt).length, 1, 'pruning surface A drops only surface A edges');
    equal(surfaceA.edges().length, 0, 'surface A has no edges after its prune');
    equal(surfaceB.edges().length, 1, 'surface B edge survives prune of surface A');
    equal(surfaceB.publish('role-relic-hierarchy-navigator', 'selection'), 1, 'surface B still delivers after A prunes');

    // edges() and deliveries() return copies, not internal arrays.
    const edgesCopy = surfaceB.edges();
    edgesCopy.pop();
    equal(surfaceB.edges().length, 1, 'mutating the edges copy does not change internal edges');
    const deliveriesCopy = surfaceB.deliveries();
    deliveriesCopy.pop();
    equal(surfaceB.deliveries().length, 1, 'mutating the deliveries copy does not change internal deliveries');
    logs.push('isolation: separate wiring instances keep edges, prune, and deliveries independent');
  }

  // ── P5-D: applyDesignIREdit round-trip + roles/layoutTree edits ──
  {
    const model = twoRoleModel();
    const emitted = builderToDesignIR(model);

    // Round-trip identity: submitting the emitted document changes nothing.
    const same = applyDesignIREdit(JSON.parse(JSON.stringify(emitted)), model);
    equal(
      serializeSurfaceLayoutModel(same),
      serializeSurfaceLayoutModel(model),
      'an unchanged DesignIR reproduces the model exactly',
    );

    // Roles edit: adding a role with a new layoutBias creates its region.
    const edited = JSON.parse(JSON.stringify(emitted)) as {
      roles: Record<string, { capability: { id: string }; constraints: { layoutBias: string } }>;
      layoutTree: unknown;
    };
    edited.roles['role-relic-wr-reducer-board'] = {
      capability: { id: 'StatusBoard' },
      constraints: { layoutBias: 'footer' },
    };
    // Same layoutTree as current (unmodified) → roles drive the rebuild.
    const applied = applyDesignIREdit(edited, model);
    const footer = applied.regions.find((region) => region.kind === 'footer');
    ok(footer !== undefined, 'a new layoutBias creates its region');
    equal(footer!.id, 'region-footer', 'a new-kind region gets the canonical fallback id');
    equal(footer!.placements[0]?.roleId, 'role-relic-wr-reducer-board', 'the added role is placed in its region');
    equal(
      applied.regions.find((region) => region.id === 'main')!.placements.length,
      1,
      'existing regions keep their ids and placements',
    );

    // layoutTree edit: an edited authoring tree wins over roles.
    const treeEdited = JSON.parse(JSON.stringify(emitted)) as {
      layoutTree: { regions: Array<{ id: string; placements: Array<{ roleId: string }> }> };
    };
    treeEdited.layoutTree.regions[0]!.placements = [];
    const treeApplied = applyDesignIREdit(treeEdited, model);
    equal(
      treeApplied.regions.find((region) => region.id === 'main')!.placements.length,
      0,
      'an edited layoutTree is honoured verbatim',
    );

    throwsBuilderCode(() => applyDesignIREdit(null, model), 'INVALID_DESIGNIR', 'a null document is refused');
    throwsBuilderCode(() => applyDesignIREdit({ id: 'x', roles: {} }, model), 'INVALID_DESIGNIR', 'a role-less document is refused');
    throwsBuilderCode(
      () => applyDesignIREdit({ id: 'x', roles: { 'role-a': { constraints: { layoutBias: 'main' } } } }, model),
      'INVALID_DESIGNIR',
      'a role without a capability is refused',
    );
    logs.push('ast sync: round-trip identity holds; roles edits and layoutTree edits apply; invalid documents are refused');
  }

  // ── P5-D: compile provenance is deterministic ──
  {
    const model = twoRoleModel();
    const first = compileBuilderDesignIR(model);
    const second = compileBuilderDesignIR(model);
    equal(first.caption, second.caption, 'compiling the same model twice yields the identical caption');
    ok(first.caption.includes('compiled authored-surface via compileDesignIR'), 'caption names the compiled surface');
    equal(first.roleCount, 2, 'provenance counts the placed roles');
    // Canonical compiler behaviour: single-surface documents compile under the
    // "main" surface key, so the active surface is "main" (not the IR id).
    equal(first.activeSurfaceId, 'main', 'compiled active surface follows the compiler main-key default');
    equal(first.surfaceCount, 1, 'one compiled surface');
    const rebuilt = applyDesignIREdit(builderToDesignIR(model), model);
    equal(compileBuilderDesignIR(rebuilt).caption, first.caption, 'provenance survives a round-trip edit unchanged');
    logs.push('provenance: compile caption is deterministic and survives edits');
  }

  // ── P5-C persistence: SavedBuilderViewSpec.edges + hydration ──
  {
    const model = twoRoleModel();
    const roleA = 'role-relic-hierarchy-navigator';
    const roleB = 'role-relic-gestalt-pressure-tables';
    const edgeAB: WireEdge = {
      fromRoleId: roleA,
      fromPort: 'selection',
      toRoleId: roleB,
      toPort: 'filter',
    };
    const edgeBA: WireEdge = {
      fromRoleId: roleB,
      fromPort: 'selection',
      toRoleId: roleA,
      toPort: 'filter',
    };
    const storage = memoryStorage();
    const saved = saveBuilderViewSpec(model, storage, '2026-12-17T00:00:00.000Z', [edgeBA, edgeAB]);
    equal(saved.version, 1, 'wiring persistence keeps bundle version 1');
    equal(
      JSON.stringify(saved.edges),
      JSON.stringify([edgeBA, edgeAB]),
      'save includes the supplied edges in persisted order',
    );
    const parsed = parseBuilderViewSpecBundle(
      storage.getItem(SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY) as string,
    );
    equal(
      JSON.stringify(parsed.edges),
      JSON.stringify([edgeBA, edgeAB]),
      'parse returns the saved edges in persisted order',
    );

    const loaded = loadBuilderViewSpec(storage, seedBuilderSurface());
    equal(
      loaded.wiring.edges().map(wireEdgeId).join(','),
      [wireEdgeId(edgeBA), wireEdgeId(edgeAB)].join(','),
      'load hydrates valid edges into EventWiring in persisted order',
    );
    equal(loaded.hydration.droppedEdges, 0, 'valid hydration drops no edges');
    equal(loaded.hydration.droppedEdgeIds.length, 0, 'valid hydration reports no dropped ids');
    equal(
      loaded.wiring.publish(roleB, 'selection'),
      1,
      'a hydrated edge is live and publishes to its attributable target',
    );
    equal(
      loaded.wiring.deliveries()[0]?.edgeId,
      wireEdgeId(edgeBA),
      'the hydrated delivery is attributed to its canonical edge id',
    );

    // Old bundles with no edges field remain valid and default to [].
    const oldDocument = JSON.parse(
      storage.getItem(SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY) as string,
    ) as Record<string, unknown>;
    delete oldDocument.edges;
    const oldRaw = JSON.stringify(oldDocument);
    const oldParsed = parseBuilderViewSpecBundle(oldRaw);
    equal(JSON.stringify(oldParsed.edges), JSON.stringify([]), 'an old bundle without edges defaults to []');
    const oldStorage = memoryStorage();
    oldStorage.setItem(SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY, oldRaw);
    const oldLoaded = loadBuilderViewSpec(oldStorage, seedBuilderSurface());
    equal(oldLoaded.wiring.edges().length, 0, 'an old bundle hydrates no wiring');
    equal(oldLoaded.hydration.droppedEdges, 0, 'an old bundle reports no dropped edges');

    // Malformed edges are a structural parse/restore failure.
    const base = saveBuilderViewSpec(model, storage, '2026-12-17T00:01:00.000Z', []);
    const malformedEdges: unknown[] = [
      {},
      [{ ...edgeAB, fromPort: '' }],
      [{ ...edgeAB, toPort: 3 }],
      ['not-an-edge'],
    ];
    malformedEdges.forEach((edges, index) => {
      throwsBuilderCode(
        () =>
          parseBuilderViewSpecBundle(
            JSON.stringify({ ...base, edges }),
          ),
        'INVALID_VIEWSPEC',
        `parse refuses malformed edges case ${index + 1}`,
      );
    });
    throwsBuilderCode(
      () =>
        restoreBuilderViewSpec(
          { ...base, edges: [{ ...edgeAB, fromRoleId: '' }] } as unknown as typeof base,
          seedBuilderSurface(),
        ),
      'INVALID_VIEWSPEC',
      'restore refuses structurally malformed edges',
    );

    // Invalid-vs-model edges are dropped during hydration, with a report.
    const unknownRole: WireEdge = {
      fromRoleId: 'role-absent',
      fromPort: 'selection',
      toRoleId: roleB,
      toPort: 'filter',
    };
    const unresolvedPort: WireEdge = { ...edgeAB, fromPort: 'filter' };
    const selfEdge: WireEdge = {
      fromRoleId: roleA,
      fromPort: 'selection',
      toRoleId: roleA,
      toPort: 'filter',
    };
    const restored = restoreBuilderViewSpec(
      {
        ...base,
        edges: [edgeAB, unknownRole, unresolvedPort, selfEdge, edgeAB],
      },
      seedBuilderSurface(),
    );
    equal(
      restored.wiring.edges().map(wireEdgeId).join(','),
      wireEdgeId(edgeAB),
      'hydration connects only the valid edge subset',
    );
    equal(restored.wiring.publish(roleA, 'selection'), 1, 'the valid hydrated edge publishes once');
    equal(restored.hydration.droppedEdges, 4, 'hydration reports the dropped edge count');
    equal(
      restored.hydration.droppedEdgeIds.join(','),
      [
        wireEdgeId(unknownRole),
        wireEdgeId(unresolvedPort),
        wireEdgeId(selfEdge),
        wireEdgeId(edgeAB),
      ].join(','),
      'hydration reports the dropped edge ids in persisted order',
    );
    logs.push('wiring persistence: edges round-trip, old bundles default empty, malformed refuses, hydration preserves order and reports drops');
  }

  return { allPassed: true, logs };
}
