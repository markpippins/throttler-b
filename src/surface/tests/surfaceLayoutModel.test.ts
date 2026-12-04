/**
 * SurfaceLayoutModel conformance (Phase 5 slice P5-A, pure data).
 *
 * Probeable without pixels: canonical-JSON round-trip identity, typed
 * rejection of invalid splits, deterministic serialization, agreement
 * between the model's regions and the regions the real compiler derives
 * from the emitted DesignIR, and a structural check that this module did
 * NOT become a host (no pinned entry, no CompositionSchema).
 */

import {
  PINNED_HOST_DEFINITIONS,
  SERVICEDOMAIN_RUNTIME_CATALOG,
  compileDesignIR,
  registerPinnedHosts,
  WidgetCatalog,
} from '../../../typescript/projection-core/src/index';
import {
  createSurfaceLayoutModel,
  deserializeSurfaceLayoutModel,
  deriveHierarchy,
  fromDesignIR,
  layoutModelsEqual,
  serializeSurfaceLayoutModel,
  SurfaceLayoutError,
  toDesignIR,
  validateGridSplit,
  withGridSplit,
  type SurfaceLayoutModel,
} from '../core/surfaceLayoutModel';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function throwsCode(fn: () => unknown, code: string, message: string): void {
  try {
    fn();
  } catch (error) {
    ok(error instanceof SurfaceLayoutError, `${message}: expected SurfaceLayoutError, got ${String(error)}`);
    equal((error as SurfaceLayoutError).code, code, `${message}: error code`);
    return;
  }
  throw new Error(`${message}: expected a throw, but nothing was thrown`);
}

function sampleModel(): SurfaceLayoutModel {
  return createSurfaceLayoutModel({
    version: 1,
    surfaceId: 'ops-overview',
    name: 'Ops Overview',
    regions: [
      {
        id: 'masthead',
        kind: 'header',
        placements: [{ roleId: 'kpis', capability: 'KeyMetricMatrix', priority: 'primary' }],
      },
      {
        id: 'board',
        kind: 'main',
        split: { axis: 'columns', fractions: [0.6, 0.4] },
        placements: [
          { roleId: 'queue', capability: 'WorkQueue', priority: 'primary' },
          { roleId: 'timeline', capability: 'Timeline', priority: 'secondary' },
        ],
      },
      {
        id: 'rail',
        kind: 'sidebar',
        split: { axis: 'rows', fractions: [0.5, 0.3, 0.2] },
        placements: [{ roleId: 'inspector', capability: 'InspectorPanel', priority: 'secondary' }],
      },
      {
        id: 'foot',
        kind: 'footer',
        placements: [{ roleId: 'audit', capability: 'AuditStream', priority: 'ambient' }],
      },
    ],
  });
}

