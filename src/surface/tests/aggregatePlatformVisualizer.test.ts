/**
 * Aggregate platform visualiser conformance (Tier 5 #7 analogue, design note `e5a8a86b`).
 *
 * Probeable without pixels: SSR markup for per-domain rows, reducer/filter probes for
 * cross-filter narrowing, and a structural check that this relic did NOT become a
 * competing host (no pinned entry, no CompositionSchema, catalog untouched). AC1 in the
 * note asks for `analyzeComposition` over "C's schema" — C has no schema by design (§1),
 * so that criterion is asserted as its complement: the catalog host's analysis is
 * unchanged and C adds no slot resolution.
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  PINNED_HOST_DEFINITIONS,
  SERVICEDOMAIN_RUNTIME_CATALOG,
  registerPinnedHosts,
  WidgetCatalog,
} from '../../../typescript/projection-core/src/index';
import {
  AggregatePlatformVisualizer,
  type AggregatePlatformVisualizerProps,
} from '../relics/AggregatePlatformVisualizer';
import { AggregatePlatformVisualizerRelic } from '../relics/HarvestedRelics';
import {
  INITIAL_FILTER_STATE,
  filterDomains,
  reduceFilter,
} from '../relics/data-views/shared/FilterEventRoute';
import { aggregateDomains, samplePlatformDomains } from '../relics/data-views/types';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function render(props: AggregatePlatformVisualizerProps = {}): string {
  return renderToStaticMarkup(createElement(AggregatePlatformVisualizer, props));
}

/** Rows rendered for one domain, read back from the SSR markup. */
function rowIds(markup: string, domain: string): string[] {
  const section = markup.split(`data-domain="${domain}"`)[1]?.split('data-domain="')[0] ?? '';
  return [...section.matchAll(/data-row-id="([^"]+)"/g)].map((match) => match[1] as string);
}

