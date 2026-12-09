import React from 'react';

import { globalThemeRegistry, type ThemeId, type StateTokenTreatment } from '../core/themeRegistry';
import type { HealthStatus } from './data-views/types';

/**
 * Systems tree navigator (item 4 option A, ratifying note `04ed1d88`).
 *
 * Ported from the Angular `hierarchy-nav.component` (System → Subsystem →
 * Feature). The port is read-only by default: expansion, selection, status
 * badges and counts survive; inline rename, add/delete, colour editing, the
 * move/reparent modal, import/export and the spawn-plan modal do not.
 *
 * P5-N adds one opt-in structural affordance: with `readOnly={false}` and an
 * `onFeatureMove` callback, a feature row offers a "move to another subsystem"
 * select. The relic never mutates its props; it reports the move and the host
 * applies `applyFeatureMove` (pure, immutable) to produce the next systems.
 * Default rendering is unchanged, so existing designs and mounts see no select.
 *
 * P5-O adds the other two structural edits on the same pattern: with
 * `readOnly={false}` and the matching callback, a feature row offers a remove
 * control and a subsystem row offers a rename field. `removeFeature` and
 * `renameSubsystem` are pure and kept next to `applyFeatureMove`, so the relic
 * remains a pure function of its props.
 *
 * Parentage comes from the design's own parent references: a subsystem's
 * `systemId` and a feature's `subsystemId` decide which node they hang under,
 * even when they are declared inside a different container. Nodes that declare
 * no parent (or whose declared parent is their container) keep the historical
 * positional/array placement, so existing designs render exactly as before. A
 * reference to an id that does not exist stays a surfaced `orphan-parent`
 * warning and falls back to the declaration container.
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
  /** Read-only navigator (default). Set false with a callback to allow edits. */
  readOnly?: boolean;
  /**
   * Called when the user picks a new subsystem for a feature. The relic does
   * not mutate its props; the host applies `applyFeatureMove` and re-renders.
   * No callback (or `readOnly`) means no move control is rendered.
   */
  onFeatureMove?: (move: HierarchyFeatureMove) => void;
  /** Called when the user removes a feature; the host applies `removeFeature`. */
  onFeatureRemove?: (removal: HierarchyFeatureRemoval) => void;
  /** Called when the user renames a subsystem; the host applies `renameSubsystem`. */
  onSubsystemRename?: (rename: HierarchySubsystemRename) => void;
  title?: string;
  className?: string;
}

/** One request to move a feature to another subsystem (any system). */
export interface HierarchyFeatureMove {
  featureId: string;
  /** The subsystem the feature is in now; a mismatch is refused as a stale move. */
  fromSubsystemId: string;
  toSubsystemId: string;
  /** Insert position in the target; omitted appends. Clamped to the list. */
  toIndex?: number;
}

export type HierarchyMoveErrorCode =
  | 'UNKNOWN_FEATURE'
  | 'STALE_MOVE'
  | 'UNKNOWN_SUBSYSTEM'
  | 'SAME_SUBSYSTEM'
  | 'EMPTY_NAME';

/**
 * The coded refusal for every structural edit in this relic (move, remove,
 * rename). The name predates remove/rename; the class stays so hosts and
 * suites catch one type, and the `code` says exactly what was refused.
 */
export class HierarchyMoveError extends Error {
  readonly code: HierarchyMoveErrorCode;

  constructor(code: HierarchyMoveErrorCode, message: string) {
    super(message);
    this.name = 'HierarchyMoveError';
    this.code = code;
  }
}

/** One request to remove a feature from its subsystem. */
export interface HierarchyFeatureRemoval {
  featureId: string;
  /** The subsystem the feature is in now; a mismatch is refused as a stale edit. */
  fromSubsystemId?: string;
}

/** One request to rename a subsystem (its displayed label; the id never changes). */
export interface HierarchySubsystemRename {
  subsystemId: string;
  name: string;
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
  /** Parent references that point at an id that does not exist. */
  orphanIds: string[];
}

const STATUS_TOKEN: Record<HealthStatus, 'live' | 'degraded' | 'refusal' | 'unknown'> = {
  healthy: 'live',
  degraded: 'degraded',
  critical: 'refusal',
  unknown: 'unknown',
};

