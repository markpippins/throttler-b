/**
 * Throttler T0 contract corpus fixture generator.
 *
 * Re-runs each corpus input through the public `@nexus/projection-core` entry
 * and rewrites `tests/fixtures/contract/cases/*.json` with the committed
 * `expected` outputs. Run to regenerate after any compiler change:
 *
 *   npx tsx tests/fixtures/contract/gen-fixtures.ts
 *
 * Refusal cases store the expected error substring; the guard case stores the
 * normalized evaluation report.
 */

import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

import {
  buildBuilderPalette,
  BUILDER_PALETTE_RELIC_IDS,
  builderToDesignIR,
  compileBuilderSurface,
  placeRelic,
  seedBuilderSurface,
} from '../../../src/surface/core/surfaceBuilderModel';
import { widgetAbsorptionService } from '../../../src/surface/widgetAbsorption';
import { registerRelicStubs } from '../../../src/surface/tests/relicStubs';
import {
  analyzeComposition,
  catalogDefinitionResolver,
  compileDesignIR,
  compileSurfaceSpec,
  evaluateSlotGuards,
  registerPinnedHosts,
  WidgetCatalog,
} from '@nexus/projection-core';

const ROOT = join(process.cwd(), 'tests', 'fixtures', 'contract', 'cases');
mkdirSync(ROOT, { recursive: true });

registerRelicStubs();

function stable(value: unknown): string {
  // Deterministic insertion order is preserved (objects are built with literal
  // key order and JSON.parse preserves it); compilation is deterministic, so
  // plain stringify is a stable normalized serialization.
  return JSON.stringify(value);
}
function writeCase(caseId: string, fixture: unknown): void {
  writeFileSync(join(ROOT, `${caseId}.json`), stable(fixture) + '\n');
}

// ── Case (i): all five relic IDs preserve widget type identity ──
{
  const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
  let model = seedBuilderSurface();
  for (const relicId of BUILDER_PALETTE_RELIC_IDS) model = placeRelic(model, relicId, 'main', palette);
  const ir = builderToDesignIR(model);
  const multi = compileDesignIR(ir);
  writeCase('case-01-relic-identity', {
    caseId: 'case-01',
    title: 'All five relic IDs preserve widget type identity through compileDesignIR',
    kind: 'equality',
    compile: 'designIR',
    input: ir,
    expected: multi,
    divergence: {
      note:
        'Known parent divergence: base Throttler (81302e49, no widgetType pin) compiles these five capabilities to DataTable/InspectorPanel/DataTable/KanbanBoard/DataTable. Documented per Analyst record 794c5182-682a-4f9b-a0a8-42cc261f1378; expected-failure text only, NOT asserted against this suite.',
      parentOutput: ['DataTable', 'InspectorPanel', 'DataTable', 'KanbanBoard', 'DataTable'],
      worktreeOutput: (multi.surfaces['main'] as any).widgets.map((w: any) => w.widget.type),
      analystRecord: '794c5182-682a-4f9b-a0a8-42cc261f1378',
      status: 'documented-expected-failure-not-asserted',
    },
  });
}

// ── Case (ii): catalog surface ──
{
  const catalogSurface = () => ({
    id: 'catalog-surface',
    roles: {
      catalog: {
        capability: { id: 'EntityCollection' },
        priority: 'primary',
        density: 'compact',
        constraints: { compositionHost: 'ServiceDomainAndRuntimeCatalog' },
      },
    },
    hierarchy: { primaryRoles: ['catalog'] },
    interactions: [],
  } as any);
  const spec = compileSurfaceSpec('catalog-surface', catalogSurface());
  writeCase('case-02-catalog-surface', {
    caseId: 'case-02',
    title: 'catalogSurface emits systems/services/servers/deployments under ServiceDomainAndRuntimeCatalog',
    kind: 'equality',
    compile: 'surfaceSpec',
    input: catalogSurface(),
    expected: spec,
  });
}

// ── Case (iii): flat legacy IR ──
{
  const input = {
    id: 'flat-surface',
    roles: { spark: { capability: { id: 'MetricSeries' }, priority: 'primary' } },
    hierarchy: { primaryRoles: ['spark'] },
    interactions: [],
  } as any;
  const spec = compileSurfaceSpec('flat-surface', input);
  writeCase('case-03-flat-legacy-ir', {
    caseId: 'case-03',
    title: 'Flat legacy IR compiles with no composition key',
    kind: 'equality',
    compile: 'surfaceSpec',
    input,
    expected: spec,
  });
}

