/**
 * HierarchyNavigator conformance (item 4 option A, ratifying note `04ed1d88`).
 *
 * Probeable without pixels or a DOM: SSR structure/attributes, pure helpers for
 * expansion, selection and roving focus, and theme-token resolution. The
 * Angular source is never imported; the relic must stay a props-only React
 * component with no mutation flows (read-only navigator).
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  HierarchyNavigator,
  flattenHierarchy,
  nextHierarchyFocus,
  normaliseHierarchy,
  resolveHierarchySelection,
  resolveHierarchyTreatment,
  toggleHierarchyExpansion,
  type HierarchyNavigatorProps,
  type HierarchySystem,
} from '../relics/HierarchyNavigator';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function render(props: HierarchyNavigatorProps = {}): string {
  return renderToStaticMarkup(createElement(HierarchyNavigator, props));
}

function nodeIds(markup: string): string[] {
  return [...markup.matchAll(/data-node-id="([^"]+)"/g)].map((match) => match[1] as string);
}

function nodeMarkup(markup: string, id: string): string {
  const start = markup.indexOf(`data-node-id="${id}"`);
  if (start < 0) return '';
  const previousOpen = markup.lastIndexOf('<div', start);
  const nextNode = markup.indexOf('data-node-id="', start + 1);
  return markup.slice(previousOpen, nextNode > -1 ? nextNode : markup.length);
}

const systems: readonly HierarchySystem[] = [
  {
    id: 'sys-1',
    name: 'Atlas',
    status: 'healthy',
    subsystems: [
      {
        id: 'sub-1',
        name: 'Ingest',
        systemId: 'sys-1',
        status: 'degraded',
        features: [
          { id: 'feat-1', name: 'Intake', subsystemId: 'sub-1', status: 'critical' },
          { id: 'feat-2', name: 'Parse', subsystemId: 'sub-1' },
        ],
      },
      { id: 'sub-2', name: 'Query', systemId: 'sys-1', features: [] },
    ],
  },
  { id: 'sys-2', name: 'Beacon', subsystems: [] },
];

const expandedAll = new Set(['sys-1', 'sub-1', 'sub-2']);

export function runHierarchyNavigatorConformance(): { allPassed: boolean; logs: string[] } {
  const logs: string[] = [];

  // ── Group A: structure ──
  {
    const collapsed = render({ systems });
    const root = collapsed.slice(0, collapsed.indexOf('>', collapsed.indexOf('role="tree"')) + 1);
    ok(root.includes('role="tree"'), 'root is a tree');
    ok(collapsed.includes('data-relic="hierarchy-navigator"'), 'relic hook present');
    equal(nodeIds(collapsed).join(','), 'sys-1,sys-2', 'collapsed order is declaration order');
    ok(
      nodeMarkup(collapsed, 'sys-1').includes('role="treeitem"') &&
        nodeMarkup(collapsed, 'sys-1').includes('aria-level="1"') &&
        nodeMarkup(collapsed, 'sys-1').includes('data-depth="1"') &&
        nodeMarkup(collapsed, 'sys-1').includes('data-node-kind="system"'),
      'system node carries treeitem/level/depth/kind',
    );

    const expanded = render({ systems, expandedIds: expandedAll });
    equal(
      nodeIds(expanded).join(','),
      'sys-1,sub-1,feat-1,feat-2,sub-2,sys-2',
      'expanded depth-first order',
    );
    ok(
      nodeMarkup(expanded, 'sub-1').includes('data-depth="2"') &&
        nodeMarkup(expanded, 'sub-1').includes('data-node-kind="subsystem"'),
      'subsystem depth/kind',
    );
    ok(
      nodeMarkup(expanded, 'feat-1').includes('data-depth="3"') &&
        nodeMarkup(expanded, 'feat-1').includes('data-node-kind="feature"'),
      'feature depth/kind',
    );

    const empty = render({ systems: [] });
    ok(empty.includes('data-empty="true"'), 'empty root is marked');
    equal(nodeIds(empty).length, 0, 'empty root renders no nodes');
    ok(empty.includes('data-empty-caption="true"'), 'empty root has an explicit caption');
    logs.push('structure: tree roles, declaration order, three depths, explicit empty caption');
  }

  // ── Group B: expansion ──
  {
    const collapsed = render({ systems });
    const expanded = render({ systems, expandedIds: expandedAll });
    ok(
      nodeMarkup(collapsed, 'sys-1').includes('data-expanded="false"'),
      'collapsed system is false',
    );
    ok(nodeMarkup(expanded, 'sys-1').includes('data-expanded="true"'), 'expanded system is true');
    equal(nodeIds(collapsed).length, 2, 'collapsed hides children');
    equal(nodeIds(expanded).length, 6, 'expanded shows subsystems and features');

    const toggled = toggleHierarchyExpansion(new Set(['sys-1']), 'sys-1');
    equal(toggled.has('sys-1'), false, 'toggle removes an expanded id');
    equal(toggleHierarchyExpansion(toggled, 'sys-1').has('sys-1'), true, 'toggle restores it');
    equal(flattenHierarchy(systems, new Set()).length, 2, 'flatten honours collapsed');
    equal(flattenHierarchy(systems, expandedAll).length, 6, 'flatten honours expanded');
    logs.push('expansion: controlled set toggles deterministically and hides/shows descendants');
  }

  // ── Group C: selection ──
  {
    const markup = render({
      systems,
      expandedIds: new Set(['sys-1']),
      selection: 'sub-1',
    });
    equal((markup.match(/data-selected="true"/g) ?? []).length, 1, 'exactly one node selected');
    ok(nodeMarkup(markup, 'sub-1').includes('data-selected="true"'), 'selected id is the subsystem');
    ok(nodeMarkup(markup, 'sub-1').includes('aria-selected="true"'), 'aria-selected mirrors it');
    ok(nodeMarkup(markup, 'sys-1').includes('data-selected="false"'), 'siblings are unselected');

    equal(resolveHierarchySelection(null, 'sys-1'), 'sys-1', 'plain click selects');
    equal(
      resolveHierarchySelection('sys-1', 'sys-1', { ctrlKey: true }),
      null,
      'ctrl-click on selected clears',
    );
    equal(
      resolveHierarchySelection('sys-1', 'sys-1', { metaKey: true }),
      null,
      'meta-click on selected clears',
    );
    equal(
      resolveHierarchySelection('sys-1', 'sub-1', { ctrlKey: true }),
      'sub-1',
      'ctrl-click on another node switches selection',
    );
    logs.push('selection: controlled id, one selected node, ctrl/meta clear-on-reselect');
  }

  // ── Group D: status badges and read-only signalling ──
  {
    const markup = render({ systems, expandedIds: expandedAll });
    ok(nodeMarkup(markup, 'sys-1').includes('data-status="healthy"'), 'healthy status surfaced');
    ok(
      nodeMarkup(markup, 'sys-1').includes('data-stroke-pattern="solid"'),
      'healthy uses solid treatment',
    );
    ok(nodeMarkup(markup, 'sub-1').includes('data-status="degraded"'), 'degraded surfaced');
    ok(
      nodeMarkup(markup, 'sub-1').includes('data-stroke-pattern="dashed"'),
      'degraded uses dashed treatment',
    );
    ok(nodeMarkup(markup, 'feat-1').includes('data-status="critical"'), 'critical surfaced');
    ok(
      nodeMarkup(markup, 'feat-1').includes('data-stroke-pattern="double"'),
      'critical uses double treatment',
    );
    ok(markup.includes('🟢'), 'healthy glyph rendered');
    ok(markup.includes('⚠️'), 'degraded glyph rendered');
    ok(markup.includes('🛑'), 'critical glyph rendered');

    ok(markup.includes('data-readonly="true"'), 'read-only is the default');
    ok(!markup.includes('data-action='), 'no dropped mutation action is advertised');
    ok(!markup.includes('<input'), 'no import/rename input exists');
    ok(!markup.includes('<select'), 'no move modal select exists');
    ok(!/spawn|modal/i.test(markup), 'no spawn-plan or modal markup exists');

    const steel = resolveHierarchyTreatment('degraded', 'theme-steel');
    const dark = resolveHierarchyTreatment('degraded', 'theme-dark');
    ok(steel.badgeClass !== dark.badgeClass, 'theme switches the badge treatment');
    logs.push('status: healthy/degraded/critical map to live/degraded/refusal treatments');
  }

  // ── Group E: counts ──
  {
    const markup = render({ systems, expandedIds: expandedAll });
    ok(nodeMarkup(markup, 'sys-1').includes('data-child-count="2"'), 'system counts subsystems');
    ok(nodeMarkup(markup, 'sub-1').includes('data-child-count="2"'), 'subsystem counts features');
    ok(nodeMarkup(markup, 'sub-2').includes('data-child-count="0"'), 'childless subsystem is 0');
    ok(nodeMarkup(markup, 'sys-2').includes('data-child-count="0"'), 'childless system is 0');
    ok(nodeMarkup(markup, 'feat-1').includes('data-child-count="-"'), 'feature carries no count');
    logs.push('counts: direct children only, zero for leaves, dash for features');
  }

  // ── Group F: keyboard / a11y ──
  {
    const visible = flattenHierarchy(systems, expandedAll);
    equal(nextHierarchyFocus(visible, 'sys-1', 'ArrowDown'), 'sub-1', 'down moves to next');
    equal(nextHierarchyFocus(visible, 'sub-1', 'ArrowUp'), 'sys-1', 'up moves to previous');
    equal(nextHierarchyFocus(visible, 'feat-2', 'ArrowDown'), 'sub-2', 'down crosses groups');
    equal(nextHierarchyFocus(visible, 'sys-2', 'Home'), 'sys-1', 'Home goes first');
    equal(nextHierarchyFocus(visible, 'sys-1', 'End'), 'sys-2', 'End goes last');
    equal(nextHierarchyFocus([], 'sys-1', 'ArrowDown'), null, 'empty tree has no focus target');

    const markup = render({ systems, expandedIds: expandedAll });
    equal((markup.match(/tabindex="0"/g) ?? []).length, 1, 'exactly one roving tab stop');
    ok((markup.match(/role="treeitem"/g) ?? []).length === 6, 'every visible node is a treeitem');
    ok(markup.includes('aria-expanded="true"'), 'expandable nodes expose aria-expanded');
    logs.push('keyboard: roving focus order and a single tab stop');
  }

  // ── Group G: empty / failure semantics ──
  {
    const missing = render({ systems, selection: 'nope' });
    ok(missing.includes('data-warning="selected-missing"'), 'absent selection is surfaced');
    equal((missing.match(/data-selected="true"/g) ?? []).length, 0, 'nothing is selected');

    const orphan: readonly HierarchySystem[] = [
      {
        id: 'sys-1',
        name: 'Atlas',
        subsystems: [
          { id: 'sub-x', name: 'Orphan', systemId: 'sys-other', features: [] },
        ],
      },
    ];
    const orphanMarkup = render({ systems: orphan, expandedIds: new Set(['sys-1']) });
    ok(
      nodeMarkup(orphanMarkup, 'sub-x').includes('data-warning="orphan-parent"'),
      'mismatched parent is surfaced',
    );
    ok(
      nodeMarkup(orphanMarkup, 'sub-x').includes('data-status="unknown"'),
      'orphan falls back to unknown status',
    );

    const duplicate = normaliseHierarchy([
      { id: 'sys-1', name: 'First', subsystems: [] },
      { id: 'sys-1', name: 'Second', subsystems: [] },
    ]);
    equal(duplicate.systems.length, 1, 'duplicate id is deduped');
    equal(duplicate.duplicateIds[0], 'sys-1', 'duplicate id is reported');
    const duplicateMarkup = render({
      systems: [
        { id: 'sys-1', name: 'First', subsystems: [] },
        { id: 'sys-1', name: 'Second', subsystems: [] },
      ],
    });
    equal(nodeIds(duplicateMarkup).length, 1, 'duplicate id renders once');
    ok(
      nodeMarkup(duplicateMarkup, 'sys-1').includes('data-warning="duplicate-id"'),
      'duplicate is surfaced on the kept node',
    );
    logs.push('failure: missing selection, orphan parent and duplicate id are stated, not silent');
  }

  // ── Group H: determinism / SSR / themes ──
  {
    const props: HierarchyNavigatorProps = { systems, expandedIds: expandedAll, selection: 'sub-1' };
    equal(render(props), render(props), 'identical props render identical markup');
    const dark = render({ systems, themeId: 'theme-dark' });
    const light = render({ systems, themeId: 'theme-light' });
    ok(dark !== light, 'theme choice changes the badge markup');
    ok(dark.includes('data-theme="theme-dark"'), 'active theme is surfaced');
    ok(
      render({ systems, readOnly: false }).includes('data-readonly="false"'),
      'readOnly=false is surfaced',
    );
    ok(!render(props).includes('@angular'), 'no Angular import leaks into the markup');
    logs.push('determinism: repeat SSR identical, theme and read-only are explicit props');
  }

  // ── Group J: parentId-driven structure ──
  //
  // The design states parentage through `systemId` / `subsystemId`. Before this
  // slice the navigator only looked at array containment and reported any
  // mismatch as an orphan, so a node declared under one container but parented
  // to another rendered under the wrong parent.
  {
    const reparented: readonly HierarchySystem[] = [
      {
        id: 'plat',
        name: 'Platform',
        subsystems: [
          {
            id: 'svc-a',
            name: 'Service A',
            systemId: 'edge',
            features: [{ id: 'feat-a1', name: 'A1', subsystemId: 'svc-b' }],
          },
          { id: 'svc-b', name: 'Service B', systemId: 'edge', features: [] },
        ],
      },
      { id: 'edge', name: 'Edge', subsystems: [] },
    ];

    const normalised = normaliseHierarchy(reparented);
    const plat = normalised.systems.find((system) => system.id === 'plat')!;
    const edge = normalised.systems.find((system) => system.id === 'edge')!;
    equal(plat.subsystems.length, 0, 'a subsystem declared under plat but parented to edge leaves plat');
    equal(
      edge.subsystems.map((subsystem) => subsystem.id).join(','),
      'svc-a,svc-b',
      'subsystems hang under their declared parent in declaration order',
    );
    equal(
      edge.subsystems.map((subsystem) => subsystem.features.map((f) => f.id).join('|')).join(','),
      ',feat-a1',
      'a feature follows its declared subsystem, not its container',
    );
    equal(normalised.orphanIds.join(','), '', 'a resolvable parent reference is not an orphan');

    const expandedAllParents = new Set(['plat', 'edge', 'svc-a', 'svc-b']);
    const markup = render({ systems: reparented, expandedIds: expandedAllParents });
    equal(
      nodeIds(markup).join(','),
      'plat,edge,svc-a,svc-b,feat-a1',
      'rendered order follows the resolved parent tree',
    );
    ok(nodeMarkup(markup, 'plat').includes('data-child-count="0"'), 'plat now has no children');
    ok(nodeMarkup(markup, 'edge').includes('data-child-count="2"'), 'edge now has two children');
    ok(
      nodeMarkup(markup, 'svc-a').includes('data-depth="2"') &&
        nodeMarkup(markup, 'svc-a').includes('data-child-count="0"'),
      'a reparented subsystem renders at depth 2 under its new parent with its reparented feature gone',
    );
    ok(
      nodeMarkup(markup, 'svc-b').includes('data-expanded="true"') &&
        nodeMarkup(markup, 'svc-b').includes('data-child-count="1"'),
      'the feature\'s declared subsystem is the one that expands and counts it',
    );
    ok(!nodeMarkup(markup, 'svc-a').includes('orphan-parent'), 'a resolvable reference is not flagged');
    ok(
      nodeMarkup(markup, 'feat-a1').includes('data-depth="3"') &&
        markup.indexOf('data-node-id="svc-b"') < markup.indexOf('data-node-id="feat-a1"'),
      'the feature renders beneath its resolved subsystem',
    );

    const visible = flattenHierarchy(normalised.systems, expandedAllParents);
    equal(
      visible.map((node) => `${node.id}:${node.parentId ?? '-'}`).join(','),
      'plat:-,edge:-,svc-a:edge,svc-b:edge,feat-a1:svc-b',
      'visible nodes carry the resolved parentId chain',
    );
    logs.push(
      'parentId: declared systemId/subsystemId decide the tree; plat loses its children, edge gains them, features follow their subsystem',
    );

    // ── Control: the pre-parentId (positional) projection is measurably different. ──
    // Strip every declared parent; the navigator must fall back to the old
    // array-containment tree — and that tree must differ from the resolved one,
    // so this group fails loudly if the parentId wiring ever stops being used.
    const positionalSystems: readonly HierarchySystem[] = reparented.map((system) => ({
      ...system,
      subsystems: system.subsystems.map((subsystem) => ({
        ...subsystem,
        systemId: undefined,
        features: subsystem.features.map((feature) => ({ ...feature, subsystemId: undefined })),
      })),
    }));
    const positionalMarkup = render({ systems: positionalSystems, expandedIds: expandedAllParents });
    equal(
      nodeIds(positionalMarkup).join(','),
      'plat,svc-a,feat-a1,svc-b,edge',
      'control: with no parent references the historical positional tree returns',
    );
    ok(
      nodeIds(positionalMarkup).join(',') !== nodeIds(markup).join(','),
      'control: honouring parentId produces a different tree than the positional assumption',
    );
    ok(
      nodeMarkup(positionalMarkup, 'plat').includes('data-child-count="2"'),
      'control: positional placement would still claim both subsystems under plat',
    );
    logs.push(
      'parentId control: stripping the references restores the positional tree, which differs from the resolved tree',
    );
  }

  // ── Group I: theme token consistency ──
  {
    for (const status of ['healthy', 'degraded', 'critical', 'unknown'] as const) {
      const treatment = resolveHierarchyTreatment(status, 'theme-dark');
      ok(treatment.color.length > 0 && treatment.badgeClass.length > 0, `${status} resolves`);
    }
    const patterns = new Set(
      (['healthy', 'degraded', 'critical', 'unknown'] as const).map(
        (status) => resolveHierarchyTreatment(status, 'theme-dark').strokePattern,
      ),
    );
    equal(patterns.size, 4, 'four statuses keep four stroke patterns (EAC-4)');
    for (const themeId of [
      'theme-light',
      'theme-dark',
      'theme-midnight',
      'theme-nord',
      'theme-solarized',
      'theme-steel',
    ] as const) {
      ok(
        resolveHierarchyTreatment('critical', themeId).strokePattern === 'double',
        `${themeId} keeps the refusal double stroke`,
      );
    }
    logs.push('theme: all four statuses and all six themes resolve to distinct treatment');
  }

  return { allPassed: true, logs };
}