/**
 * Dedupes ids across all three levels (first occurrence wins) and rebuilds the
 * tree from declared parent references. A nested array cannot contain a true
 * cycle; duplicate ids are the observable form of that corruption.
 *
 * Resolution rules, applied to every subsystem/feature in declaration order:
 * - declared parent exists and differs from the declaration container → hang
 *   the node under the declared parent (the parent-child structure the design
 *   states, not where the array happened to put it);
 * - no declared parent, or it equals the declaration container → historical
 *   positional placement, byte-identical to the pre-parentId behaviour;
 * - declared parent is unknown → `orphan-parent` warning, positional fallback.
 * Sibling order within a parent follows declaration order.
 */
export function normaliseHierarchy(
  systems: readonly HierarchySystem[] = [],
): NormalisedHierarchy {
  const seen = new Set<string>();
  const duplicateIds: string[] = [];
  const orphanIds: string[] = [];

  // Pass 1 — dedupe and index, remembering each node's declaration container.
  const systemRecords: HierarchySystem[] = [];
  const subsystemRecords: Array<{ subsystem: HierarchySubsystem; containerId: string }> = [];
  const featureRecords: Array<{ feature: HierarchyFeature; containerId: string }> = [];

  for (const system of systems) {
    if (!system || typeof system.id !== 'string' || system.id.length === 0) continue;
    if (seen.has(system.id)) {
      duplicateIds.push(system.id);
      continue;
    }
    seen.add(system.id);
    systemRecords.push(system);

    for (const subsystem of system.subsystems ?? []) {
      if (!subsystem || typeof subsystem.id !== 'string' || subsystem.id.length === 0) continue;
      if (seen.has(subsystem.id)) {
        duplicateIds.push(subsystem.id);
        continue;
      }
      seen.add(subsystem.id);
      subsystemRecords.push({ subsystem, containerId: system.id });

      for (const feature of subsystem.features ?? []) {
        if (!feature || typeof feature.id !== 'string' || feature.id.length === 0) continue;
        if (seen.has(feature.id)) {
          duplicateIds.push(feature.id);
          continue;
        }
        seen.add(feature.id);
        featureRecords.push({ feature, containerId: subsystem.id });
      }
    }
  }

  const systemIds = new Set(systemRecords.map((system) => system.id));
  const subsystemIds = new Set(subsystemRecords.map((record) => record.subsystem.id));

  // Pass 2 — resolve each declared parent, warning only on unknown ids.
  const subsystemsBySystem = new Map<string, HierarchySubsystem[]>();
  for (const record of subsystemRecords) {
    const declared = record.subsystem.systemId;
    let parentId = record.containerId;
    if (declared && declared !== record.containerId) {
      if (systemIds.has(declared)) parentId = declared;
      else orphanIds.push(record.subsystem.id);
    }
    const siblings = subsystemsBySystem.get(parentId) ?? [];
    siblings.push(record.subsystem);
    subsystemsBySystem.set(parentId, siblings);
  }

  const featuresBySubsystem = new Map<string, HierarchyFeature[]>();
  for (const record of featureRecords) {
    const declared = record.feature.subsystemId;
    let parentId = record.containerId;
    if (declared && declared !== record.containerId) {
      if (subsystemIds.has(declared)) parentId = declared;
      else orphanIds.push(record.feature.id);
    }
    const siblings = featuresBySubsystem.get(parentId) ?? [];
    siblings.push(record.feature);
    featuresBySubsystem.set(parentId, siblings);
  }

  const out: HierarchySystem[] = systemRecords.map((system) => ({
    ...system,
    subsystems: (subsystemsBySystem.get(system.id) ?? []).map((subsystem) => ({
      ...subsystem,
      features: featuresBySubsystem.get(subsystem.id) ?? [],
    })),
  }));

  return { systems: out, duplicateIds, orphanIds };
}

/**
 * Applies one feature move to a systems tree and returns a new tree; the input
 * is never mutated. The feature carries its new `subsystemId`, so the declared
 * parent matches where the array put it (see `normaliseHierarchy`).
 *
 * Call it on the canonical tree (`normaliseHierarchy(systems).systems`) so the
 * arrays and the declared parents agree. Refusals are coded: unknown feature,
 * a stale `fromSubsystemId`, an unknown target, and a move to the same
 * subsystem (nothing to do). Targets may sit in any system, which is what makes
 * this a cross-system move.
 */