// ── Case (iv): layout splits ──
{
  const ir = {
    id: 'split-surface',
    roles: {
      board: { capability: { id: 'WorkQueue' }, priority: 'primary', constraints: { layoutBias: 'main' } },
      rail: { capability: { id: 'InspectorPanel' }, priority: 'secondary', constraints: { layoutBias: 'sidebar' } },
    },
    hierarchy: { primaryRoles: ['board'], secondaryRoles: ['rail'] },
    interactions: [],
  } as any;
  const multi = compileDesignIR(ir);
  writeCase('case-04-layout-splits', {
    caseId: 'case-04',
    title: 'Layout splits produce region-assigned layout nodes (main/sidebar)',
    kind: 'equality',
    compile: 'designIR',
    input: ir,
    expected: multi,
  });
}

// ── Case (v): named events + ports ──
{
  const ir = {
    id: 'events-surface',
    roles: {
      source: { capability: { id: 'StatusBoard' }, priority: 'primary', constraints: { layoutBias: 'main' } },
      target: { capability: { id: 'MetricSeries' }, priority: 'secondary', constraints: { layoutBias: 'sidebar' } },
    },
    hierarchy: { primaryRoles: ['source'], secondaryRoles: ['target'] },
    interactions: [
      { verb: 'filter', sourceRole: 'source', targetRole: 'target' },
      { verb: 'select', sourceRole: 'source', targetRole: 'target' },
    ],
  } as any;
  const multi = compileDesignIR(ir);
  writeCase('case-05-named-events-ports', {
    caseId: 'case-05',
    title: 'Named events + ports emit ordered EventRoutes',
    kind: 'equality',
    compile: 'designIR',
    input: ir,
    expected: multi,
  });
}

// ── Case (vi): missing type / host refusal ──
{
  const unknownHost = {
    id: 'refuse-host',
    roles: { x: { capability: { id: 'EntityCollection' }, constraints: { compositionHost: 'InventedHostByGeneration' } } },
    hierarchy: {},
    interactions: [],
  } as any;
  const missingCapability = {
    id: 'refuse-type',
    roles: { x: { capability: { id: '' } as any, constraints: {} } },
    hierarchy: {},
    interactions: [],
  } as any;
  writeCase('case-06-missing-type-host-refusal', {
    caseId: 'case-06',
    title: 'Missing type / unknown host is refused by the compiler',
    kind: 'refusal',
    compile: 'designIR',
    refusals: [
      { input: unknownHost, expectedError: 'unknown composition host' },
      { input: missingCapability, expectedError: 'missing or invalid capability id' },
    ],
  });
}

// ── Case (vii): guard denial ──
{
  const catalogSurface = () => ({
    id: 'catalog-surface',
    roles: {
      catalog: {
        capability: { id: 'EntityCollection' },
        priority: 'primary',
        density: 'compact',
        constraints: { compositionHost: 'ServiceDomainAndRuntimeCatalog' },
      },
    },
    hierarchy: { primaryRoles: ['catalog'] },
    interactions: [],
  } as any);
  const spec = compileSurfaceSpec('catalog-surface', catalogSurface());
  const host = spec.widgets[0] as any;
  const guardTable: any = {
    [`${host.id}:systems`]: [{ id: 'guard-systems', condition: 'deny', requires: [] }],
  };
  const readSet: any = {
    parentPath: [],
    nodes: [],
    digest: 'sha256:' + '0'.repeat(64),
    capturedAt: '2026-12-20T00:00:00Z',
  };
  const catalog = registerPinnedHosts(new WidgetCatalog());
  const resolver = catalogDefinitionResolver(catalog);
  const analysis = analyzeComposition(spec, resolver);
  const report = evaluateSlotGuards(analysis.slotsByHost, guardTable, readSet, {
    has: (id: string) => id === 'guard-systems',
    evaluate: () => ({ passed: false, reason: 'policy denied', readSetDigest: readSet.digest }),
  } as any);
  writeCase('case-07-guard-denial', {
    caseId: 'case-07',
    title: 'Guard denial refuses the targeted slot',
    kind: 'equality',
    compile: 'guard',
    input: { spec, guardTable, readSet },
    expected: {
      refusals: report.refusals,
      slotsByHost: Object.fromEntries(
        [...report.slotsByHost.entries()].map(([hostId, slots]) => [
          hostId,
          slots.map((s: any) => ({
            slotId: s.slotId,
            status: s.status,
            refusal: s.refusal,
            refusalGuardId: s.refusalGuardId,
            refusalReason: s.refusalReason,
          })),
        ]),
      ),
      readSetDigest: report.readSetDigest,
    },
  });
}

console.log('T0 contract corpus fixtures regenerated.');
