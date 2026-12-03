import React from 'react';

import { DeploymentsTable } from './data-views/DeploymentsTable';
import { ServersTable } from './data-views/ServersTable';
import { ServicesTable } from './data-views/ServicesTable';
import { SystemsTable } from './data-views/SystemsTable';
import {
  INITIAL_FILTER_STATE,
  filterDomains,
  reduceFilter,
  type FilterEvent,
  type FilterState,
} from './data-views/shared/FilterEventRoute';
import {
  aggregateDomains,
  samplePlatformDomains,
  type EntitySelection,
  type PlatformDomains,
} from './data-views/types';

/**
 * Aggregate platform visualiser (Tier 5 #7 analogue, design note `e5a8a86b`).
 *
 * This relic COMPLEMENTS `ServiceDomainAndRuntimeCatalog`: it is not a pinned
 * host, resolves no `CompositionSchema`, and binds no `SlotHost` slots, so it
 * cannot compete for slot resolution. It renders the four domain tables and
 * owns their cross-filter selection locally through `FilterEventRoute` — the
 * host never touches occupant payload (§7.4), and no schema field or
 * `schemaVersion` bump is involved.
 *
 * Selection narrows the three domains the operator did not click; the clicked
 * table keeps its rows so the selection stays visible and reversible.
 */
export interface AggregatePlatformVisualizerProps {
  domains?: PlatformDomains;
  /** Controlled selection; omit to let the relic own it. */
  selection?: EntitySelection | null;
  onSelectionChange?: (selection: EntitySelection | null) => void;
  /** Envelope of the underlying data, carried on the wrapper for two-channel treatment. */
  envelope?: 'live' | 'degraded' | 'refusal' | 'unknown' | 'demo';
  title?: string;
}

export const AggregatePlatformVisualizer: React.FC<AggregatePlatformVisualizerProps> = ({
  domains,
  selection,
  onSelectionChange,
  envelope = 'live',
  title = 'Platform Aggregate',
}) => {
  const source = domains ?? samplePlatformDomains();
  const [local, setLocal] = React.useState<FilterState>(INITIAL_FILTER_STATE);
  const controlled = selection !== undefined;

  const activeSelection = controlled ? selection : local.selection;

  const dispatch = React.useCallback(
    (event: FilterEvent) => {
      if (controlled) {
        onSelectionChange?.(event.type === 'clear' ? null : event.selection);
        return;
      }
      setLocal((prev) => {
        const next = reduceFilter(prev, event);
        onSelectionChange?.(next.selection);
        return next;
      });
    },
    [controlled, onSelectionChange],
  );

  const select = React.useCallback(
    (next: EntitySelection) => {
      // Clicking the selected row again clears the filter (reversible narrowing).
      if (activeSelection && activeSelection.kind === next.kind && activeSelection.id === next.id) {
        dispatch({ type: 'clear' });
        return;
      }
      dispatch({ type: 'filter', selection: next });
    },
    [activeSelection, dispatch],
  );

  const filtered = filterDomains(source, activeSelection);
  const aggregate = aggregateDomains(filtered);

  const selectedIdFor = (kind: EntitySelection['kind']): string | undefined =>
    activeSelection?.kind === kind ? activeSelection.id : undefined;

  return (
    <div
      data-relic="AggregatePlatformVisualizer"
      data-envelope={envelope}
      data-selection={
        activeSelection ? `${activeSelection.kind}:${activeSelection.id}` : 'none'
      }
      className="flex w-full flex-col gap-2"
    >
      <header className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-surface/60 px-2 py-1.5">
        <span className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
          {title}
        </span>
        <div className="flex items-center gap-3 font-mono text-[10px] text-muted-foreground">
          <span data-metric="systems">{aggregate.totalSystems} systems</span>
          <span data-metric="services">{aggregate.totalServices} services</span>
          <span data-metric="servers">{aggregate.totalServers} servers</span>
          <span data-metric="deployments">{aggregate.totalDeployments} deployments</span>
          <span data-metric="healthy">{aggregate.healthyCount} ok</span>
          <span data-metric="degraded">{aggregate.degradedCount} degraded</span>
          <span data-metric="critical">{aggregate.criticalCount} critical</span>
        </div>
        {activeSelection && (
          <button
            type="button"
            data-action="clear-filter"
            onClick={() => dispatch({ type: 'clear' })}
            className="rounded border border-border/60 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground hover:text-foreground"
          >
            clear filter
          </button>
        )}
      </header>

      <div className="grid grid-cols-1 gap-2 xl:grid-cols-2">
        <SystemsTable
          systems={filtered.systems}
          selectedId={selectedIdFor('system')}
          onSelect={select}
        />
        <ServicesTable
          services={filtered.services}
          selectedId={selectedIdFor('service')}
          onSelect={select}
        />
        <ServersTable
          servers={filtered.servers}
          selectedId={selectedIdFor('server')}
          onSelect={select}
        />
        <DeploymentsTable
          deployments={filtered.deployments}
          selectedId={selectedIdFor('deployment')}
          onSelect={select}
        />
      </div>
    </div>
  );
};

export default AggregatePlatformVisualizer;
