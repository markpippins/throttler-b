/**
 * Slot guard surface conformance (rank 3 composition semantics, architect note `9ad6c0e4`).
 *
 * Renders with react-dom/server so the refusal is asserted on real markup: the occupant is
 * absent, the guard and reason are named, and the refusal treatment carries its own stroke
 * pattern (EAC-4 dual channel) while the slot's claim is preserved (F-1).
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  SERVICEDOMAIN_RUNTIME_CATALOG,
  WidgetCatalog,
  analyzeComposition,
  evaluateSlotGuards,
  registerPinnedHosts,
  validateViewSpec,
  type CapabilityContract,
  type CapabilityId,
  type ResolvedSlot,
  type SlotGuardEvaluator,
  type SlotReadSetSnapshot,
  type ViewSpec,
  type WidgetInstance,
} from '@nexus/projection-core';
import { SlotHost } from '../components/SlotHost';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function instance(id: string, type: string, contract: CapabilityId): WidgetInstance {
  return {
    id,
    contract: {} as CapabilityContract,
    widget: { id: type, type, props: {}, contract },
  };
}

const HOST_ID = 'catalog-1';

function catalogSpec(): ViewSpec {
  const host = instance(HOST_ID, 'ServiceDomainAndRuntimeCatalog', 'EntityCollection');
  return {
    id: 'spec-guards',
    layout: { nodes: [] },
    widgets: [host],
    adapters: [],
    events: [],
    composition: [
      { hostWidgetId: HOST_ID, slotId: 'systems', occupant: { ...instance('occ-sys', 'DataTable', 'EntityCollection'), envelope: 'live' } },
      { hostWidgetId: HOST_ID, slotId: 'services', occupant: { ...instance('occ-svc', 'DataTable', 'EntityCollection'), envelope: 'live' } },
      { hostWidgetId: HOST_ID, slotId: 'servers', occupant: { ...instance('occ-srv', 'DataTable', 'EntityCollection'), envelope: 'live' } },
      { hostWidgetId: HOST_ID, slotId: 'deployments', occupant: { ...instance('occ-dep', 'DataTable', 'EntityCollection'), envelope: 'live' } },
    ],
  } as unknown as ViewSpec;
}

const READ_SET: SlotReadSetSnapshot = {
  parentPath: ['catalog'],
  nodes: [{ id: 'node-systems', name: 'systems', type: 'file' }],
  digest: 'sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
  capturedAt: '2026-12-03T18:30:00Z',
};

function evaluator(): SlotGuardEvaluator {
  return {
    has: (id) => id === 'systems-readable',
    evaluate(guardId, _condition, readSet) {
      if (guardId === 'systems-readable') {
        return { passed: false, reason: 'read-set has no systems table', readSetDigest: readSet.digest };
      }
      return { passed: true, readSetDigest: readSet.digest };
    },
  };
}

function sectionFor(markup: string, slotId: string): string {
  const parts = markup.split('<section ');
  return parts.find((part) => part.includes(`data-slot="${slotId}"`)) ?? '';
}

export function runSlotGuardSurfaceConformance(): { allPassed: boolean; logs: string[] } {
  const logs: string[] = [];
  const catalog = registerPinnedHosts(new WidgetCatalog());
  const resolveDefinition = (type: string) => catalog.getWidget(type);
  const base = catalogSpec();

  // ── Guards are additive: a spec without them validates and analyzes exactly as before ──
  {
    ok(validateViewSpec(base), 'a spec without guards still validates');
    ok(validateViewSpec({ ...base, schemaVersion: 1 }), 'schemaVersion stays 1 with guards allowed');
    const withGuards = {
      ...base,
      guards: { systems: [{ id: 'systems-readable', condition: 'systems present' }] },
    } as ViewSpec;
    ok(validateViewSpec(withGuards), 'a spec with guards validates');
    equal(withGuards.schemaVersion, undefined, 'no schemaVersion bump is introduced');

    const baseline = analyzeComposition(base, resolveDefinition);
    const withGuardTable = analyzeComposition(withGuards, resolveDefinition);
    equal(
      JSON.stringify(baseline.violations),
      JSON.stringify(withGuardTable.violations),
      'guards do not change V1–V9',
    );
    equal(
      baseline.slotsByHost.get(HOST_ID)?.length,
      withGuardTable.slotsByHost.get(HOST_ID)?.length,
      'guards do not change slot resolution',
    );
    logs.push('additive: guards leave validation and analyzeComposition byte-identical');
  }

  // ── Refusal reaches the markup and suppresses the occupant ──
  {
    const analysis = analyzeComposition(base, resolveDefinition);
    const report = evaluateSlotGuards(
      analysis.slotsByHost,
      { systems: [{ id: 'systems-readable', condition: 'systems present' }] },
      READ_SET,
      evaluator(),
    );
    const slots = report.slotsByHost.get(HOST_ID) ?? [];
    const systems = slots.find((slot) => slot.slotId === 'systems') as ResolvedSlot;
    equal(systems.status, 'refused', 'the guarded slot is refused');
    equal(systems.occupants.length, 0, 'the refused slot carries no occupant');
    equal(systems.refusalGuardId, 'systems-readable', 'the guard is recorded');
    equal(systems.refusalReason, 'read-set has no systems table', 'the reason is recorded');

    const markup = renderToStaticMarkup(
      createElement(SlotHost, { hostWidgetId: HOST_ID, slots }),
    );
    const refusedSection = sectionFor(markup, 'systems');
    ok(refusedSection.includes('data-status="refused"'), 'markup reports the refusal status');
    ok(refusedSection.includes('data-refusal="true"'), 'markup carries the refusal overlay');
    ok(
      refusedSection.includes('data-refusal-guard="systems-readable"'),
      'markup names the refusing guard',
    );
    ok(refusedSection.includes('data-caption="refused"'), 'markup renders the refusal caption');
    ok(
      !refusedSection.includes('data-occupant='),
      'the refused slot renders no occupant',
    );
    // EAC-4: the refusal is distinguishable by stroke pattern, not colour alone.
    ok(
      refusedSection.includes('data-stroke-pattern="double"'),
      'refusal carries the theme stroke channel',
    );
    ok(
      refusedSection.includes('data-envelope="live"'),
      'the claim channel is preserved (refusal is an overlay)',
    );

    // Unchanged slots still render their occupants.
    const servicesSection = sectionFor(markup, 'services');
    ok(servicesSection.includes('data-occupant="DataTable"'), 'unguarded slots still render');
    equal(report.refusals.length, 1, 'exactly one refusal recorded');
    logs.push('render: refused slot names its guard, drops its occupant, keeps its claim');

    // Determinism across repeated evaluation of the same pinned read-set.
    const second = evaluateSlotGuards(
      analysis.slotsByHost,
      { systems: [{ id: 'systems-readable', condition: 'systems present' }] },
      READ_SET,
      evaluator(),
    );
    equal(
      JSON.stringify(second.refusals),
      JSON.stringify(report.refusals),
      'repeated evaluation produces identical refusals',
    );
    logs.push('determinism: the same pinned read-set produces the same refusal twice');
  }

  // ── A refusal never strengthens a claim: a refused demo panel stays demo ──
  {
    const demoSpec = {
      ...catalogSpec(),
      composition: catalogSpec().composition?.map((binding) =>
        binding.slotId === 'systems'
          ? { ...binding, occupant: { ...binding.occupant, envelope: 'demo' as const } }
          : binding,
      ),
    } as ViewSpec;
    const analysis = analyzeComposition(demoSpec, resolveDefinition);
    const report = evaluateSlotGuards(
      analysis.slotsByHost,
      { systems: [{ id: 'systems-readable', condition: 'systems present' }] },
      READ_SET,
      evaluator(),
    );
    const systems = (report.slotsByHost.get(HOST_ID) ?? []).find((slot) => slot.slotId === 'systems');
    equal(systems?.status, 'refused', 'the demo slot is refused');
    equal(systems?.effectiveEnvelope, 'demo', 'refusal does not promote a demo claim to live');
    const markup = renderToStaticMarkup(
      createElement(SlotHost, { hostWidgetId: HOST_ID, slots: report.slotsByHost.get(HOST_ID) ?? [] }),
    );
    const section = sectionFor(markup, 'systems');
    ok(section.includes('data-envelope="demo"'), 'the markup keeps the demo claim');
    ok(section.includes('data-stroke-pattern="double"'), 'the refusal treatment still applies');
    logs.push('claims: a refused demo slot keeps its demo claim and takes refusal treatment');
  }

  // ── A data gap is not a refusal: degraded-missing keeps its caption ──
  {
    const partial = {
      ...base,
      composition: base.composition?.filter((binding) => binding.slotId !== 'servers'),
    } as ViewSpec;
    const analysis = analyzeComposition(partial, resolveDefinition);
    const report = evaluateSlotGuards(
      analysis.slotsByHost,
      { servers: [{ id: 'systems-readable', condition: 'never evaluated' }] },
      READ_SET,
      evaluator(),
    );
    const servers = (report.slotsByHost.get(HOST_ID) ?? []).find((slot) => slot.slotId === 'servers');
    equal(servers?.status, 'degraded-missing', 'a missing occupant is not turned into a refusal');
    ok(!!servers?.caption, 'the missing slot still names itself');
    equal(report.refusals.length, 0, 'a data gap records no refusal');

    const markup = renderToStaticMarkup(
      createElement(SlotHost, { hostWidgetId: HOST_ID, slots: report.slotsByHost.get(HOST_ID) ?? [] }),
    );
    ok(markup.includes('data-caption="missing"'), 'the degraded caption still renders');
    ok(markup.includes('data-status="degraded-missing"'), 'V9 status is unchanged');
    logs.push('data gaps: degraded-missing keeps its caption instead of becoming a refusal');
  }

  // ── Existing hosts are untouched: no guard table means no refusal ──
  {
    const analysis = analyzeComposition(base, resolveDefinition);
    const report = evaluateSlotGuards(analysis.slotsByHost, {}, READ_SET, evaluator());
    const slots = report.slotsByHost.get(HOST_ID) ?? [];
    equal(report.refusals.length, 0, 'an absent guard table refuses nothing');
    ok(slots.every((slot) => slot.status === 'filled'), 'every slot stays filled');
    equal(
      SERVICEDOMAIN_RUNTIME_CATALOG.composition?.slots.length,
      4,
      'the pinned catalog host schema is unchanged',
    );
    logs.push('regression: an unguarded surface renders exactly as before');
  }

  // ── SlotHost guard wiring (Neon item 6a) ─────────────────────────────────
  {
    const analysis = analyzeComposition(base, resolveDefinition);
    const slots = analysis.slotsByHost.get(HOST_ID) ?? [];
    const guardTable = { systems: [{ id: 'systems-readable', condition: 'systems present' }] };

    // AC1: guard props make SlotHost evaluate and refuse a guarded slot.
    const markup = renderToStaticMarkup(
      createElement(SlotHost, {
        hostWidgetId: HOST_ID,
        slots,
        guardTable,
        readSet: READ_SET,
        evaluator: evaluator(),
      }),
    );
    const refusedSection = sectionFor(markup, 'systems');
    ok(refusedSection.includes('data-status="refused"'), 'AC1: guarded slot is refused');
    ok(refusedSection.includes('data-refusal="true"'), 'AC1: refusal overlay is set');
    ok(
      refusedSection.includes('data-refusal-guard="systems-readable"'),
      'AC1: refusal names the guard',
    );
    ok(
      refusedSection.includes('data-refusal-reason="read-set has no systems table"'),
      'AC1: refusal names the reason',
    );
    ok(!refusedSection.includes('data-occupant='), 'AC1: refused slot renders no occupant');
    logs.push('slot-host guards: guarded slot is refused before render');

    // AC2: no guard props keeps current behavior.
    const unguarded = renderToStaticMarkup(createElement(SlotHost, { hostWidgetId: HOST_ID, slots }));
    ok(!unguarded.includes('data-status="refused"'), 'AC2: no guard props means no refusal');
    ok(
      sectionFor(unguarded, 'systems').includes('data-occupant="DataTable"'),
      'AC2: filled slot still renders its occupant',
    );
    logs.push('slot-host guards: absent guard props leave rendering unchanged');

    // AC3: partial guard props are opt-in and never evaluate.
    let calls = 0;
    const countingEvaluator: SlotGuardEvaluator = {
      has: () => true,
      evaluate: (_guardId, _condition, readSet) => {
        calls += 1;
        return { passed: false, readSetDigest: readSet.digest };
      },
    };
    const partial = renderToStaticMarkup(
      createElement(SlotHost, {
        hostWidgetId: HOST_ID,
        slots,
        guardTable,
        evaluator: countingEvaluator,
      }),
    );
    equal(calls, 0, 'AC3: partial guard props do not evaluate');
    ok(!partial.includes('data-status="refused"'), 'AC3: partial guard props render unchanged');
    logs.push('slot-host guards: partial guard props do not evaluate');

    // AC4: identical guard props produce byte-identical markup.
    const props = {
      hostWidgetId: HOST_ID,
      slots,
      guardTable,
      readSet: READ_SET,
      evaluator: evaluator(),
    };
    const first = renderToStaticMarkup(createElement(SlotHost, props));
    const second = renderToStaticMarkup(createElement(SlotHost, props));
    equal(first, second, 'AC4: identical guard props render byte-identical markup');
    logs.push('slot-host guards: identical guard props render deterministically');

    // AC5: unguarded siblings still render beside a refused slot.
    ok(
      sectionFor(markup, 'services').includes('data-occupant="DataTable"'),
      'AC5: unguarded sibling still renders its occupant',
    );
    logs.push('slot-host guards: unguarded siblings still render');
  }

  return { allPassed: true, logs };
}
