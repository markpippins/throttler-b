/**
 * HierarchyNavigator feature moves (P5-N), host-side.
 *
 * With `readOnly={false}` and an `onFeatureMove` callback, a feature row offers
 * a "move to another subsystem" select. The relic stays a pure function of its
 * props: it reports the move, and the host applies `applyFeatureMove`, which is
 * immutable and keeps each feature's declared `subsystemId` in step with where
 * the array now puts it.
 *
 * This suite proves:
 *  - a cross-system move removes the feature from the source subsystem and
 *    appends it to the target (another system), updating `subsystemId`, without
 *    mutating the input tree;
 *  - the moved tree normalises to the same place the arrays put it (declared
 *    parent and array agree), so a remount cannot snap it back;
 *  - `toIndex` inserts at a position and clamps out-of-range values;
 *  - unknown features, a stale source, an unknown target and a same-subsystem
 *    move are refused with coded errors;
 *  - the DOM control drives the whole flow: the rendered order changes, the
 *    callback payload is exact, and a default (read-only) navigator renders no
 *    move control at all;
 *  - control: keeping the old `subsystemId` makes normalisation put the feature
 *    back under its old subsystem, which is the failure this slice fixes.
 *
 * React is imported inside the DOM block only (see `run-tests.ts`).
 */

import { Window } from 'happy-dom';

import type { HierarchySystem } from '../relics/HierarchyNavigator';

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
    const coded = error as { name?: string; code?: string };
    ok(coded?.name === 'HierarchyMoveError', `${message}: expected HierarchyMoveError, got ${String(error)}`);
    equal(coded.code, code, `${message}: error code`);
    return;
  }
  throw new Error(`${message}: expected a throw, but nothing was thrown`);
}

const DOM_GLOBALS = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'Element',
  'Node',
  'Event',
  'MouseEvent',
  'MutationObserver',
  'SVGElement',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
] as const;

type GlobalBag = Record<string, unknown>;