export function runAggregatePlatformVisualizerConformance(): { allPassed: boolean; logs: string[] } {
  const logs: string[] = [];
  const domains = samplePlatformDomains();

  // ── AC: C does not compete for slot resolution ──
  {
    ok(
      !PINNED_HOST_DEFINITIONS.some((definition) => definition.id === 'AggregatePlatformVisualizer'),
      'C is not a pinned host',
    );
    const catalog = registerPinnedHosts(new WidgetCatalog());
    ok(
      catalog.getWidget('AggregatePlatformVisualizer') === undefined,
      'C registers no composition host, so it cannot occupy catalog slots',
    );
    equal(
      SERVICEDOMAIN_RUNTIME_CATALOG.composition?.slots.length,
      4,
      'catalog host keeps its four slots (unchanged by C)',
    );
    logs.push('host separation: C has no pinned entry and no CompositionSchema; catalog host untouched');
  }

  // ── AC: per-domain occupant mapping (one row per entity, four tables) ──
  {
    const markup = render({ domains });
    equal(rowIds(markup, 'system').length, domains.systems.length, 'all systems render');
    equal(rowIds(markup, 'service').length, domains.services.length, 'all services render');
    equal(rowIds(markup, 'server').length, domains.servers.length, 'all servers render');
    equal(rowIds(markup, 'deployment').length, domains.deployments.length, 'all deployments render');
    equal(rowIds(markup, 'system')[0], 'sys-1', 'stable row order (declaration order)');
    ok(markup.includes('data-relic="AggregatePlatformVisualizer"'), 'relic hook present');
    ok(markup.includes('data-selection="none"'), 'no selection by default');
    ok(
      !markup.includes('@') || !/\b[\w.]+@[\w.]+\.[a-z]{2,}\b/i.test(markup),
      'no email-shaped literal leaked from extraction',
    );
    logs.push('rendering: four tables, one row per entity, deterministic order, no identity leakage');
  }

  // ── AC: aggregate counts derive from the (unfiltered) domains ──
  {
    const aggregate = aggregateDomains(domains);
    equal(aggregate.totalSystems, 2, 'system count');
    equal(aggregate.totalServices, 3, 'service count');
    equal(aggregate.totalServers, 2, 'server count');
    equal(aggregate.totalDeployments, 2, 'deployment count');
    equal(
      aggregate.healthyCount + aggregate.degradedCount + aggregate.criticalCount,
      9,
      'every entity has one status bucket',
    );
    const markup = render({ domains });
    ok(markup.includes('data-metric="services">3 services'), 'header reports service count');
    logs.push('aggregate: counts and status buckets derive from the four domains');
  }

  // ── AC: cross-filter narrows the three other domains, never the clicked one ──
  {
    const selected = reduceFilter(INITIAL_FILTER_STATE, {
      type: 'filter',
      selection: { kind: 'system', id: 'sys-1' },
    });
    equal(selected.selection?.id, 'sys-1', 'selection recorded');

    const narrowed = filterDomains(domains, selected.selection);
    equal(narrowed.systems.length, 2, 'selected system keeps its own domain rows');
    equal(narrowed.services.length, 2, 'system selection narrows services');
    ok(
      narrowed.services.every((service) => service.systemId === 'sys-1'),
      'narrowed services belong to the selected system',
    );
    equal(narrowed.deployments.length, 2, 'system selection narrows deployments');
    equal(narrowed.servers.length, 2, 'system selection narrows to serving servers');

    const serverSelected = filterDomains(domains, { kind: 'server', id: 'srv-2' });
    equal(serverSelected.servers.length, 2, 'server selection keeps the server table');
    equal(serverSelected.services.length, 1, 'server selection narrows services');
    equal(serverSelected.deployments.length, 1, 'server selection narrows deployments');

    const serviceSelected = filterDomains(domains, { kind: 'service', id: 'svc-1' });
    equal(serviceSelected.services.length, 3, 'service selection keeps the service table');
    equal(serviceSelected.deployments.length, 1, 'service selection narrows deployments');

    // A service with no deployment keeps its own table and yields an empty, captioned domain.
    const undeployed = filterDomains(domains, { kind: 'service', id: 'svc-3' });
    equal(undeployed.services.length, 3, 'undeployed service keeps the service table');
    equal(undeployed.deployments.length, 0, 'undeployed service narrows deployments to none');

    const deploymentSelected = filterDomains(domains, { kind: 'deployment', id: 'dep-1' });
    equal(deploymentSelected.deployments.length, 2, 'deployment selection keeps its table');
    equal(deploymentSelected.services.length, 1, 'deployment selection narrows services');
    equal(deploymentSelected.systems.length, 1, 'deployment selection narrows systems');

    const cleared = reduceFilter(selected, { type: 'clear' });
    equal(cleared.selection, null, 'clear resets the filter');
    equal(filterDomains(domains, null).services.length, 3, 'no selection means no narrowing');
    logs.push('cross-filter: each selection narrows the other three domains and keeps its own rows');
  }

  // ── AC: controlled selection renders narrowed + marked, and does not leak to the catalog ──
  {
    const markup = render({ domains, selection: { kind: 'system', id: 'sys-1' } });
    ok(markup.includes('data-selection="system:sys-1"'), 'selection is surfaced');
    equal(rowIds(markup, 'system').length, 2, 'systems table keeps both rows');
    equal(rowIds(markup, 'service').length, 2, 'services table is narrowed');
    ok(markup.includes('data-selected="true"'), 'selected row is marked');
    ok(markup.includes('data-action="clear-filter"'), 'a clear action is offered');
    ok(
      !markup.includes('data-slot-host='),
      'C renders no SlotHost: nothing reaches the catalog host',
    );
    logs.push('controlled selection: narrowed tables, marked row, clear action, no slot host');
  }

  // ── AC: empty domain renders a named caption, not nothing ──
  {
    const markup = render({
      domains: { systems: [], services: [], servers: [], deployments: [] },
    });
    ok(markup.includes('data-empty="true"'), 'empty domains render an explicit caption');
    ok(
      (markup.match(/data-empty="true"/g) ?? []).length === 4,
      'all four tables caption their emptiness',
    );
    logs.push('degraded: an empty domain renders a named caption rather than nothing');
  }

  // ── AC: determinism + relic wrapper parity ──
  {
    equal(render({ domains }), render({ domains }), 'identical props render identical markup');
    const viaRelic = renderToStaticMarkup(
      createElement(AggregatePlatformVisualizerRelic, { domains }),
    );
    equal(viaRelic, render({ domains }), 'relic wrapper matches the component');
    logs.push('determinism: repeat renders and the relic wrapper are byte-identical');
  }

  return { allPassed: true, logs };
}
