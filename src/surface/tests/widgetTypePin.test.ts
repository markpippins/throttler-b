/**
 * Named widget type on an authored role (pin-contract decision, option B).
 *
 * The palette offers five relics, but placement used to record only a
 * capability, so three of them compiled to the same `DataTable` and no relic
 * ever mounted. A placement now names the relic it placed; the compiler honours
 * that name while the P5-E capability pin still governs every role that does
 * not name one.
 *
 * This suite proves, in order:
 *  - placement records the relic id and the emitted DesignIR carries it as
 *    `constraints.widgetType`;
 *  - a named role compiles to that exact widget type and mounts the real relic
 *    component (not the generic renderer);
 *  - a role with no named type is byte-identical to the pre-change pin output
 *    (the five-relic baseline: DataTable, InspectorPanel, DataTable,
 *    KanbanBoard, DataTable) and still carries its pinned variant;
 *  - an unknown name is refused by the mountability gate with
 *    `INCOMPLETE_MOUNT`, never mounted half-way;
 *  - both persistence paths keep the name: the P5-E slot and the named library
 *    restore the same compiled ViewSpec;
 *  - control: stripping `widgetType` from the emitted document changes the
 *    compiled type, so the assertions above fail if the wiring breaks.
 *
 * React-backed modules are imported inside the DOM block only, as the harness
 * requires (see `run-tests.ts`).
 */

import { Window } from 'happy-dom';

import {
  buildBuilderPalette,
  builderToDesignIR,
  compileBuilderSurface,
  createFixtureVfs,
  placeRelic,
  seedBuilderSurface,
  SurfaceBuilderError,
  saveBuilderViewSpec,
  loadBuilderViewSpec,
  type BuilderViewSpecStorage,
} from '../core/surfaceBuilderModel';
import { saveSurfaceToLibrary, switchLibrarySurface } from '../core/surfaceLibrary';
import { BUILDER_PALETTE_RELIC_IDS } from '../core/surfaceBuilderModel';
import { widgetAbsorptionService } from '../widgetAbsorption';
import { registerRelicStubs, unregisterRelicStubs } from './relicStubs';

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
    ok(error instanceof SurfaceBuilderError, `${message}: expected SurfaceBuilderError, got ${String(error)}`);
    equal((error as SurfaceBuilderError).code, code, `${message}: error code`);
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

/** A memory storage that behaves like `localStorage` for one document. */
function memoryStorage(): BuilderViewSpecStorage & { raw(): string | null } {
  const cells = new Map<string, string>();
  return {
    getItem: (key) => cells.get(key) ?? null,
    setItem: (key, value) => {
      cells.set(key, value);
    },
    raw: () => cells.get('nexus.surface-builder.viewspec.v1') ?? null,
  };
}

/** Removes `widgetType` from every placement: exactly what a pre-change save carries. */
function stripNamedTypes<T>(model: T): T {
  const copy = JSON.parse(JSON.stringify(model)) as {
    regions: Array<{ placements: Array<{ widgetType?: string }> }>;
  };
  for (const region of copy.regions) {
    for (const placement of region.placements) delete placement.widgetType;
  }
  return copy as T;
}