/** A fresh systems tree: every array is new, so helpers never mutate the input. */
function cloneTree(systems: readonly HierarchySystem[]): HierarchySystem[] {
  return systems.map((system) => ({
    ...system,
    subsystems: (system.subsystems ?? []).map(
      (subsystem): HierarchySubsystem => ({
        ...subsystem,
        features: [...(subsystem.features ?? [])],
      }),
    ),
  }));
}

/**
 * Removes one feature from its subsystem and returns a new tree; the input is
 * never mutated. The feature's subsystem may be given to guard against a stale
 * caller: a mismatch is refused rather than removing the wrong node. Siblings,
 * the subsystem and the other systems are left as they were (an emptied
 * subsystem still renders; it is not deleted implicitly).
 *
 * Refusals: `UNKNOWN_FEATURE`, `STALE_MOVE`.
 */
export function removeFeature(
  systems: readonly HierarchySystem[],
  removal: HierarchyFeatureRemoval,
): HierarchySystem[] {
  const next = cloneTree(systems);
  for (const system of next) {
    for (const subsystem of system.subsystems) {
      const index = subsystem.features.findIndex((feature) => feature.id === removal.featureId);
      if (index < 0) continue;
      if (removal.fromSubsystemId !== undefined && subsystem.id !== removal.fromSubsystemId) {
        throw new HierarchyMoveError(
          'STALE_MOVE',
          `[HierarchyNavigator] feature "${removal.featureId}" is in "${subsystem.id}", not "${removal.fromSubsystemId}"`,
        );
      }
      subsystem.features = subsystem.features.filter((_, position) => position !== index);
      return next;
    }
  }
  throw new HierarchyMoveError(
    'UNKNOWN_FEATURE',
    `[HierarchyNavigator] no feature "${removal.featureId}" to remove`,
  );
}

/**
 * Renames a subsystem's displayed label and returns a new tree; the id never
 * changes and the input is never mutated. Names are labels, not keys, so a
 * duplicate name is allowed. The name is trimmed; a blank one is refused.
 *
 * Refusals: `UNKNOWN_SUBSYSTEM`, `EMPTY_NAME`.
 */
export function renameSubsystem(
  systems: readonly HierarchySystem[],
  rename: HierarchySubsystemRename,
): HierarchySystem[] {
  const name = typeof rename.name === 'string' ? rename.name.trim() : '';
  if (name.length === 0) {
    throw new HierarchyMoveError(
      'EMPTY_NAME',
      `[HierarchyNavigator] subsystem "${rename.subsystemId}" needs a non-empty name`,
    );
  }
  const next = cloneTree(systems);
  const target = next
    .flatMap((system) => system.subsystems)
    .find((subsystem) => subsystem.id === rename.subsystemId);
  if (!target) {
    throw new HierarchyMoveError(
      'UNKNOWN_SUBSYSTEM',
      `[HierarchyNavigator] no subsystem "${rename.subsystemId}" to rename`,
    );
  }
  target.name = name;
  return next;
}