async function withDom(run: (window: Window) => Promise<void>): Promise<void> {
  const window = new Window({ url: 'http://localhost/' });
  const scope = globalThis as unknown as GlobalBag;
  const previousDescriptors = new Map<string, PropertyDescriptor | undefined>();
  for (const key of DOM_GLOBALS) {
    previousDescriptors.set(key, Object.getOwnPropertyDescriptor(scope, key));
    Object.defineProperty(scope, key, {
      value: (window as unknown as GlobalBag)[key] ?? window,
      configurable: true,
      writable: true,
    });
  }
  try {
    await run(window);
  } finally {
    for (let tick = 0; tick < 3; tick += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    for (const key of DOM_GLOBALS) {
      const descriptor = previousDescriptors.get(key);
      if (descriptor) Object.defineProperty(scope, key, descriptor);
      else delete scope[key];
    }
    window.close();
  }
}

/** Two systems, one subsystem each in system A, one in system B. */
function fixtureSystems(): HierarchySystem[] {
  return [
    {
      id: 'sys-a',
      name: 'Alpha',
      subsystems: [
        {
          id: 'sub-a1',
          name: 'A1',
          systemId: 'sys-a',
          features: [
            { id: 'feat-a1', name: 'Feature A1', subsystemId: 'sub-a1' },
            { id: 'feat-a2', name: 'Feature A2', subsystemId: 'sub-a1' },
          ],
        },
      ],
    },
    {
      id: 'sys-b',
      name: 'Beta',
      subsystems: [
        {
          id: 'sub-b1',
          name: 'B1',
          systemId: 'sys-b',
          features: [{ id: 'feat-b1', name: 'Feature B1', subsystemId: 'sub-b1' }],
        },
      ],
    },
  ];
}

export async function runHierarchyMoveConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];

  const {
    applyFeatureMove,
    normaliseHierarchy,
    HierarchyMoveError,
  } = await import('../relics/HierarchyNavigator');

  const tree = normaliseHierarchy(fixtureSystems()).systems;
  const ids = (systems: readonly HierarchySystem[]): string =>
    systems
      .flatMap((system) =>
        system.subsystems.flatMap((subsystem) => [
          subsystem.id,
          ...subsystem.features.map((feature) => feature.id),
        ]),
      )
      .join(',');

  // ── Cross-system move ─────────────────────────────────────────────────────
  {
    const before = JSON.stringify(tree);
    const moved = applyFeatureMove(tree, {
      featureId: 'feat-a1',
      fromSubsystemId: 'sub-a1',
      toSubsystemId: 'sub-b1',
    });
    equal(ids(moved), 'sub-a1,feat-a2,sub-b1,feat-b1,feat-a1', 'the feature leaves A1 and lands in B1');
    const target = moved[1]!.subsystems[0]!;
    equal(target.features.at(-1)!.id, 'feat-a1', 'the moved feature is last in the target');
    equal(target.features.at(-1)!.subsystemId, 'sub-b1', 'the moved feature declares its new parent');
    equal(target.features.at(-1)!.name, 'Feature A1', 'the move keeps the feature data');
    equal(JSON.stringify(tree), before, 'the input tree is not mutated');

    const renormalised = normaliseHierarchy(moved).systems;
    equal(
      renormalised[1]!.subsystems[0]!.features.map((feature) => feature.id).join(','),
      'feat-b1,feat-a1',
      'normalising the moved tree keeps the feature in its new subsystem',
    );
    equal(
      renormalised[0]!.subsystems[0]!.features.map((feature) => feature.id).join(','),
      'feat-a2',
      'normalising the moved tree does not resurrect the old parent',
    );
    logs.push('move: cross-system move keeps arrays and declared parents in step');
  }

  // ── Position and clamping ─────────────────────────────────────────────────
  {
    const first = applyFeatureMove(tree, {
      featureId: 'feat-a1',
      fromSubsystemId: 'sub-a1',
      toSubsystemId: 'sub-b1',
      toIndex: 0,
    });
    equal(
      first[1]!.subsystems[0]!.features.map((feature) => feature.id).join(','),
      'feat-a1,feat-b1',
      'toIndex 0 inserts at the front',
    );
    const clamped = applyFeatureMove(tree, {
      featureId: 'feat-a1',
      fromSubsystemId: 'sub-a1',
      toSubsystemId: 'sub-b1',
      toIndex: 99,
    });
    equal(
      clamped[1]!.subsystems[0]!.features.map((feature) => feature.id).join(','),
      'feat-b1,feat-a1',
      'an out-of-range toIndex clamps to the end',
    );
    logs.push('move: toIndex inserts and clamps');
  }

  // ── Refusals ──────────────────────────────────────────────────────────────
  {
    throwsCode(
      () =>
        applyFeatureMove(tree, {
          featureId: 'no-such-feature',
          fromSubsystemId: 'sub-a1',
          toSubsystemId: 'sub-b1',
        }),
      'UNKNOWN_FEATURE',
      'an unknown feature is refused',
    );
    throwsCode(
      () =>
        applyFeatureMove(tree, {
          featureId: 'feat-a1',
          fromSubsystemId: 'sub-b1',
          toSubsystemId: 'sub-b1',
        }),
      'STALE_MOVE',
      'a stale source subsystem is refused',
    );
    throwsCode(
      () =>
        applyFeatureMove(tree, {
          featureId: 'feat-a1',
          fromSubsystemId: 'sub-a1',
          toSubsystemId: 'no-such-subsystem',
        }),
      'UNKNOWN_SUBSYSTEM',
      'an unknown target is refused',
    );
    throwsCode(
      () =>
        applyFeatureMove(tree, {
          featureId: 'feat-a1',
          fromSubsystemId: 'sub-a1',
          toSubsystemId: 'sub-a1',
        }),
      'SAME_SUBSYSTEM',
      'a move to the same subsystem is refused',
    );
    ok(new HierarchyMoveError('UNKNOWN_FEATURE', 'x').code === 'UNKNOWN_FEATURE', 'the error carries its code');
    logs.push('move: unknown feature/target, stale source and same-subsystem are coded refusals');
  }

  // ── Control: stale parent puts the feature back ───────────────────────────
  {
    const moved = applyFeatureMove(tree, {
      featureId: 'feat-a1',
      fromSubsystemId: 'sub-a1',
      toSubsystemId: 'sub-b1',
    });
    const staleParent = JSON.parse(JSON.stringify(moved)) as HierarchySystem[];
    staleParent[1]!.subsystems[0]!.features.at(-1)!.subsystemId = 'sub-a1';
    const snapped = normaliseHierarchy(staleParent).systems;
    equal(
      snapped[0]!.subsystems[0]!.features.map((feature) => feature.id).join(','),
      'feat-a2,feat-a1',
      'control: without the new subsystemId the feature snaps back to its old subsystem',
    );
    equal(
      moved[1]!.subsystems[0]!.features.map((feature) => feature.id).join(','),
      'feat-b1,feat-a1',
      'control: with the new subsystemId it stays in the target',
    );
    logs.push('control: the declared parent, not the array position, decides where a feature hangs');
  }

  // ── DOM: the real control drives the flow ─────────────────────────────────
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const React = await import('react');
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    const { HierarchyNavigator } = await import('../relics/HierarchyNavigator');

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);
    const moves: Array<Record<string, unknown>> = [];
    const readOnlyContainer = document.createElement('div');
    document.body.appendChild(readOnlyContainer);
    const readOnlyRoot = createRoot(readOnlyContainer as unknown as Element);

    const order = (host: ParentNode = document) =>
      Array.from(host.querySelectorAll('[data-node-id]'))
        .map((node) => node.getAttribute('data-node-id'))
        .join(',');
    const expanded = new Set(['sys-a', 'sub-a1', 'sys-b', 'sub-b1']);

    const Wrapper = () => {
      const [systems, setSystems] = React.useState(() => normaliseHierarchy(fixtureSystems()).systems);
      return React.createElement(HierarchyNavigator, {
        systems,
        readOnly: false,
        expandedIds: expanded,
        onFeatureMove: (move: Parameters<typeof applyFeatureMove>[1]) => {
          moves.push(move as unknown as Record<string, unknown>);
          setSystems((current) => applyFeatureMove(current, move));
        },
      });
    };

    flushSync(() => root.render(React.createElement(Wrapper)));
    flushSync(() =>
      readOnlyRoot.render(
        React.createElement(HierarchyNavigator, { systems: fixtureSystems(), expandedIds: expanded }),
      ),
    );
    equal(
      order(container),
      'sys-a,sub-a1,feat-a1,feat-a2,sys-b,sub-b1,feat-b1',
      'the tree renders before the move',
    );
    equal(
      readOnlyContainer.querySelectorAll('[data-feature-move]').length,
      0,
      'a default (read-only) navigator renders no move control',
    );

    const select = container.querySelector('[data-feature-move="feat-a1"]') as HTMLSelectElement | null;
    ok(select !== null, 'the editable navigator renders a move control for the feature');
    flushSync(() => {
      select!.value = 'sub-b1';
      select!.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
    });
    equal(
      order(container),
      'sys-a,sub-a1,feat-a2,sys-b,sub-b1,feat-b1,feat-a1',
      'the feature moves under the other system in the rendered tree',
    );
    equal(moves.length, 1, 'the host is told about exactly one move');
    equal(
      JSON.stringify(moves[0]),
      JSON.stringify({ featureId: 'feat-a1', fromSubsystemId: 'sub-a1', toSubsystemId: 'sub-b1' }),
      'the move payload names the feature and both subsystems',
    );
    equal(
      container.querySelectorAll('[data-feature-move="feat-a1"]').length,
      1,
      'the moved feature keeps its control under its new subsystem',
    );

    flushSync(() => root.unmount());
    flushSync(() => readOnlyRoot.unmount());
    logs.push('dom: the move control re-parents the feature and reports the exact payload');
  });

  return { allPassed: true, logs };
}
