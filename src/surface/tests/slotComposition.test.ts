/**
 * Slot / Composition contract — surface conformance
 * (record d43a8d6d §9, §11 AC3 render, AC4 render, AC7, A2 parity)
 *
 * Rendered with react-dom/server so the assertions are real markup without a browser:
 * AC3 "renders 4 populated slots" and AC4's degraded placeholder are both observable here.
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  ATLAS_TOPOLOGY_CANVAS,
  EPISTEMIC_CLAIMS,
  PATH_DOCUMENTATION_REGISTRY,
  RendererAdapterRegistry,
  SERVICEDOMAIN_RUNTIME_CATALOG,
  WidgetCatalog,
  analyzeComposition,
  registerPinnedHosts,
  resolveDocumentation,
  validateComposition,
  type CapabilityContract,
  type CapabilityId,
  type DocumentationEntry,
  type DocumentationRegistry,
  type SlotBinding,
  type ViewSpec,
  type WidgetInstance,
} from '../../../typescript/projection-core/src/index';
import { SlotHost } from '../components/SlotHost';
import { ServiceDomainAndRuntimeCatalogRelic } from '../relics/HarvestedRelics';
import { AUTHORITATIVE_THEMES } from '../core/themeRegistry';
import { widgetAbsorptionService } from '../widgetAbsorption';

function assert(condition: unknown, message: string): asserts condition {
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

function bind(hostWidgetId: string, slotId: string, occupant: WidgetInstance, order?: number): SlotBinding {
  const binding: SlotBinding = { hostWidgetId, slotId, occupant };
  if (order !== undefined) binding.order = order;
  return binding;
}

function countOccurrences(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

/** The ids a rendered host actually emitted, in markup order. */
function renderedSlotIds(markup: string): string[] {
  return Array.from(markup.matchAll(/data-slot="([^"]+)"/g), (match) => match[1]!);
}

/** React escapes `&` and `"` in text nodes; captions contain quoted slot ids. */
function escapeText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

