/**
 * GestaltPressureTables conformance (Tier 5 #2, read-only port).
 *
 * Probes the port at three levels: the pure summary over the fixture, the SSR
 * markup of the three pressure tables, and the structural guarantee that the
 * port stayed read-only and did not become a competing host.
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
  GestaltPressureTables,
  sampleGestaltPressure,
  summarisePressure,
  type GestaltPressureTablesProps,
} from '../relics/GestaltPressureTables';
import { GestaltPressureTablesRelic } from '../relics/HarvestedRelics';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function render(props: GestaltPressureTablesProps = {}): string {
  return renderToStaticMarkup(createElement(GestaltPressureTables, props));
}

function rowsIn(markup: string, source: string): number {
  const section = markup.split(`data-pressure-source="${source}"`)[1]?.split('data-pressure-source="')[0] ?? '';
  return (section.match(/data-row-id|data-service-id|data-package-id|data-job-id|data-project-id/g) ?? [])
    .length;
}

export function runGestaltPressureTablesConformance(): { allPassed: boolean; logs: string[] } {
  const logs: string[] = [];
  const pressure = sampleGestaltPressure();
  const summary = summarisePressure(pressure);

  // ── AC: three pressure sources, no reference-data family absorbed ──
  {
    const markup = render({ pressure });
    ok(markup.includes('data-relic="GestaltPressureTables"'), 'relic hook present');
    equal((markup.match(/data-pressure-source="/g) ?? []).length, 3, 'exactly three pressure sources');
    ok(markup.includes('data-pressure-source="ballerina"'), 'Ballerina table present');
    ok(markup.includes('data-pressure-source="jenkins"'), 'Jenkins table present');
    ok(markup.includes('data-pressure-source="sonarqube"'), 'SonarQube table present');
    logs.push('scope: three pressure tables (Ballerina, Jenkins, SonarQube); no reference-data family');
  }

  // ── AC: plain relic, never a host ──
  {
    ok(
      !PINNED_HOST_DEFINITIONS.some((definition) => definition.id === 'GestaltPressureTables'),
      'pressure tables are not a pinned host',
    );
    const catalog = registerPinnedHosts(new WidgetCatalog());
    ok(
      catalog.getWidget('GestaltPressureTables') === undefined,
      'pressure tables register no composition host',
    );
    equal(
      SERVICEDOMAIN_RUNTIME_CATALOG.composition?.slots.length,
      4,
      'catalog host keeps its four slots (unchanged)',
    );
    ok(!render({ pressure }).includes('data-slot-host='), 'no SlotHost rendered');
    logs.push('host separation: no pinned entry, no CompositionSchema, catalog host untouched');
  }

  // ── AC: summary derives from all three sources ──
  {
    equal(summary.packageCount, 2, 'packages counted');
    equal(summary.serviceCount, 2, 'services counted');
    equal(summary.deployedHealthy, 1, 'one healthy deployment');
    equal(summary.deployedUnhealthy, 1, 'one unhealthy deployment');
    equal(summary.jobCount, 2, 'jobs counted');
    equal(summary.jobsFailing, 1, 'unstable job counts as pressure');
    equal(summary.gateFailed, 1, 'one failed gate');
    equal(summary.gatePassed, 1, 'one passed gate');
    equal(summary.worstRating, 'D', 'worst rating across all three axes');
    equal(summary.averageCoverage, 73.1, 'average coverage across projects');
    const markup = render({ pressure });
    ok(markup.includes('data-metric="coverage">avg 73.1% coverage'), 'header reports coverage');
    ok(markup.includes('data-metric="worst-rating">worst D'), 'header reports worst rating');
    logs.push('summary: counts, worst rating and average coverage derive from the fixture');
  }

  // ── AC: rows render per source in declaration order ──
  {
    const markup = render({ pressure });
    const ballerinaRows =
      (markup.match(/data-service-id="bsvc-/g) ?? []).length +
      (markup.match(/data-package-id="bpkg-/g) ?? []).length;
    equal(ballerinaRows, 4, 'two services plus two packages render');
    equal((markup.match(/data-job-id="job-/g) ?? []).length, 2, 'both jobs render');
    equal((markup.match(/data-project-id="sq-/g) ?? []).length, 2, 'both projects render');
    ok(markup.indexOf('bsvc-1') < markup.indexOf('bsvc-2'), 'services keep declaration order');
    ok(markup.indexOf('job-1') < markup.indexOf('job-2'), 'jobs keep declaration order');
    ok(markup.includes('data-health="degraded"'), 'service health is surfaced');
    ok(markup.includes('data-job-status="unstable"'), 'job status is surfaced');
    ok(markup.includes('data-gate="failed"'), 'gate outcome is surfaced');
    logs.push('rendering: rows per source, deterministic order, health/status/gate surfaced');
  }

  // ── AC: expansion is controlled, so SSR stays a pure function of props ──
  {
    const collapsed = render({ pressure });
    ok(!collapsed.includes('data-dependency-graph='), 'collapsed by default');
    ok(!collapsed.includes('data-build-history='), 'no build history until expanded');

    const packagesExpanded = render({ pressure, expandedId: 'bpkg-2' });
    ok(packagesExpanded.includes('data-expanded="true"'), 'expanded package marked');
    ok(packagesExpanded.includes('data-dependency-graph="bpkg-2"'), 'dependency graph rendered');
    ok(packagesExpanded.includes('ballerina/log'), 'dependency entry rendered');
    equal(
      (packagesExpanded.match(/data-expanded="true"/g) ?? []).length,
      1,
      'one row expands at a time',
    );

    const jobExpanded = render({ pressure, expandedId: 'job-1' });
    ok(jobExpanded.includes('data-build-history="job-1"'), 'build history rendered');
    equal((jobExpanded.match(/data-build-id=/g) ?? []).length, 2, 'both builds rendered');
    ok(jobExpanded.includes('#41'), 'build number rendered');

    equal(render({ pressure }), render({ pressure }), 'identical props render identical markup');
    logs.push('expansion: controlled, one row at a time, SSR deterministic');
  }

  // ── AC: selection is shared across the three sources ──
  {
    const markup = render({ pressure, selection: { source: 'jenkins', id: 'job-2' } });
    ok(markup.includes('data-selection="jenkins:job-2"'), 'selection is surfaced');
    equal((markup.match(/data-selected="true"/g) ?? []).length, 1, 'only the selected row is marked');
    const sonar = render({ pressure, selection: { source: 'sonarqube', id: 'sq-2' } });
    equal((sonar.match(/data-selected="true"/g) ?? []).length, 1, 'sonar selection marks one row');
    logs.push('selection: one shared selection across sources, exactly one row marked');
  }

  // ── AC: an empty source captions itself instead of rendering nothing ──
  {
    const markup = render({
      pressure: { packages: [], services: [], jobs: [], projects: [] },
    });
    equal((markup.match(/data-empty="true"/g) ?? []).length, 4, 'each empty source is captioned');
    const emptySummary = summarisePressure({ packages: [], services: [], jobs: [], projects: [] });
    equal(emptySummary.worstRating, null, 'no worst rating without projects');
    equal(emptySummary.averageCoverage, 0, 'no coverage without projects');
    logs.push('degraded: each empty source renders a named caption, no invented rating');
  }

  // ── AC: relic wrapper parity ──
  {
    const viaRelic = renderToStaticMarkup(createElement(GestaltPressureTablesRelic, { pressure }));
    equal(viaRelic, render({ pressure }), 'relic wrapper matches the component');
    logs.push('parity: the relic wrapper renders byte-identically');
  }

  return { allPassed: true, logs };
}
