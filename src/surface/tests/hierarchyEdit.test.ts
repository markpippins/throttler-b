/**
 * HierarchyNavigator structural edits (P5-O): remove a feature, rename a
 * subsystem — host-side, on the same pattern as the feature move.
 *
 * `removeFeature` and `renameSubsystem` are pure and sit next to
 * `applyFeatureMove`: they return a new tree, never mutate the input, and
 * refuse with coded errors. The relic stays a pure function of its props; the
 * remove button and rename field appear only with `readOnly={false}` and the
 * matching callback.
 *
 * Proven here:
 *  - remove takes exactly one feature out of its subsystem, leaves every other
 *    node and id unchanged, and keeps the subsystem when it empties;
 *  - a stale `fromSubsystemId` is refused instead of removing a different node;
 *  - rename trims the label, keeps the id and the children, allows a duplicate
 *    label, and refuses an unknown subsystem or a blank name;
 *  - the DOM controls drive the real flows: the row disappears, the label
 *    changes, the payloads are exact, and neither click changes the selection;
 *  - a default (read-only) navigator renders neither control;
 *  - control: renaming changes only the label, so the id still resolves.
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
  'HTMLInputElement',
  'HTMLButtonElement',
  'Element',
  'Node',
  'Event',
  'KeyboardEvent',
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

/** Two systems; system A has two subsystems so a remove can empty one. */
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
        {
          id: 'sub-a2',
          name: 'A2',
          systemId: 'sys-a',
          features: [{ id: 'feat-a3', name: 'Feature A3', subsystemId: 'sub-a2' }],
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

export async function runHierarchyEditConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];
  const { removeFeature, renameSubsystem, normaliseHierarchy } = await import(
    '../relics/HierarchyNavigator'
  );

  const tree = normaliseHierarchy(fixtureSystems()).systems;
  const view = (systems: readonly HierarchySystem[]): string =>
    systems
      .map(
        (system) =>
          `${system.id}[${system.subsystems
            .map(
              (subsystem) =>
                `${subsystem.id}(${subsystem.name}):${subsystem.features
                  .map((feature) => feature.id)
                  .join('|')}`,
            )
            .join(';')}]`,
      )
      .join(',');

  // ── Remove a feature ──────────────────────────────────────────────────────
  {
    const before = JSON.stringify(tree);
    const removed = removeFeature(tree, { featureId: 'feat-a1', fromSubsystemId: 'sub-a1' });
    equal(
      view(removed),
      'sys-a[sub-a1(A1):feat-a2;sub-a2(A2):feat-a3],sys-b[sub-b1(B1):feat-b1]',
      'only the named feature leaves its subsystem',
    );
    equal(JSON.stringify(tree), before, 'the input tree is not mutated');
    equal(
      normaliseHierarchy(removed).systems[0]!.subsystems[0]!.features.map((f) => f.id).join(','),
      'feat-a2',
      're-normalising the edited tree keeps the removal',
    );

    const emptied = removeFeature(tree, { featureId: 'feat-a3', fromSubsystemId: 'sub-a2' });
    const subA2 = emptied[0]!.subsystems.find((subsystem) => subsystem.id === 'sub-a2')!;
    ok(subA2 !== undefined, 'an emptied subsystem still exists');
    equal(subA2.features.length, 0, 'removing the last feature empties the subsystem, not the tree');

    throwsCode(
      () => removeFeature(tree, { featureId: 'no-such-feature' }),
      'UNKNOWN_FEATURE',
      'an unknown feature is refused',
    );
    throwsCode(
      () => removeFeature(tree, { featureId: 'feat-a1', fromSubsystemId: 'sub-b1' }),
      'STALE_MOVE',
      'a stale source subsystem is refused instead of removing another node',
    );
    logs.push('remove: one feature leaves, siblings and empty subsystems stay; unknown/stale refused');
  }

  // ── Rename a subsystem ────────────────────────────────────────────────────
  {
    const before = JSON.stringify(tree);
    const renamed = renameSubsystem(tree, { subsystemId: 'sub-a1', name: '  A1 Renamed  ' });
    const target = renamed[0]!.subsystems[0]!;
    equal(target.name, 'A1 Renamed', 'the label is trimmed and applied');
    equal(target.id, 'sub-a1', 'the id never changes');
    equal(target.features.map((feature) => feature.id).join(','), 'feat-a1,feat-a2', 'children are kept');
    equal(JSON.stringify(tree), before, 'the input tree is not mutated');

    const duplicateLabel = renameSubsystem(renamed, { subsystemId: 'sub-a2', name: 'A1 Renamed' });
    equal(
      duplicateLabel[0]!.subsystems.filter((subsystem) => subsystem.name === 'A1 Renamed').length,
      2,
      'names are labels, so a duplicate label is allowed',
    );

    throwsCode(
      () => renameSubsystem(tree, { subsystemId: 'no-such-subsystem', name: 'X' }),
      'UNKNOWN_SUBSYSTEM',
      'an unknown subsystem is refused',
    );
    throwsCode(
      () => renameSubsystem(tree, { subsystemId: 'sub-a1', name: '   ' }),
      'EMPTY_NAME',
      'a blank name is refused',
    );
    logs.push('rename: label trimmed, id and children kept, duplicate label allowed, blank/unknown refused');
  }

  // ── Control: a rename is a label change, not a key change ────────────────
  {
    const renamed = renameSubsystem(tree, { subsystemId: 'sub-a2', name: 'A2 Prime' });
    const found = renamed
      .flatMap((system) => system.subsystems)
      .find((subsystem) => subsystem.id === 'sub-a2');
    ok(found !== undefined, 'control: the renamed subsystem still resolves by its original id');
    equal(found!.name, 'A2 Prime', 'control: only the label changed');
    equal(
      renamed[0]!.subsystems[0]!.name,
      'A1',
      'control: the neighbouring subsystem name is untouched',
    );
    logs.push('control: rename changes the label only; the id still resolves');
  }

  // ── DOM: the real controls drive the flows ────────────────────────────────
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const React = await import('react');
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    const { HierarchyNavigator } = await import('../relics/HierarchyNavigator');

    const order = (host: ParentNode = document) =>
      Array.from(host.querySelectorAll('[data-node-id]'))
        .map((node) => node.getAttribute('data-node-id'))
        .join(',');
    const expanded = new Set(['sys-a', 'sub-a1', 'sub-a2', 'sys-b', 'sub-b1']);
    const removals: Array<Record<string, unknown>> = [];
    const renames: Array<Record<string, unknown>> = [];
    const selections: Array<string | null> = [];

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);
    const readOnlyContainer = document.createElement('div');
    document.body.appendChild(readOnlyContainer);
    const readOnlyRoot = createRoot(readOnlyContainer as unknown as Element);

    const Wrapper = () => {
      const [systems, setSystems] = React.useState(() => normaliseHierarchy(fixtureSystems()).systems);
      return React.createElement(HierarchyNavigator, {
        systems,
        readOnly: false,
        expandedIds: expanded,
        onSelectionChange: (id: string | null) => selections.push(id),
        onFeatureRemove: (removal: Parameters<typeof removeFeature>[1]) => {
          removals.push(removal as unknown as Record<string, unknown>);
          setSystems((current) => removeFeature(current, removal));
        },
        onSubsystemRename: (rename: Parameters<typeof renameSubsystem>[1]) => {
          renames.push(rename as unknown as Record<string, unknown>);
          setSystems((current) => renameSubsystem(current, rename));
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
      'sys-a,sub-a1,feat-a1,feat-a2,sub-a2,feat-a3,sys-b,sub-b1,feat-b1',
      'the tree renders before the edits',
    );
    equal(
      readOnlyContainer.querySelectorAll('[data-feature-remove]').length,
      0,
      'a default navigator renders no remove control',
    );
    equal(
      readOnlyContainer.querySelectorAll('[data-subsystem-rename]').length,
      0,
      'a default navigator renders no rename field',
    );

    const removeButton = container.querySelector('[data-feature-remove="feat-a1"]') as HTMLElement;
    ok(removeButton !== null, 'the editable navigator renders a remove control');
    flushSync(() => removeButton.click());
    equal(
      order(container),
      'sys-a,sub-a1,feat-a2,sub-a2,feat-a3,sys-b,sub-b1,feat-b1',
      'the removed feature leaves the rendered tree',
    );
    equal(removals.length, 1, 'the host is told about exactly one removal');
    equal(
      JSON.stringify(removals[0]),
      JSON.stringify({ featureId: 'feat-a1', fromSubsystemId: 'sub-a1' }),
      'the removal payload names the feature and its subsystem',
    );

    const renameInput = container.querySelector('[data-subsystem-rename="sub-a1"]') as HTMLInputElement;
    ok(renameInput !== null, 'the editable navigator renders a rename field');
    flushSync(() => {
      renameInput.value = 'A1 Renamed';
      renameInput.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }) as unknown as Event);
    });
    const renamedRow = container.querySelector('[data-node-id="sub-a1"]') as HTMLElement;
    ok(
      (renamedRow.textContent ?? '').includes('A1 Renamed'),
      'the rendered subsystem shows its new label',
    );
    equal(renames.length, 1, 'the host is told about exactly one rename');
    equal(
      JSON.stringify(renames[0]),
      JSON.stringify({ subsystemId: 'sub-a1', name: 'A1 Renamed' }),
      'the rename payload names the subsystem and the trimmed label',
    );
    equal(selections.length, 0, 'neither control changes the selection');

    flushSync(() => root.unmount());
    flushSync(() => readOnlyRoot.unmount());
    logs.push('dom: remove and rename work through the real controls without changing selection');
  });

  return { allPassed: true, logs };
}