export function runSlotCompositionConformance(): { allPassed: boolean; logs: string[] } {
  const logs: string[] = [];
  const catalog = registerPinnedHosts(new WidgetCatalog());
  const resolver = (widgetType: string) => catalog.getWidget(widgetType);

  const host = instance('catalog-1', 'ServiceDomainAndRuntimeCatalog', 'EntityCollection');
  const bindings: SlotBinding[] = [
    bind('catalog-1', 'systems', instance('tbl-systems', 'DataTable', 'EntityCollection'), 0),
    bind('catalog-1', 'services', instance('tbl-services', 'DataTable', 'EntityCollection'), 1),
    bind('catalog-1', 'servers', instance('tbl-servers', 'DataTable', 'EntityCollection'), 2),
    bind('catalog-1', 'deployments', instance('tbl-deployments', 'DataTable', 'EntityCollection'), 3),
  ];

  const spec: ViewSpec = {
    id: 'surface-catalog',
    layout: { nodes: [] },
    widgets: [host],
    adapters: [],
    events: [],
    composition: bindings,
  };

  // ONE analysis: its `violations` are the report and its `slotsByHost` is what renders.
  const catalogAnalysis = analyzeComposition(spec, resolver);
  equal(catalogAnalysis.violations.length, 0, 'catalog composition is valid');

  // ── AC3: renders four populated slots ──────────────────────────────
  const schema = SERVICEDOMAIN_RUNTIME_CATALOG.composition;
  assert(schema, 'catalog declares a CompositionSchema');
  const filled = catalogAnalysis.slotsByHost.get(host.id);
  assert(filled, 'analysis resolved the catalog host');
  equal(filled.length, 4, 'analysis resolved every declared slot');
  const filledMarkup = renderToStaticMarkup(
    createElement(SlotHost, { hostWidgetId: host.id, slots: filled }),
  );

  equal(countOccurrences(filledMarkup, 'data-slot='), 4, 'four slots rendered');
  equal(countOccurrences(filledMarkup, 'data-status="filled"'), 4, 'all four slots render filled');
  equal(countOccurrences(filledMarkup, 'data-occupant="DataTable"'), 4, 'four DataTable occupants rendered');
  assert(filledMarkup.includes('data-slot="systems"'), 'systems slot in markup');
  assert(filledMarkup.includes('data-slot="deployments"'), 'deployments slot in markup');
  logs.push('AC3: host rendered four populated slots from four DataTable occupants');

  // The markup above comes from the shipped `SlotHost` component, not a test double. Its
  // envelope treatment must travel the theme's state-token channel (EAC-4: >= 2 perceptual
  // channels), so a demo host is not signalled by colour alone.
  assert(filledMarkup.includes('data-slot-host="catalog-1"'), 'markup comes from the real SlotHost component');
  const demoHost = { ...host, envelope: 'demo' as const };
  const demoSlots = analyzeComposition({ ...spec, widgets: [demoHost] }, resolver).slotsByHost.get(demoHost.id);
  assert(demoSlots, 'analysis resolved the demo host');
  const demoMarkup = renderToStaticMarkup(
    createElement(SlotHost, { hostWidgetId: demoHost.id, slots: demoSlots }),
  );
  assert(demoMarkup.includes('data-envelope="demo"'), 'a demo host stamps its envelope on every slot');
  assert(demoMarkup.includes('data-stroke-pattern="dashed"'), 'envelope reaches markup through the theme token channel, not colour alone');
  logs.push('AC3: SlotHost is surface code and renders envelope treatment via theme state tokens');

  // ── AC4: a required slot that is unfilled renders a caption ────────
  const partialBindings = bindings.filter((binding) => binding.slotId !== 'servers');
  const partialAnalysis = analyzeComposition({ ...spec, composition: partialBindings }, resolver);
  const partialSlots = partialAnalysis.slotsByHost.get(host.id);
  assert(partialSlots, 'analysis resolved the partially bound host');
  const partialMarkup = renderToStaticMarkup(
    createElement(SlotHost, { hostWidgetId: host.id, slots: partialSlots }),
  );

  equal(countOccurrences(partialMarkup, 'data-status="degraded-missing"'), 1, 'one degraded slot rendered');
  assert(partialMarkup.includes('data-caption="missing"'), 'degraded slot renders a caption');
  assert(partialMarkup.includes('&quot;servers&quot;') || partialMarkup.includes('"servers"'), 'caption names the missing slot');
  equal(countOccurrences(partialMarkup, 'data-status="filled"'), 3, 'remaining slots still render filled');

  // ── AC4/V9 drift guard: report and placeholder are the SAME resolution ──
  // The V9 message must quote the caption of the exact `ResolvedSlot` object the renderer
  // was given, and that caption must appear in the markup. If the report ever re-derived
  // its own slot list, these three assertions would have to disagree.
  const degraded = partialSlots.find((slot) => slot.slotId === 'servers');
  assert(degraded && degraded.status === 'degraded-missing', 'servers is the degraded slot in the analysis');
  const partialV9 = partialAnalysis.violations.filter((violation) => violation.rule === 'V9');
  equal(partialV9.length, 1, 'the report has exactly one V9 for the one degraded slot');
  equal(partialV9[0]!.slotId, degraded.slotId, 'the V9 names the slot the renderer degraded');
  assert(
    partialV9[0]!.message.startsWith(degraded.caption),
    'the V9 message is built from the rendered slot\'s caption, not a parallel literal',
  );
  assert(
    partialMarkup.includes(escapeText(degraded.caption)),
    'the placeholder renders that same caption string',
  );
  logs.push('AC4: unfilled required slot renders a named caption instead of nothing');
  logs.push('AC4/V9: report and placeholder derive from one resolveSlots result (same caption object)');

  // ── §6: renderer slots are wired into RendererSlotHost, not inert markup ──
  const atlas = instance('atlas-1', 'AtlasTopologyCanvas', 'InspectorPanel');
  const atlasSchema = ATLAS_TOPOLOGY_CANVAS.composition;
  assert(atlasSchema, 'atlas declares a CompositionSchema');
  const nodeOccupant: WidgetInstance = {
    ...instance('node-webgl', 'DataTable', 'EntityCollection'),
    renderer: { adapterId: 'r-3d', kind: 'webgl' },
  };
  const edgeOccupant: WidgetInstance = {
    ...instance('edge-webgl', 'DataTable', 'EntityCollection'),
    renderer: { adapterId: 'r-3d', kind: 'webgl' },
  };
  const atlasBindings = [
    bind('atlas-1', 'nodes', nodeOccupant),
    bind('atlas-1', 'edges', edgeOccupant),
  ];
  const atlasAnalysis = analyzeComposition(
    { ...spec, id: 'surface-atlas', widgets: [atlas], composition: atlasBindings },
    resolver,
  );
  equal(atlasAnalysis.violations.length, 0, 'atlas renderer composition is valid');
  const atlasSlots = atlasAnalysis.slotsByHost.get(atlas.id);
  assert(atlasSlots, 'analysis resolved the atlas host');

  const wiredMarkup = renderToStaticMarkup(
    createElement(SlotHost, {
      hostWidgetId: atlas.id,
      slots: atlasSlots,
      rendererRegistry: new RendererAdapterRegistry(),
    }),
  );
  equal(countOccurrences(wiredMarkup, 'data-renderer-mount="r-3d"'), 2, 'both webgl occupants expose a mount node');
  equal(countOccurrences(wiredMarkup, 'data-renderer-wired="true"'), 2, 'renderer slots are wired to RendererSlotBridge');

  const unwiredMarkup = renderToStaticMarkup(
    createElement(SlotHost, { hostWidgetId: atlas.id, slots: atlasSlots }),
  );
  equal(countOccurrences(unwiredMarkup, 'data-renderer-wired="false"'), 2, 'without a registry the mount node is inert rather than pretending to be wired');
  logs.push('§6: SlotHost routes renderer occupants through RendererSlotBridge');

  // ── AC7: path-specific docs beat capability docs ───────────────────
  const tagPath = 'surface:surface-catalog/widget:catalog-1/slot:systems/widget:tbl-systems';
  const pathEntry: DocumentationEntry = {
    id: 'path-catalog-systems',
    title: 'Systems table (in catalog)',
    summary: 'Path-specific documentation for the systems slot occupant.',
    category: 'capability',
    capabilityContract: 'EntityCollection',
  };
  const pathRegistry: DocumentationRegistry = { [tagPath]: pathEntry };

  equal(resolveDocumentation({ capabilityId: 'EntityCollection', tagPath }, pathRegistry).id, 'path-catalog-systems', 'path entry wins');
  equal(resolveDocumentation({ capabilityId: 'EntityCollection', tagPath: 'surface:none' }, pathRegistry).id, 'EntityCollection', 'capability entry used when no path entry');
  equal(resolveDocumentation({ capabilityId: 'EntityCollection' }).id, 'EntityCollection', 'capability lookup unchanged when no tagPath is supplied');
  equal(resolveDocumentation({ tagPath }).id, 'generic-runtime-help', 'path miss without capability falls back to generic');
  equal(Object.keys(PATH_DOCUMENTATION_REGISTRY).length, 0, 'shipped path registry is empty (docs remain strictly additive)');
  logs.push('AC7: path-specific documentation takes precedence over capability documentation');

  // ── A2: token parity across the package boundary ───────────────────
  const shippedTokens = Object.keys(AUTHORITATIVE_THEMES['theme-dark'].stateTokens).sort();
  equal(
    shippedTokens.join(','),
    [...EPISTEMIC_CLAIMS].sort().join(','),
    'projection-core EpistemicClaim must match ThemeRegistry StateTokenKey',
  );
  logs.push('A2: EpistemicClaim parity with ThemeRegistry state tokens holds');

  // ── Tier 5 entry: ServiceDomainAndRuntimeCatalog is the first composition-carrying relic ──
  // §10: `AbsorbedWidget.composition` is what `absorb()` uses to populate
  // `WidgetDefinition.composition` — so the absorbed copy must carry the same four slots
  // as the pinned schema and must validate through the absorbed catalog, not just a test catalog.
  const relic = widgetAbsorptionService.getWidgetById('relic-svc-runtime-catalog');
  assert(relic, 'ServiceDomainAndRuntimeCatalog relic is absorbed');
  assert(relic.composition, 'absorbed relic carries a CompositionSchema');
  equal(
    relic.composition.slots.map((s) => s.id).join(','),
    'systems,services,servers,deployments',
    'absorbed relic declares the four catalog slots in schema order',
  );
  equal(
    relic.composition.slots.map((s) => s.id).join(','),
    SERVICEDOMAIN_RUNTIME_CATALOG.composition!.slots.map((s) => s.id).join(','),
    'absorbed relic schema matches the pinned host schema',
  );
  equal(relic.capabilities.join(','), 'EntityCollection', 'catalog relic implements EntityCollection');

  const absorbedDef = widgetAbsorptionService.getProjectionCatalog().getWidget('ServiceDomainAndRuntimeCatalog');
  assert(absorbedDef, 'absorbed catalog resolves in the projection WidgetCatalog');
  assert(absorbedDef.composition, 'absorb() populated WidgetDefinition.composition (not just the relic)');
  equal(
    absorbedDef.composition.slots.length,
    4,
    'absorbed WidgetDefinition carries all four slots',
  );

  const absorbedResolver = (widgetType: string) =>
    widgetAbsorptionService.getProjectionCatalog().getWidget(widgetType);
  equal(
    validateComposition(spec, absorbedResolver).length,
    0,
    'catalog spec validates against the absorbed catalog (no pinned-host registration needed)',
  );

  // The absorbed relic itself renders its four host sections. The ids it emits are compared
  // against its OWN schema, so markup and schema detect drift — a hardcoded count would keep
  // passing if the relic rendered four sections for the wrong slots.
  const relicMarkup = renderToStaticMarkup(createElement(relic.render, {}));
  const schemaSlotIds = relic.composition.slots.map((slot) => slot.id);
  equal(
    renderedSlotIds(relicMarkup).join(','),
    schemaSlotIds.join(','),
    'relic markup emits exactly the slots its CompositionSchema declares, in order',
  );
  equal(renderedSlotIds(relicMarkup).length, schemaSlotIds.length, 'no extra or missing slot sections');
  assert(relicMarkup.includes('data-host="ServiceDomainAndRuntimeCatalog"'), 'relic markup is stamped as the catalog host');
  logs.push('Tier 5 entry: relic-svc-runtime-catalog absorbed with composition; four slots render from the absorbed schema');

  // ── B: the relic renders THROUGH SlotHost, so its schema is the single source ──
  // The absorbed schema is the contract; the render must read ordering, required-ness and
  // provenance from it. Before this slice the four tables were hardcoded JSX, so a schema
  // change could not reach the DOM at all and the check above could not have failed.
  const catalogSlots = relic.composition.slots;
  const defaultRelicMarkup = renderToStaticMarkup(createElement(ServiceDomainAndRuntimeCatalogRelic, {}));
  assert(
    defaultRelicMarkup.includes('data-slot-host="svc-runtime-catalog"'),
    'relic markup is produced by the shipped SlotHost component, not a JSX layout',
  );
  equal(
    defaultRelicMarkup.match(/data-slot-schema="([^"]*)"/)?.[1],
    schemaSlotIds.join(','),
    'relic stamps the contract it rendered against',
  );
  equal(countOccurrences(defaultRelicMarkup, 'data-status="filled"'), 4, 'default render fills all four slots');
  assert(defaultRelicMarkup.includes('throttler-core'), 'systems rows still render');
  assert(defaultRelicMarkup.includes('catalog-2026.11'), 'deployments rows still render');

  // (1) Schema reorder: declaration order alone decides render order, and rows stay bound to
  // their slot id (not to a table's position in the old JSX). The reordering happens in the
  // HOST DEFINITION, which is the only place the schema can legitimately live.
  const reorderedCatalog = registerPinnedHosts(new WidgetCatalog());
  reorderedCatalog.register({
    ...SERVICEDOMAIN_RUNTIME_CATALOG,
    composition: { ...relic.composition, slots: [...catalogSlots].reverse() },
  });
  const reorderedMarkup = renderToStaticMarkup(
    createElement(ServiceDomainAndRuntimeCatalogRelic, { catalog: reorderedCatalog }),
  );
  equal(
    renderedSlotIds(reorderedMarkup).join(','),
    'deployments,servers,services,systems',
    'reversing the schema reverses the rendered slot order',
  );
  const reorderedSystems = reorderedMarkup.slice(reorderedMarkup.indexOf('data-slot="systems"'));
  assert(reorderedSystems.includes('throttler-core'), 'systems rows follow the systems slot, not its position');
  logs.push('B/1: schema declaration order is the render order; data stays keyed by slot id');

  // (2) Missing required field: a required slot with no rows must degrade WITH its caption,
  // while the rest of the host still renders.
  const missingMarkup = renderToStaticMarkup(
    createElement(ServiceDomainAndRuntimeCatalogRelic, { servers: [] }),
  );
  equal(countOccurrences(missingMarkup, 'data-status="degraded-missing"'), 1, 'one required slot degrades');
  assert(missingMarkup.includes('data-caption="missing"'), 'the degraded slot renders a caption');
  assert(
    missingMarkup.includes('&quot;servers&quot;') || missingMarkup.includes('"servers"'),
    'the caption names the missing required slot',
  );
  equal(countOccurrences(missingMarkup, 'data-status="filled"'), 3, 'the other three slots still render');
  assert(!missingMarkup.includes('srv-alpha'), 'no stale hardcoded table stands in for the missing slot');
  logs.push('B/2: a required slot with no rows renders the schema caption, not nothing');

  // The absorbed catalog resolves the same definition, so the working copy and the absorbed
  // copy cannot drift apart in what they render.
  const absorbedCatalogMarkup = renderToStaticMarkup(
    createElement(ServiceDomainAndRuntimeCatalogRelic, {
      catalog: widgetAbsorptionService.getProjectionCatalog(),
    }),
  );
  equal(
    absorbedCatalogMarkup,
    defaultRelicMarkup,
    'rendering through the absorbed catalog is byte-identical to the pinned definition',
  );
  logs.push('B/parity: pinned and absorbed catalogs render identically');

  // (3) Degraded slot: an occupant claim reaches the markup through the occupied slot, and
  // travels a second perceptual channel (stroke pattern) rather than colour alone (EAC-4).
  const degradedMarkup = renderToStaticMarkup(
    createElement(ServiceDomainAndRuntimeCatalogRelic, { envelopes: { services: 'degraded' } }),
  );
  const servicesSection = degradedMarkup.slice(
    degradedMarkup.indexOf('data-slot="services"'),
    degradedMarkup.indexOf('data-slot="servers"'),
  );
  assert(servicesSection.includes('data-envelope="degraded"'), 'the degraded claim is stamped on the slot');
  assert(servicesSection.includes('data-envelope-badge="degraded"'), 'the slot shows the state-token badge');
  assert(servicesSection.includes('data-stroke-pattern="dashed"'), 'the claim carries a non-colour channel');
  const systemsUntouched = degradedMarkup.slice(0, degradedMarkup.indexOf('data-slot="services"'));
  assert(!systemsUntouched.includes('data-envelope="degraded"'), 'a degraded slot does not stain its siblings');
  logs.push('B/3: a degraded occupant surfaces its claim (badge + stroke), scoped to its slot');

  // The other ten relics stay leaves: only one absorbed widget carries a schema.
  const carriers = widgetAbsorptionService
    .getHarvestedWidgets()
    .filter((w) => w.composition !== undefined);
  equal(carriers.length, 1, 'exactly one composition-carrying relic');
  equal(carriers[0]!.id, 'relic-svc-runtime-catalog', 'the carrier is ServiceDomainAndRuntimeCatalog');
  logs.push('Tier 5 entry: all ten prior relics remain leaves; catalog is the sole composition carrier');

  return { allPassed: true, logs };
}
