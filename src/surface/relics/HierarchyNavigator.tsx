import React from 'react';

import { globalThemeRegistry, type ThemeId, type StateTokenTreatment } from '../core/themeRegistry';
import type { HealthStatus } from './data-views/types';

/**
 * Systems tree navigator (item 4 option A, ratifying note `04ed1d88`).
 *
 * Ported from the Angular `hierarchy-nav.component` (System → Subsystem →
 * Feature). The port is deliberately read-only: expansion, selection, status
 * badges and counts survive; inline rename, add/delete, colour editing, the
 * move/reparent modal, import/export and the spawn-plan modal do not. The
 * Requirement `parentId` model (`requirement-hierarchy.state.ts`) is deferred
 * to its own slice — this relic never fetches children and never counts
 * dependencies.
 *
 * Data is props-only: no Angular `DataService`, no network I/O, no mount-time
 * effects. Selection and expansion are controlled, so SSR output is a pure
 * function of the props.
 */

export type HierarchyNodeKind = 'system' | 'subsystem' | 'feature';

export interface HierarchyFeature {
  id: string;
  name: string;
  description?: string;
  subsystemId?: string;
  status?: HealthStatus;
}

export interface HierarchySubsystem {
  id: string;
  name: string;
  description?: string;
  systemId?: string;
  color?: string;
  status?: HealthStatus;
  features: readonly HierarchyFeature[];
}

export interface HierarchySystem {
  id: string;
  name: string;
  description?: string;
  status?: HealthStatus;
  subsystems: readonly HierarchySubsystem[];
}

export interface HierarchyNavigatorProps {
  /** The systems to display, in caller-supplied order. */
  systems?: readonly HierarchySystem[];
  /** Controlled selection id; applies to any node kind. */
  selection?: string | null;
  /** Controlled expansion set. Omit for all-collapsed. */
  expandedIds?: ReadonlySet<string>;
  onSelectionChange?: (id: string | null) => void;
  onToggleExpanded?: (id: string) => void;
  /** Theme used to resolve status badge treatment; defaults to theme-dark. */
  themeId?: ThemeId;
  /** Read-only navigator (default). Structural mutations are not implemented. */
  readOnly?: boolean;
  title?: string;
  className?: string;
}

export interface HierarchyVisibleNode {
  id: string;
  kind: HierarchyNodeKind;
  depth: 1 | 2 | 3;
  parentId: string | null;
  expanded: boolean;
  hasChildren: boolean;
  childCount: number;
}

export interface NormalisedHierarchy {
  systems: HierarchySystem[];
  duplicateIds: string[];
  orphanIds: string[];
}

const STATUS_TOKEN: Record<HealthStatus, 'live' | 'degraded' | 'refusal' | 'unknown'> = {
  healthy: 'live',
  degraded: 'degraded',
  critical: 'refusal',
  unknown: 'unknown',
};

/**
 * Dedupes ids across all three levels (first occurrence wins) and records
 * parent-reference mismatches. A nested array cannot contain a true cycle;
 * duplicate ids are the observable form of that corruption.
 */
export function normaliseHierarchy(
  systems: readonly HierarchySystem[] = [],
): NormalisedHierarchy {
  const seen = new Set<string>();
  const duplicateIds: string[] = [];
  const orphanIds: string[] = [];
  const out: HierarchySystem[] = [];

  for (const system of systems) {
    if (!system || typeof system.id !== 'string' || system.id.length === 0) continue;
    if (seen.has(system.id)) {
      duplicateIds.push(system.id);
      continue;
    }
    seen.add(system.id);

    const subsystems: HierarchySubsystem[] = [];
    for (const subsystem of system.subsystems ?? []) {
      if (!subsystem || typeof subsystem.id !== 'string' || subsystem.id.length === 0) continue;
      if (seen.has(subsystem.id)) {
        duplicateIds.push(subsystem.id);
        continue;
      }
      seen.add(subsystem.id);
      if (subsystem.systemId && subsystem.systemId !== system.id) orphanIds.push(subsystem.id);

      const features: HierarchyFeature[] = [];
      for (const feature of subsystem.features ?? []) {
        if (!feature || typeof feature.id !== 'string' || feature.id.length === 0) continue;
        if (seen.has(feature.id)) {
          duplicateIds.push(feature.id);
          continue;
        }
        seen.add(feature.id);
        if (feature.subsystemId && feature.subsystemId !== subsystem.id) orphanIds.push(feature.id);
        features.push(feature);
      }

      subsystems.push({ ...subsystem, features });
    }

    out.push({ ...system, subsystems });
  }

  return { systems: out, duplicateIds, orphanIds };
}