export function runSurfaceLayoutModelConformance(): { allPassed: boolean; logs: string[] } {
  const logs: string[] = [];
  const model = sampleModel();

  // ── AC: canonical-JSON round-trip identity ──
  {
    const json = serializeSurfaceLayoutModel(model);
    const restored = deserializeSurfaceLayoutModel(json);
    ok(layoutModelsEqual(model, restored), 'deserialize(serialize(model)) is identical');
    equal(serializeSurfaceLayoutModel(restored), json, 're-serialization is stable');
    equal(restored.regions[1]?.split?.fractions.join(','), '0.6,0.4', 'column split survives');
    equal(restored.regions[2]?.split?.axis, 'rows', 'row split axis survives');
    logs.push('round-trip: canonical JSON preserves regions, placements and both splits');
  }

  // ── AC: deterministic serialization ──
  {
    equal(
      serializeSurfaceLayoutModel(sampleModel()),
      serializeSurfaceLayoutModel(sampleModel()),
      'equal models serialize identically',
    );
    const reorderedKeys = JSON.parse(
      '{"regions":[{"placements":[{"capability":"KeyMetricMatrix","roleId":"kpis","priority":"primary"}],"kind":"header","id":"masthead"},{"placements":[{"capability":"WorkQueue","roleId":"queue","priority":"primary"},{"capability":"Timeline","roleId":"timeline","priority":"secondary"}],"split":{"fractions":[0.6,0.4],"axis":"columns"},"kind":"main","id":"board"},{"placements":[{"capability":"InspectorPanel","roleId":"inspector","priority":"secondary"}],"split":{"fractions":[0.5,0.3,0.2],"axis":"rows"},"kind":"sidebar","id":"rail"},{"placements":[{"capability":"AuditStream","roleId":"audit","priority":"ambient"}],"kind":"footer","id":"foot"}],"name":"Ops Overview","surfaceId":"ops-overview","version":1}',
    ) as SurfaceLayoutModel;
    equal(
      serializeSurfaceLayoutModel(createSurfaceLayoutModel(reorderedKeys)),
      serializeSurfaceLayoutModel(model),
      'object key order in the source does not affect the canonical string',
    );
    logs.push('determinism: identical models and key-reordered models serialize identically');
  }

  // ── AC: invalid splits rejected with typed errors ──
  {
    equal(validateGridSplit({ axis: 'columns', fractions: [0.5, 0.5] }).length, 0, 'valid split passes');
    ok(validateGridSplit({ axis: 'columns', fractions: [0.5, 0.4] }).length > 0, 'bad sum flagged');
    ok(validateGridSplit({ axis: 'diagonal', fractions: [0.5, 0.5] }).length > 0, 'bad axis flagged');
    ok(validateGridSplit({ axis: 'rows', fractions: [1] }).length > 0, 'single track flagged');

    throwsCode(
      () => withGridSplit(model, 'board', { axis: 'columns', fractions: [0.5, 0.4] }),
      'FRACTION_SUM',
      'sum != 1 rejected',
    );
    throwsCode(
      () => withGridSplit(model, 'board', { axis: 'columns', fractions: [0, 1] }),
      'FRACTION_RANGE',
      'zero fraction rejected',
    );
    throwsCode(
      () => withGridSplit(model, 'board', { axis: 'columns', fractions: [1.2, -0.2] }),
      'FRACTION_RANGE',
      'out-of-range fraction rejected',
    );
    throwsCode(
      () => withGridSplit(model, 'board', { axis: 'columns', fractions: [1] } as never),
      'INVALID_SPLIT',
      'single-track split rejected',
    );
    throwsCode(
      () => withGridSplit(model, 'no-such-region', { axis: 'rows', fractions: [0.5, 0.5] }),
      'UNKNOWN_REGION',
      'unknown region rejected',
    );
    throwsCode(
      () => deserializeSurfaceLayoutModel('{not json'),
      'INVALID_JSON',
      'malformed JSON rejected',
    );
    throwsCode(
      () =>
        createSurfaceLayoutModel({
          version: 1,
          surfaceId: 'dup',
          regions: [
            { id: 'same', kind: 'main', placements: [{ roleId: 'a', capability: 'WorkQueue' }] },
            { id: 'same', kind: 'sidebar', placements: [{ roleId: 'b', capability: 'Timeline' }] },
          ],
        }),
      'DUPLICATE_REGION',
      'duplicate region id rejected',
    );
    throwsCode(
      () =>
        createSurfaceLayoutModel({
          version: 1,
          surfaceId: 'dup-role',
          regions: [
            { id: 'r1', kind: 'main', placements: [{ roleId: 'a', capability: 'WorkQueue' }] },
            { id: 'r2', kind: 'sidebar', placements: [{ roleId: 'a', capability: 'Timeline' }] },
          ],
        }),
      'DUPLICATE_ROLE',
      'role placed twice rejected',
    );
    logs.push('validation: invalid splits, duplicate regions/roles and bad JSON throw typed codes');
  }

  // ── AC: withGridSplit is pure ──
  {
    const before = serializeSurfaceLayoutModel(model);
    const split = withGridSplit(model, 'masthead', { axis: 'columns', fractions: [0.25, 0.75] });
    equal(serializeSurfaceLayoutModel(model), before, 'input model is not mutated');
    equal(split.regions[0]?.split?.fractions.join(','), '0.25,0.75', 'new split applied');
    ok(split !== model && split.regions[0] !== model.regions[0], 'returns fresh objects');
    logs.push('purity: withGridSplit returns a new model and leaves the input untouched');
  }

  // ── AC: serialization into the DesignIR region tree ──
  {
    const ir = toDesignIR(model);
    equal(ir.id, 'ops-overview', 'document id carries the surface id');
    equal(ir.roles?.kpis?.constraints?.layoutBias, 'header', 'header region carried by layoutBias');
    equal(ir.roles?.queue?.constraints?.layoutBias, 'main', 'main region carried by layoutBias');
    equal(ir.roles?.inspector?.constraints?.layoutBias, 'sidebar', 'sidebar region carried by layoutBias');
    equal(ir.roles?.audit?.constraints?.layoutBias, 'footer', 'footer region carried by layoutBias');
    const hierarchy = deriveHierarchy(model);
    equal(hierarchy.primaryRoles?.join(','), 'kpis,queue,timeline', 'primary band in authored order');
    equal(hierarchy.secondaryRoles?.join(','), 'inspector', 'secondary band');
    equal(hierarchy.ambientRoles?.join(','), 'audit', 'ambient band');
    ok(layoutModelsEqual(ir.layoutTree, model), 'authoring tree embedded for split round-trip');
    logs.push('toDesignIR: layoutBias + hierarchy carry the region tree, layoutTree carries splits');
  }

  // ── AC: DesignIR round trip, with and without the embedded tree ──
  {
    const ir = toDesignIR(model);
    ok(layoutModelsEqual(fromDesignIR(ir), model), 'fromDesignIR(toDesignIR(model)) is identical');

    // A consumer that strips layoutTree still recovers the same regions.
    const stripped = JSON.parse(JSON.stringify(ir)) as Record<string, unknown>;
    delete stripped.layoutTree;
    const derived = fromDesignIR(stripped as never);
    equal(derived.regions.map((region) => region.kind).join(','), 'header,main,sidebar,footer', 'regions recovered from layoutBias alone');
    equal(
      derived.regions.flatMap((region) => region.placements.map((p) => p.roleId)).join(','),
      'kpis,queue,timeline,inspector,audit',
      'placements recovered in authored order',
    );
    ok(
      derived.regions.every((region) => region.split === undefined),
      'derived model carries no invented splits',
    );

    throwsCode(
      () => fromDesignIR({ roles: {} }),
      'INVALID_MODEL',
      'empty DesignIR rejected',
    );
    logs.push('fromDesignIR: full fidelity with layoutTree, region-faithful derivation without it');
  }

  // ── AC: the emitted DesignIR compiles and the compiler agrees on regions ──
  {
    const compiled = compileDesignIR(toDesignIR(model));
    const surface = compiled.surfaces.main as NonNullable<(typeof compiled.surfaces)['main']>;
    ok(surface !== undefined, 'compiled surface exists');
    const regionByWidget = new Map(surface.layout.nodes.map((node) => [node.widgetId, node.region]));
    const widgetByRole = new Map(surface.widgets.map((widget) => [widget.role, widget.id]));
    const expected: Array<[string, string]> = [
      ['kpis', 'header'],
      ['queue', 'main'],
      ['timeline', 'main'],
      ['inspector', 'sidebar'],
      ['audit', 'footer'],
    ];
    for (const [role, region] of expected) {
      equal(
        regionByWidget.get(widgetByRole.get(role) as string),
        region,
        `compiler places ${role} in ${region}`,
      );
    }
    logs.push('compile agreement: compileDesignIR derives the same regions the model declares');
  }

  // ── AC: plain data, never a host ──
  {
    ok(
      !PINNED_HOST_DEFINITIONS.some((definition) => definition.id === 'SurfaceLayoutModel'),
      'layout model is not a pinned host',
    );
    const catalog = registerPinnedHosts(new WidgetCatalog());
    ok(
      catalog.getWidget('SurfaceLayoutModel') === undefined,
      'layout model registers no composition host',
    );
    equal(
      SERVICEDOMAIN_RUNTIME_CATALOG.composition?.slots.length,
      4,
      'catalog host keeps its four slots (unchanged by the model)',
    );
    const ir = toDesignIR(model);
    ok(
      !Object.values(ir.roles ?? {}).some((role) => role.constraints?.compositionHost !== undefined),
      'no role carries a compositionHost',
    );
    ok(!serializeSurfaceLayoutModel(model).includes('CompositionSchema'), 'no CompositionSchema emitted');
    logs.push('host separation: the model emits roles only and registers no host');
  }

  return { allPassed: true, logs };
}