export function applyFeatureMove(
  systems: readonly HierarchySystem[],
  move: HierarchyFeatureMove,
): HierarchySystem[] {
  const next: HierarchySystem[] = cloneTree(systems);

  let source: HierarchySubsystem | undefined;
  let featureIndex = -1;
  for (const system of next) {
    const subsystem = system.subsystems.find((candidate) =>
      candidate.features.some((feature) => feature.id === move.featureId),
    );
    if (!subsystem) continue;
    source = subsystem;
    featureIndex = subsystem.features.findIndex((feature) => feature.id === move.featureId);
    break;
  }
  if (!source || featureIndex < 0) {
    throw new HierarchyMoveError(
      'UNKNOWN_FEATURE',
      `[HierarchyNavigator] no feature "${move.featureId}" in this tree`,
    );
  }
  if (source.id !== move.fromSubsystemId) {
    throw new HierarchyMoveError(
      'STALE_MOVE',
      `[HierarchyNavigator] feature "${move.featureId}" is in "${source.id}", not "${move.fromSubsystemId}"`,
    );
  }
  const target = next
    .flatMap((system) => system.subsystems)
    .find((subsystem) => subsystem.id === move.toSubsystemId);
  if (!target) {
    throw new HierarchyMoveError(
      'UNKNOWN_SUBSYSTEM',
      `[HierarchyNavigator] no subsystem "${move.toSubsystemId}" to move into`,
    );
  }
  if (target.id === source.id) {
    throw new HierarchyMoveError(
      'SAME_SUBSYSTEM',
      `[HierarchyNavigator] feature "${move.featureId}" already belongs to "${target.id}"`,
    );
  }

  const sourceFeatures = [...source.features];
  const [feature] = sourceFeatures.splice(featureIndex, 1);
  source.features = sourceFeatures;

  const targetFeatures = [...target.features];
  const index =
    move.toIndex === undefined
      ? targetFeatures.length
      : Math.max(0, Math.min(move.toIndex, targetFeatures.length));
  targetFeatures.splice(index, 0, { ...(feature as HierarchyFeature), subsystemId: target.id });
  target.features = targetFeatures;
  return next;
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
  onFeatureMove,
  onFeatureRemove,
  onSubsystemRename,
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
    trailing?: React.ReactNode,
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
        {trailing}
        {badge(effectiveStatus)}
      </div>
    );
  };

  const renderSubsystem = (subsystem: HierarchySubsystem, systemId: string): React.ReactNode => {
    const isExpanded = expanded.has(subsystem.id) && subsystem.features.length > 0;
    const submitRename = (input: HTMLInputElement) => {
      const value = input.value.trim();
      if (value.length === 0 || value === subsystem.name) return;
      onSubsystemRename?.({ subsystemId: subsystem.id, name: value });
    };
    const renameControl =
      !readOnly && onSubsystemRename ? (
        <input
          key={subsystem.name}
          data-subsystem-rename={subsystem.id}
          defaultValue={subsystem.name}
          aria-label={`Rename ${subsystem.name}`}
          onClick={(event) => event.stopPropagation()}
          onMouseDown={(event) => event.stopPropagation()}
          onBlur={(event) => submitRename(event.target)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            event.stopPropagation();
            submitRename(event.currentTarget);
          }}
          className="w-20 shrink-0 rounded border border-border/60 bg-muted/20 px-1 py-0.5 font-mono text-[9px] text-muted-foreground"
        />
      ) : null;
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
            renameControl,
          )}
        </div>
        {isExpanded && (
          <div role="group">
            {subsystem.features.map((feature) => {
              const moveControl =
                !readOnly && onFeatureMove ? (
                  <select
                    data-feature-move={feature.id}
                    aria-label={`Move ${feature.name} to another subsystem`}
                    value=""
                    onClick={(event) => event.stopPropagation()}
                    onMouseDown={(event) => event.stopPropagation()}
                    onChange={(event) => {
                      event.stopPropagation();
                      const toSubsystemId = event.target.value;
                      if (!toSubsystemId) return;
                      onFeatureMove({
                        featureId: feature.id,
                        fromSubsystemId: subsystem.id,
                        toSubsystemId,
                      });
                    }}
                    className="shrink-0 rounded border border-border/60 bg-muted/20 px-1 py-0.5 font-mono text-[9px] text-muted-foreground"
                  >
                    <option value="">Move…</option>
                    {tree.map((targetSystem) => (
                      <optgroup key={targetSystem.id} label={targetSystem.name}>
                        {targetSystem.subsystems
                          .filter((candidate) => candidate.id !== subsystem.id)
                          .map((candidate) => (
                            <option key={candidate.id} value={candidate.id}>
                              {candidate.name}
                            </option>
                          ))}
                      </optgroup>
                                        ))}
                  </select>
                ) : null;
              const removeControl =
                !readOnly && onFeatureRemove ? (
                  <button
                    type="button"
                    data-feature-remove={feature.id}
                    aria-label={`Remove ${feature.name}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onFeatureRemove({ featureId: feature.id, fromSubsystemId: subsystem.id });
                    }}
                    className="shrink-0 rounded px-1 font-mono text-[9px] text-muted-foreground hover:text-foreground"
                  >
                    ×
                  </button>
                ) : null;
              const trailing = removeControl || moveControl ? (
                <>
                  {removeControl}
                  {moveControl}
                </>
              ) : null;

              return (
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
                    trailing,
                  )}
                </div>
              );
            })}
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