/** Visible node order for the current expansion set (depth-first). */
export function flattenHierarchy(
  systems: readonly HierarchySystem[],
  expandedIds: ReadonlySet<string> = new Set(),
): HierarchyVisibleNode[] {
  const visible: HierarchyVisibleNode[] = [];
  for (const system of systems) {
    const systemChildren = system.subsystems?.length ?? 0;
    const systemExpanded = systemChildren > 0 && expandedIds.has(system.id);
    visible.push({
      id: system.id,
      kind: 'system',
      depth: 1,
      parentId: null,
      expanded: systemExpanded,
      hasChildren: systemChildren > 0,
      childCount: systemChildren,
    });
    if (!systemExpanded) continue;

    for (const subsystem of system.subsystems) {
      const featureChildren = subsystem.features?.length ?? 0;
      const subsystemExpanded = featureChildren > 0 && expandedIds.has(subsystem.id);
      visible.push({
        id: subsystem.id,
        kind: 'subsystem',
        depth: 2,
        parentId: system.id,
        expanded: subsystemExpanded,
        hasChildren: featureChildren > 0,
        childCount: featureChildren,
      });
      if (!subsystemExpanded) continue;

      for (const feature of subsystem.features) {
        visible.push({
          id: feature.id,
          kind: 'feature',
          depth: 3,
          parentId: subsystem.id,
          expanded: false,
          hasChildren: false,
          childCount: 0,
        });
      }
    }
  }
  return visible;
}

/** Roving-focus order for ArrowUp / ArrowDown / Home / End. */
export function nextHierarchyFocus(
  visible: readonly HierarchyVisibleNode[],
  currentId: string | null,
  key: string,
): string | null {
  if (visible.length === 0) return null;
  if (key === 'Home') return visible[0]!.id;
  if (key === 'End') return visible[visible.length - 1]!.id;
  const index = currentId ? visible.findIndex((node) => node.id === currentId) : -1;
  if (index < 0) return visible[0]!.id;
  if (key === 'ArrowDown') return visible[Math.min(visible.length - 1, index + 1)]!.id;
  if (key === 'ArrowUp') return visible[Math.max(0, index - 1)]!.id;
  return currentId;
}

/** Ctrl/meta-click on the current selection clears it; any other click selects. */
export function resolveHierarchySelection(
  current: string | null | undefined,
  clickedId: string,
  modifiers: { ctrlKey?: boolean; metaKey?: boolean } = {},
): string | null {
  if ((modifiers.ctrlKey || modifiers.metaKey) && current === clickedId) return null;
  return clickedId;
}

