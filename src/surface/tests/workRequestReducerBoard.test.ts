/**
 * WorkRequestReducerBoard conformance (Tier 5 #4, fixture-first).
 *
 * Probeable without pixels: SSR markup for per-status columns, pure reducer
 * probes for grouping/progress, and a structural check that this relic did
 * NOT become a competing host (no pinned entry, no CompositionSchema).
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
  reduceWorkRequests,
  sampleWorkRequests,
  WorkRequestReducerBoard,
  type WorkRequestReducerBoardProps,
  WORK_REQUEST_STATUSES,
} from '../relics/WorkRequestReducerBoard';
import { WorkRequestReducerBoardRelic } from '../relics/HarvestedRelics';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function render(props: WorkRequestReducerBoardProps = {}): string {
  return renderToStaticMarkup(createElement(WorkRequestReducerBoard, props));
}

function columnIds(markup: string, status: string): string[] {
  const section = markup.split(`data-column="${status}"`)[1]?.split('data-column="')[0] ?? '';
  return [...section.matchAll(/data-request-id="([^"]+)"/g)].map((match) => match[1] as string);
}

export function runWorkRequestReducerBoardConformance(): { allPassed: boolean; logs: string[] } {
  const logs: string[] = [];
  const requests = sampleWorkRequests();
  const reduction = reduceWorkRequests(requests);

  // ── AC: plain relic, never a host ──
  {
    ok(
      !PINNED_HOST_DEFINITIONS.some((definition) => definition.id === 'WorkRequestReducerBoard'),
      'board is not a pinned host',
    );
    const catalog = registerPinnedHosts(new WidgetCatalog());
    ok(
      catalog.getWidget('WorkRequestReducerBoard') === undefined,
      'board registers no composition host, so it cannot occupy catalog slots',
    );
    equal(
      SERVICEDOMAIN_RUNTIME_CATALOG.composition?.slots.length,
      4,
      'catalog host keeps its four slots (unchanged by the board)',
    );
    logs.push('host separation: board has no pinned entry and no CompositionSchema; catalog untouched');
  }

  // ── AC: canonical reduction over the fixture ──
  {
    equal(reduction.total, 6, 'all six fixture requests reduce');
    equal(reduction.byStatus.completed, 2, 'two completed');
    equal(reduction.byStatus.in_progress, 1, 'one in progress');
    equal(reduction.byStatus.pending, 1, 'one pending');
    equal(reduction.byStatus.blocked, 1, 'one blocked');
    equal(reduction.byStatus.failed, 1, 'one failed');
    equal(reduction.byStatus.validating, 0, 'validating column exists but stays empty');
    equal(reduction.blockedIds.length, 1, 'blocked id surfaced');
    equal(reduction.blockedIds[0], 'wr-5', 'blocked id is the KPI-contract request');
    equal(reduction.failedIds[0], 'wr-6', 'failed id is the legacy request');
    equal(reduction.columns.length, 7, 'one column per canonical status');
    equal(WORK_REQUEST_STATUSES.length, 7, 'seven canonical statuses');
    logs.push('reduction: fixture groups into all seven canonical statuses with blocked/failed surfaced');
  }

  // ── AC: one column per canonical status, rows in declaration order ──
  {
    const markup = render({ requests });
    ok(markup.includes('data-relic="WorkRequestReducerBoard"'), 'relic hook present');
    equal((markup.match(/data-column="/g) ?? []).length, 7, 'seven status columns render');
    equal(columnIds(markup, 'completed').length, 2, 'both completed requests render');
    equal(columnIds(markup, 'completed')[0], 'wr-1', 'stable order (declaration order)');
    equal(columnIds(markup, 'in_progress')[0], 'wr-3', 'in-progress column carries the board itself');
    equal(columnIds(markup, 'validating').length, 0, 'empty column renders with no rows');
    ok(markup.includes('data-metric="completed">2 completed'), 'header reports completion');
    logs.push('rendering: seven columns, one row per request, deterministic order');
  }

  // ── AC: selection marks the row, never leaks to a slot host ──
  {
    const markup = render({ requests, selection: 'wr-3' });
    ok(markup.includes('data-selection="wr-3"'), 'selection is surfaced');
    ok(markup.includes('data-selected="true"'), 'selected row is marked');
    ok(!markup.includes('data-slot-host='), 'board renders no SlotHost');
    logs.push('selection: marked row, no slot host');
  }

  // ── AC: empty input renders a named caption, not nothing ──
  {
    const markup = render({ requests: [] });
    ok(markup.includes('data-empty="true"'), 'empty input renders an explicit caption');
    equal(reduction.total, 6, 'fixture total unchanged by the empty probe');
    logs.push('degraded: empty input renders a named caption rather than nothing');
  }

  // ── AC: determinism + relic wrapper parity ──
  {
    equal(render({ requests }), render({ requests }), 'identical props render identical markup');
    const viaRelic = renderToStaticMarkup(
      createElement(WorkRequestReducerBoardRelic, { requests }),
    );
    equal(viaRelic, render({ requests }), 'relic wrapper matches the component');
    logs.push('determinism: repeat renders and the relic wrapper are byte-identical');
  }

  return { allPassed: true, logs };
}