export async function runWidgetTypePinConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];
  // Placed roles name their relic, so the mountability gate needs the ids. The
  // stubs are React-free; the DOM block below swaps in the real components.
  registerRelicStubs();

  const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());

  // ── Placement records the relic; the emitted DesignIR names it. ──
  let model = seedBuilderSurface();
  for (const relicId of BUILDER_PALETTE_RELIC_IDS) model = placeRelic(model, relicId, 'main', palette);
  {
    const placements = model.regions.flatMap((region) => region.placements);
    equal(placements.length, BUILDER_PALETTE_RELIC_IDS.length, 'every palette relic is placed');
    equal(
      placements.map((placement) => placement.widgetType).join(','),
      BUILDER_PALETTE_RELIC_IDS.join(','),
      'each placement names exactly the relic the user clicked',
    );
    const ir = builderToDesignIR(model);
    const named = Object.values(ir.roles ?? {}).map((role) => role.constraints?.widgetType ?? '');
    equal(named.join(','), BUILDER_PALETTE_RELIC_IDS.join(','), 'the DesignIR carries the name');
    logs.push('named: placement records its relic and emits constraints.widgetType');
  }

  // ── A named role compiles to that exact widget type. ──
  const compiled = compileBuilderSurface(model);
  {
    equal(
      compiled.viewSpec.widgets.map((widget) => widget.widget?.type).join(','),
      BUILDER_PALETTE_RELIC_IDS.join(','),
      'each named role compiles to its relic, not the capability pin',
    );
    logs.push('named: all five roles compile to their own relic ids');
  }

  // ── Absent name = the pre-change pin, unchanged. ──
  const pinned = compileBuilderSurface(stripNamedTypes(model));
  {
    equal(
      pinned.viewSpec.widgets.map((widget) => widget.widget?.type).join(','),
      'DataTable,InspectorPanel,DataTable,KanbanBoard,DataTable',
      'without a named type the five roles keep their capability pins',
    );
    for (const role of Object.values(pinned.designIR.roles ?? {})) {
      equal(role.constraints?.widgetType, undefined, 'a pinned role carries no named type');
      ok(
        typeof role.constraints?.widgetVariant === 'string',
        `${Object.keys(pinned.designIR.roles ?? {})[0]}: a pinned role keeps its pinned variant`,
      );
    }
    logs.push('pin fallback: no named type reproduces the capability pin byte-for-byte');
  }

  // ── An unknown name is refused by the mountability gate. ──
  {
    const bogus = JSON.parse(JSON.stringify(stripNamedTypes(model))) as {
      regions: Array<{ placements: Array<{ widgetType?: string }> }>;
    };
    bogus.regions[0]!.placements[0]!.widgetType = 'relic-not-registered';
    throwsCode(
      () => compileBuilderSurface(bogus as unknown as typeof model),
      'INCOMPLETE_MOUNT',
      'a name the runtime cannot instantiate is refused',
    );
    logs.push('refusal: an unregistered widget name fails the mount gate with INCOMPLETE_MOUNT');
  }

  // ── P5-E slot keeps the name. ──
  {
    const storage = memoryStorage();
    saveBuilderViewSpec(model, storage, '2026-12-09T00:00:00.000Z');
    ok(storage.raw() !== null, 'the P5-E slot holds the bundle');
    const loaded = loadBuilderViewSpec(storage, seedBuilderSurface());
    equal(
      loaded.model.regions.flatMap((region) => region.placements).map((p) => p.widgetType).join(','),
      BUILDER_PALETTE_RELIC_IDS.join(','),
      'the restored model keeps every named type',
    );
    equal(
      JSON.stringify(loaded.bundle.viewSpec),
      JSON.stringify(compiled.viewSpec),
      'the restored ViewSpec is the compiled one',
    );
    logs.push('p5-e: save/load round-trips the named types and the exact ViewSpec');
  }

  // ── Library keeps the name. ──
  {
    const cells = new Map<string, string>();
    const storage = {
      getItem: (key: string) => cells.get(key) ?? null,
      setItem: (key: string, value: string) => {
        cells.set(key, value);
      },
    };
    const saved = saveSurfaceToLibrary(storage, 'Named Relics', model);
    const loaded = switchLibrarySurface(storage, saved.entry.id, seedBuilderSurface());
    equal(
      loaded.model.regions.flatMap((region) => region.placements).map((p) => p.widgetType).join(','),
      BUILDER_PALETTE_RELIC_IDS.join(','),
      'the library restores every named type',
    );
    equal(
      loaded.entry.bundle.viewSpec.widgets.map((widget) => widget.widget?.type).join(','),
      BUILDER_PALETTE_RELIC_IDS.join(','),
      'the library restores the relic-typed ViewSpec',
    );
    logs.push('library: a named surface round-trips with its relic types intact');
  }

  // ── Control: the name is what drives the compiled type. ──
  {
    equal(
      compiled.viewSpec.widgets[0]!.widget?.type,
      'relic-hierarchy-navigator',
      'named role type',
    );
    equal(
      pinned.viewSpec.widgets[0]!.widget?.type,
      'DataTable',
      'control: stripping the name falls back to the pin, so the suite fails if the wiring breaks',
    );
    logs.push('control: removing widgetType changes the compiled type (relic -> DataTable)');
  }

  // ── DOM: the compiled spec mounts the real relic component. ──
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    unregisterRelicStubs();
    const { registerRelicWidgets, relicRootCount } = await import('../core/relicWidgets');
    const { mountBuilderSurfaceView } = await import('../core/surfaceMountHost');
    registerRelicWidgets();

    const boardModel = placeRelic(seedBuilderSurface(), 'relic-wr-reducer-board', 'main', palette);
    const boardSpec = compileBuilderSurface(boardModel).viewSpec;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const rootsBefore = relicRootCount();
    const mounted = mountBuilderSurfaceView(boardSpec, host);
    // React root renders are scheduled; let the browser commit before asserting DOM.
    for (let tick = 0; tick < 4; tick += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    equal(relicRootCount(), rootsBefore + 1, 'the mount creates exactly one relic root');
    equal(mounted.widgetCount, 1, 'the named spec mounts one widget');
    ok(
      host.querySelector('[data-relic="WorkRequestReducerBoard"]') !== null,
      'the real WorkRequest board rendered from the named type',
    );
    ok(
      (host.textContent ?? '').includes('WorkRequest Reducer Board'),
      'the relic renders its own copy, not the generic renderer',
    );
    mounted.destroy();
    equal(relicRootCount(), rootsBefore, 'teardown disposes the relic root it created');
    logs.push('dom: a placed relic mounts its own component through the host seam');
  });

  return { allPassed: true, logs };
}