export function toggleHierarchyExpansion(
  expandedIds: ReadonlySet<string>,
  id: string,
): Set<string> {
  const next = new Set(expandedIds);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/** Theme treatment for a health status (multi-channel badge, EAC-4). */
export function resolveHierarchyTreatment(
  status: HealthStatus,
  themeId?: ThemeId,
): StateTokenTreatment {
  return globalThemeRegistry.getTheme(themeId).stateTokens[STATUS_TOKEN[status]];
}

function collectIds(systems: readonly HierarchySystem[]): Set<string> {
  const ids = new Set<string>();
  for (const system of systems) {
    ids.add(system.id);
    for (const subsystem of system.subsystems) {
      ids.add(subsystem.id);
      for (const feature of subsystem.features) ids.add(feature.id);
    }
  }
  return ids;
}

export const HierarchyNavigator: React.FC<HierarchyNavigatorProps> = ({
  systems = [],
  selection = null,
  expandedIds,
  onSelectionChange,
  onToggleExpanded,
  themeId,
  readOnly = true,
  title = 'Systems',
  className = '',
}) => {
  const normalised = normaliseHierarchy(systems);
  const tree = normalised.systems;
  const expanded = expandedIds ?? new Set<string>();
  const visible = flattenHierarchy(tree, expanded);
  const allIds = collectIds(tree);
  const duplicateIds = new Set(normalised.duplicateIds);
  const orphanIds = new Set(normalised.orphanIds);
  const selectionMissing = selection !== null && !allIds.has(selection);
  const activeSelection = selectionMissing ? null : selection;
  const [focusedId, setFocusedId] = React.useState<string | null>(selection ?? null);
  const refs = React.useRef(new Map<string, HTMLDivElement>());

  const activeFocus =
    focusedId && visible.some((node) => node.id === focusedId)
      ? focusedId
      : activeSelection && visible.some((node) => node.id === activeSelection)
        ? activeSelection
        : (visible[0]?.id ?? null);

  const select = (id: string, event: React.MouseEvent | React.KeyboardEvent) => {
    const next = resolveHierarchySelection(activeSelection, id, event);
    onSelectionChange?.(next);
  };

  const focusNode = (id: string) => {
    setFocusedId(id);
    refs.current.get(id)?.focus();
  };

  const handleKeyDown = (
    event: React.KeyboardEvent<HTMLDivElement>,
    node: HierarchyVisibleNode,
  ) => {
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
      case 'Home':
      case 'End': {
        event.preventDefault();
        const next = nextHierarchyFocus(visible, node.id, event.key);
        if (next) focusNode(next);
        break;
      }
      case 'ArrowRight': {
        event.preventDefault();
        if (node.hasChildren && !node.expanded) {
          onToggleExpanded?.(node.id);
        } else {
          const child = visible.find((candidate) => candidate.parentId === node.id);
          if (child) focusNode(child.id);
        }
        break;
      }
      case 'ArrowLeft': {
        event.preventDefault();
        if (node.hasChildren && node.expanded) {
          onToggleExpanded?.(node.id);
        } else if (node.parentId) {
          focusNode(node.parentId);
        }
        break;
      }
      case 'Enter':
      case ' ': {
        event.preventDefault();
        select(node.id, event);
        break;
      }
      default:
        break;
    }
  };

  const badge = (status: HealthStatus | undefined) => {
    if (!status) return null;
    const treatment = resolveHierarchyTreatment(status, themeId);
    return (
      <span
        data-status={status}
        data-stroke-pattern={treatment.strokePattern}
        title={`${status} · ${treatment.strokePattern}`}
        className={`ml-auto shrink-0 rounded px-1 py-0.5 font-mono text-[9px] leading-none ${treatment.badgeClass}`}
      >
        <span aria-hidden="true">{treatment.glyph}</span> {status}
      </span>
    );
  };

  const nodeRow = (
    id: string,
    name: string,
    kind: HierarchyNodeKind,
    depth: 1 | 2 | 3,
    status: HealthStatus | undefined,
    hasChildren: boolean,
    isExpanded: boolean,
    childCount: number,
    parentId: string | null,
  ) => {
    const selected = activeSelection === id;
    const warning = duplicateIds.has(id)
      ? 'duplicate-id'
      : orphanIds.has(id)
        ? 'orphan-parent'
        : undefined;
    const node: HierarchyVisibleNode = {
      id,
      kind,
      depth,
      parentId,
      expanded: isExpanded,
      hasChildren,
      childCount,
    };
    const effectiveStatus = warning === 'orphan-parent' ? 'unknown' : status;

    return (
      <div
        key={id}
        ref={(element) => {
          if (element) refs.current.set(id, element);
          else refs.current.delete(id);
        }}
        role="treeitem"
        aria-level={depth}
        aria-selected={selected}
        aria-expanded={hasChildren ? isExpanded : undefined}
        tabIndex={activeFocus === id ? 0 : -1}
        data-node-kind={kind}
        data-node-id={id}
        data-depth={depth}
        data-expanded={isExpanded ? 'true' : 'false'}
        data-selected={selected ? 'true' : 'false'}
        data-child-count={kind === 'feature' ? '-' : String(childCount)}
        data-status={effectiveStatus}
        data-warning={warning}
        onClick={(event) => select(id, event)}
        onKeyDown={(event) => handleKeyDown(event, node)}
        className={`flex cursor-pointer items-center gap-1.5 rounded px-1 py-1 text-xs outline-none focus-visible:ring-1 focus-visible:ring-accent ${
          selected ? 'bg-accent/20 font-semibold text-foreground' : 'text-muted-foreground hover:bg-surface/70'
        }`}
      >
        {hasChildren ? (
          <button
            type="button"
            data-expand-toggle="true"
            aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${name}`}
            onClick={(event) => {
              event.stopPropagation();
              onToggleExpanded?.(id);
            }}
            className="shrink-0 rounded p-0.5 font-mono text-[10px] leading-none text-muted-foreground hover:text-foreground"
          >
            {isExpanded ? '▾' : '▸'}
          </button>
        ) : (
          <span className="w-3 shrink-0" aria-hidden="true" />
        )}
        <span className="truncate">{name}</span>
        {kind !== 'feature' && (
          <span className="shrink-0 font-mono text-[9px] text-muted-foreground">{childCount}</span>
        )}
        {badge(effectiveStatus)}
      </div>
    );
  };

  const renderSubsystem = (subsystem: HierarchySubsystem, systemId: string): React.ReactNode => {
    const isExpanded = expanded.has(subsystem.id) && subsystem.features.length > 0;
    return (
      <div key={subsystem.id} role="group">
        <div style={{ paddingLeft: 14 }}>
          {nodeRow(
            subsystem.id,
            subsystem.name,
            'subsystem',
            2,
            subsystem.status,
            subsystem.features.length > 0,
            isExpanded,
            subsystem.features.length,
            systemId,
          )}
        </div>
        {isExpanded && (
          <div role="group">
            {subsystem.features.map((feature) => (
              <div key={feature.id} style={{ paddingLeft: 28 }}>
                {nodeRow(
                  feature.id,
                  feature.name,
                  'feature',
                  3,
                  feature.status,
                  false,
                  false,
                  0,
                  subsystem.id,
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      role="tree"
      aria-label={title}
      aria-readonly={readOnly}
      data-relic="hierarchy-navigator"
      data-readonly={readOnly ? 'true' : 'false'}
      data-empty={tree.length === 0 ? 'true' : undefined}
      data-warning={selectionMissing ? 'selected-missing' : undefined}
      data-theme={themeId ?? 'theme-dark'}
      className={`flex w-full flex-col gap-0.5 rounded-lg border border-border/60 bg-surface/40 p-2 ${className}`}
    >
      <header className="flex items-center justify-between px-1 pb-1 font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
        <span>{title}</span>
        <span data-metric="systems">{tree.length} systems</span>
      </header>
      {tree.length === 0 ? (
        <p className="px-1 py-2 text-xs text-muted-foreground" data-empty-caption="true">
          No systems
        </p>
      ) : (
        tree.map((system) => {
          const isExpanded = expanded.has(system.id) && system.subsystems.length > 0;
          return (
            <div key={system.id} role="group">
              {nodeRow(
                system.id,
                system.name,
                'system',
                1,
                system.status,
                system.subsystems.length > 0,
                isExpanded,
                system.subsystems.length,
                null,
              )}
              {isExpanded && (
                <div role="group">
                  {system.subsystems.map((subsystem) => renderSubsystem(subsystem, system.id))}
                </div>
              )}
            </div>
          );
        })
      )}
    </div>
  );
};

export default HierarchyNavigator;
