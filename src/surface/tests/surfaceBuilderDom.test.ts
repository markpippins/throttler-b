/**
 * SurfaceBuilder P5-B, in a real DOM (Phase 5, decision record 56d52847).
 *
 * Acceptance gate from discussions post cd15d084: "DOM test: drag places,
 * keyboard places, palette lists only read-only relics." This suite proves
 * all three plus the ruling invariants:
 *  - palette lists exactly the five ruled relics, each props-only
 *    (`endpoints: []`) and a leaf (no `composition`);
 *  - keyboard path: select a region, then place via the palette button —
 *    the role appears and the emitted DesignIR carries it;
 *  - placement without a selected region is refused with an in-page error
 *    and no DesignIR is emitted;
 *  - the emitted DesignIR contains no `CompositionSchema`, no `SlotHost`
 *    and no `compositionHost` (D3 — plain relics only);
 *  - the fixture VFS holds the placed model and reloads it identically (D2);
 *    caller mutations of a loaded copy do not alias into the store;
 *  - P5-F mounts the completeness-verified ViewSpec full-view through the
 *    public `ViewSpecRuntime`, reports every compiled widget mounted, tears
 *    down on exit, and remounts without duplicating widgets.
 *
 * Drag events are not simulated here (happy-dom has no DataTransfer);
 * the drag and keyboard paths share the same `place` handler, and the
 * keyboard path is the required one (proven requirement, PR #21).
 */

import { createElement } from 'react';
import { Window } from 'happy-dom';

import { SurfaceBuilder } from '../components/SurfaceBuilder';
import { mountBuilderSurfaceView } from '../core/surfaceMountHost';
import { widgetAbsorptionService } from '../widgetAbsorption';
import {
  deleteLibrarySurface,
  findLibrarySurface,
  readSurfaceLibrary,
  saveSurfaceToLibrary,
  switchLibrarySurface,
  writeSurfaceLibrary,
} from '../core/surfaceLibrary';
import {
  assertMountableViewSpec,
  BUILDER_PALETTE_RELIC_IDS,
  buildBuilderPalette,
  builderToDesignIR,
  compileBuilderSurface,
  createFixtureVfs,
  isRegisteredWidgetType,
  loadBuilderViewSpec,
  pinnedWidgetForCapability,
  placeRelic,
  saveBuilderViewSpec,
  seedBuilderSurface,
  SurfaceBuilderError,
  SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY,
} from '../core/surfaceBuilderModel';
import { wireEdgeId, type WireEdge } from '../core/surfaceEventWiring';
import {
  SurfaceLayoutError,
  withGridSplit,
  withoutGridSplit,
} from '../core/surfaceLayoutModel';
import { registerRelicStubs } from './relicStubs';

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
  'HTMLButtonElement',
  'Element',
  'Node',
  'Event',
  'MouseEvent',
  'KeyboardEvent',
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

export async function runSurfaceBuilderDomConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];
  // Placed roles name their relic, so the host must know the relic ids before a
  // compile can declare the mount complete. React-free stubs keep this suite
  // headless.
  registerRelicStubs();

  // ── Model: palette curation + refusals (no DOM) ──
  {
    const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
    equal(palette.length, 5, 'palette holds exactly five entries (D4)');
    equal(
      palette.map((entry) => entry.relicId).join(','),
      BUILDER_PALETTE_RELIC_IDS.join(','),
      'palette order is the ruled authored order',
    );
    for (const entry of palette) {
      const widget = widgetAbsorptionService.getWidgetById(entry.relicId)!;
      equal(widget.endpoints.length, 0, `${entry.relicId} is props-only (endpoints: [])`);
      equal(widget.composition, undefined, `${entry.relicId} is a leaf, never a host`);
    }
    logs.push('palette: exactly the five ruled relics, each props-only and host-free');

    throwsCode(
      () => placeRelic(seedBuilderSurface(), 'relic-sparkline', 'main', palette),
      'NOT_IN_PALETTE',
      'a sixth relic is refused by the palette',
    );
    throwsCode(
      () => placeRelic(seedBuilderSurface(), 'relic-wr-reducer-board', 'no-such-region', palette),
      'UNKNOWN_REGION',
      'an unknown region is refused',
    );
    throwsCode(
      () =>
        buildBuilderPalette(
          widgetAbsorptionService
            .getHarvestedWidgets()
            .map((widget) =>
              widget.id === 'relic-wr-reducer-board'
                ? { ...widget, endpoints: [{ raw: 'GET /api/x', method: 'GET', signature: '/api/x' }] }
                : widget,
            ),
        ),
      'WIRED_RELIC_REFUSED',
      'a wired relic can never enter the palette',
    );
    const hostPalette = widgetAbsorptionService
      .getHarvestedWidgets()
      .map((widget) =>
        widget.id === 'relic-wr-reducer-board'
          ? { ...widget, composition: { slots: [] } as never }
          : widget,
      );
    throwsCode(() => buildBuilderPalette(hostPalette), 'HOST_RELIC_REFUSED', 'a host can never enter the palette');
    logs.push('refusals: non-palette relics, unknown regions, wired and host relics all refused');
  }

  // ── P5-E: host-side pinning + mount completeness (no DOM) ──
  {
    const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
    let model = seedBuilderSurface();
    for (const relicId of BUILDER_PALETTE_RELIC_IDS) {
      model = placeRelic(model, relicId, 'main', palette);
    }

    const emitted = builderToDesignIR(model);
    for (const [roleId, role] of Object.entries(emitted.roles ?? {})) {
      const pin = pinnedWidgetForCapability(role.capability.id);
      ok(pin !== undefined, `${roleId}: capability "${role.capability.id}" has a host pin`);
      equal(role.constraints?.widgetVariant, pin!.variant, `${roleId}: role carries its pinned variant`);
    }
    equal(
      pinnedWidgetForCapability('EntityCollection')?.widgetType,
      'DataTable',
      'EntityCollection pins to the first registered catalog entry, DataTable',
    );

    const compiled = compileBuilderSurface(model);
    equal(compiled.viewSpec.widgets.length, BUILDER_PALETTE_RELIC_IDS.length, 'every placed role compiles to a widget');
    for (const widget of compiled.viewSpec.widgets) {
      ok(
        isRegisteredWidgetType(widget.widget.type),
        `${widget.id}: compiled type "${widget.widget.type}" is registered`,
      );
    }
    ok(
      !compiled.provenance.widgetTypes.includes('CardGrid'),
      'EntityCollection pins away from the CardGrid variant',
    );
    equal(compiled.provenance.mountable, true, 'the completeness gate reports a mountable surface');

    const unregistered = JSON.parse(JSON.stringify(compiled.viewSpec)) as typeof compiled.viewSpec;
    unregistered.widgets[0]!.widget.type = 'NoSuchWidgetType';
    throwsCode(
      () => assertMountableViewSpec(unregistered),
      'INCOMPLETE_MOUNT',
      'an unregistered compiled widget refuses the mount',
    );
    const orphaned = JSON.parse(JSON.stringify(compiled.viewSpec)) as typeof compiled.viewSpec;
    orphaned.layout.nodes.push({
      ...orphaned.layout.nodes[0]!,
      id: 'node-orphan',
      widgetId: 'missing-widget',
    });
    throwsCode(
      () => assertMountableViewSpec(orphaned),
      'INCOMPLETE_MOUNT',
      'a layout node without a compiled widget refuses the mount',
    );
    logs.push(
      'p5-e: authored roles pin to registered widget types; unregistered widgets and orphan layout nodes refuse the mount',
    );
  }

  // ── Neon-05: withoutGridSplit is pure and typed ──
  {
    const base = seedBuilderSurface();
    const split = withGridSplit(base, 'main', { axis: 'columns', fractions: [0.5, 0.5] });
    equal(split.regions[0]?.split?.axis, 'columns', 'withGridSplit applies the columns split');
    const cleared = withoutGridSplit(split, 'main');
    equal(cleared.regions[0]?.split, undefined, 'withoutGridSplit removes the split');
    ok(split.regions[0]?.split !== undefined, 'withoutGridSplit leaves the input model untouched');
    ok(cleared !== split && cleared.regions[0] !== split.regions[0], 'withoutGridSplit returns fresh objects');
    try {
      withoutGridSplit(base, 'no-such-region');
      throw new Error('expected withoutGridSplit to throw for an unknown region');
    } catch (error) {
      ok(error instanceof SurfaceLayoutError, 'unknown region throws SurfaceLayoutError');
      equal((error as SurfaceLayoutError).code, 'UNKNOWN_REGION', 'unknown region error code');
    }
    try {
      withGridSplit(base, 'main', { axis: 'columns', fractions: [0.5, 0.4] });
      throw new Error('expected withGridSplit to throw for a bad fraction sum');
    } catch (error) {
      ok(error instanceof SurfaceLayoutError, 'bad fraction sum throws SurfaceLayoutError');
      equal((error as SurfaceLayoutError).code, 'FRACTION_SUM', 'bad fraction sum error code');
    }
    logs.push('neon-05 model: withoutGridSplit clears purely; invalid splits throw typed SurfaceLayoutError');
  }

  // ── DOM: keyboard placement emits DesignIR ──
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');

    const vfs = createFixtureVfs();
    const emitted: unknown[] = [];
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    flushSync(() => {
      root.render(createElement(SurfaceBuilder, { vfs, onEmitDesignIR: (ir: unknown) => emitted.push(ir) }));
    });

    const paletteEntries = container.querySelectorAll('[data-palette-entry]');
    equal(paletteEntries.length, 5, 'palette renders five buttons');
    equal(
      Array.from(paletteEntries).map((entry) => entry.getAttribute('data-palette-entry')).join(','),
      BUILDER_PALETTE_RELIC_IDS.join(','),
      'rendered palette order matches the ruled order',
    );
    logs.push('dom: palette renders exactly the five ruled relics');

    // Placement with no region selected: refused in-page, nothing emitted.
    flushSync(() => {
      (container.querySelector('[data-palette-entry="relic-wr-reducer-board"]') as HTMLElement).click();
    });
    ok(container.querySelector('[data-builder-error]') !== null, 'no-region placement shows an error');
    equal(emitted.length, 0, 'no DesignIR emitted for a refused placement');
    logs.push('dom: placement without a selected region is refused and emits nothing');

    // Keyboard path: select main, place WR board, place Gestalt into sidebar.
    flushSync(() => {
      (container.querySelector('[data-builder-region="main"]') as HTMLElement).click();
    });
    equal(
      container.querySelector('[data-builder-region="main"]')?.getAttribute('data-active'),
      'true',
      'main becomes the drop target',
    );
    flushSync(() => {
      (container.querySelector('[data-palette-entry="relic-wr-reducer-board"]') as HTMLElement).click();
    });
    ok(
      container.querySelector('[data-placed-role="role-relic-wr-reducer-board"]') !== null,
      'WR board role is placed in main',
    );
    equal(emitted.length, 1, 'one DesignIR emitted');

    flushSync(() => {
      (container.querySelector('[data-builder-region="sidebar"]') as HTMLElement).click();
    });
    flushSync(() => {
      (container.querySelector('[data-palette-entry="relic-gestalt-pressure-tables"]') as HTMLElement).click();
    });
    ok(
      container.querySelector('[data-placed-role="role-relic-gestalt-pressure-tables"]') !== null,
      'Gestalt role is placed in sidebar',
    );
    equal(emitted.length, 2, 'second DesignIR emitted');

    // Same relic twice: suffixed role id, still unique.
    flushSync(() => {
      (container.querySelector('[data-builder-region="main"]') as HTMLElement).click();
    });
    flushSync(() => {
      (container.querySelector('[data-palette-entry="relic-wr-reducer-board"]') as HTMLElement).click();
    });
    ok(
      container.querySelector('[data-placed-role="role-relic-wr-reducer-board-2"]') !== null,
      'second placement gets a suffixed role id',
    );
    logs.push('dom: keyboard placement places, suffixes repeats, emits per placement');

    // D3: the emitted DesignIR is plain data — no host machinery anywhere.
    const serialized = JSON.stringify(emitted[emitted.length - 1]);
    ok(!serialized.includes('CompositionSchema'), 'no CompositionSchema in emitted DesignIR');
    ok(!serialized.includes('SlotHost'), 'no SlotHost in emitted DesignIR');
    ok(!serialized.includes('compositionHost'), 'no compositionHost in emitted DesignIR');
    const ir = emitted[emitted.length - 1] as {
      roles?: Record<string, { constraints?: { layoutBias?: string } }>;
      layoutTree?: { regions: Array<{ id: string; placements: Array<{ roleId: string }> }> };
    };
    ok(ir.roles?.['role-relic-wr-reducer-board'] !== undefined, 'DesignIR carries the WR board role');
    equal(
      ir.roles?.['role-relic-wr-reducer-board']?.constraints?.layoutBias,
      'main',
      'WR board role carries the main layoutBias',
    );
    ok(ir.layoutTree !== undefined, 'layoutTree embedded for split round-trip');
    logs.push('d3: emitted DesignIR carries roles only — no CompositionSchema, SlotHost, or compositionHost');

    // D2: fixture VFS holds the placed model; loaded copies cannot alias in.
    equal(vfs.list().join(','), 'authored-surface', 'fixture VFS lists the authored surface');
    const loaded = vfs.load('authored-surface');
    const mainRegion = loaded.regions.find((region) => region.id === 'main')!;
    equal(mainRegion.placements.length, 2, 'fixture VFS round-trips both main placements');
    mainRegion.placements.pop();
    equal(
      vfs.load('authored-surface').regions.find((region) => region.id === 'main')!.placements.length,
      2,
      'mutating a loaded copy does not corrupt the store',
    );
    throwsCode(() => vfs.load('no-such-surface'), 'UNKNOWN_SURFACE', 'unknown surface refused');
    logs.push('d2: fixture VFS persists in memory, deep-copies on save/load, refuses unknown ids');

    // ── P5-C: event wiring in the DOM ──
    const setSelect = (selector: string, value: string) => {
      const el = container.querySelector(selector) as HTMLSelectElement;
      const descriptor = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value');
      descriptor?.set?.call(el, value);
      const ChangeEvent = window.Event as unknown as new (type: string, opts?: { bubbles: boolean }) => Event;
      el.dispatchEvent(new ChangeEvent('change', { bubbles: true }));
    };
    const setTextarea = (selector: string, value: string) => {
      const el = container.querySelector(selector) as HTMLTextAreaElement;
      const descriptor = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
      descriptor?.set?.call(el, value);
      const InputEvent = window.Event as unknown as new (type: string, opts?: { bubbles: boolean }) => Event;
      el.dispatchEvent(new InputEvent('input', { bubbles: true }));
    };
    const click = (selector: string) => {
      (container.querySelector(selector) as HTMLElement).click();
    };

    ok(container.querySelector('[data-event-wiring]') !== null, 'wiring section renders');
    ok(container.querySelector('[data-compile-provenance]') !== null, 'provenance caption renders');
    ok(container.querySelector('[data-designir-editor]') !== null, 'DesignIR editor renders');

    // Connect WR board (StatusBoard → selection) to Gestalt (filter).
    flushSync(() => setSelect('[data-wire-from]', 'role-relic-wr-reducer-board'));
    flushSync(() => setSelect('[data-wire-to]', 'role-relic-gestalt-pressure-tables'));
    flushSync(() => click('[data-wire-connect]'));
    const edge = container.querySelector('[data-wire-edge]');
    ok(edge !== null, 'a valid edge renders');
    equal(
      edge!.getAttribute('data-wire-edge'),
      'edge-role-relic-wr-reducer-board:selection->role-relic-gestalt-pressure-tables:filter',
      'rendered edge id is the deterministic wire id',
    );
    equal(container.querySelector('[data-wire-error]'), null, 'no wiring error for a valid edge');

    // A self-edge is refused in-page.
    flushSync(() => setSelect('[data-wire-to]', 'role-relic-wr-reducer-board'));
    flushSync(() => click('[data-wire-connect]'));
    ok(container.querySelector('[data-wire-error]') !== null, 'a self-edge shows a wiring error');
    equal(container.querySelectorAll('[data-wire-edge]').length, 1, 'the refused self-edge adds nothing');

    // Restore target, then publish: exactly one attributable delivery.
    flushSync(() => setSelect('[data-wire-to]', 'role-relic-gestalt-pressure-tables'));
    flushSync(() => click('[data-wire-publish]'));
    const delivery = container.querySelector('[data-wire-delivery]');
    ok(delivery !== null, 'publish records a delivery');
    ok((delivery!.textContent ?? '').includes('type=selection'), 'delivery names the event type');
    ok((delivery!.textContent ?? '').includes('source=role-relic-wr-reducer-board'), 'delivery names the source role');
    logs.push('p5-c dom: validated edge renders, self-edge refused, publish delivers attributably');

    // ── P5-D: DesignIR JSON edit applies to the canvas ──
    const canonical = container.querySelector('[data-builder-designir]')!.textContent ?? '';
    const edited = JSON.parse(canonical) as {
      roles: Record<string, { capability: { id: string }; constraints: { layoutBias: string } }>;
    };
    edited.roles['role-relic-hierarchy-navigator'] = {
      capability: { id: 'EntityCollection' },
      constraints: { layoutBias: 'main' },
    };
    flushSync(() => setTextarea('[data-designir-editor]', JSON.stringify(edited, null, 2)));
    flushSync(() => click('[data-designir-apply]'));
    ok(
      container.querySelector('[data-placed-role="role-relic-hierarchy-navigator"]') !== null,
      'an applied roles edit places the new role on the canvas',
    );
    ok((container.querySelector('[data-ast-status]')?.textContent ?? '').includes('Applied'), 'apply reports success');
    ok(
      (container.querySelector('[data-compile-provenance]')?.textContent ?? '').includes('compiled authored-surface'),
      'provenance caption recompiles after the edit',
    );
    ok(container.querySelector('[data-wire-edge]') !== null, 'edges survive when their roles survive');

    // Invalid JSON is refused and the model is untouched.
    const placedBefore = container.querySelectorAll('[data-placed-role]').length;
    flushSync(() => setTextarea('[data-designir-editor]', '{ not json'));
    flushSync(() => click('[data-designir-apply]'));
    ok((container.querySelector('[data-ast-status]')?.textContent ?? '').includes('refused'), 'invalid JSON is refused with a status');
    equal(container.querySelectorAll('[data-placed-role]').length, placedBefore, 'a refused edit changes nothing');
    logs.push('p5-d dom: JSON edit applies to canvas + provenance recompiles; invalid JSON refused without mutation');

    // ── P5-E: ViewSpec JSON save/load in browser-local storage ──
    window.localStorage.clear();
    ok(container.querySelector('[data-mount-plan]') !== null, 'the compiled mount plan renders');
    ok(
      container.querySelector('[data-mount-status="complete"]') !== null,
      'the mount plan reports completeness',
    );
    ok(
      container.querySelectorAll('[data-widget-pin]').length > 0,
      'the mount plan lists every authored role pinned to a widget type',
    );
    ok(container.querySelector('[data-viewspec-json]') !== null, 'the compiled ViewSpec JSON renders');

    const placedBeforeSave = container.querySelectorAll('[data-placed-role]').length;
    flushSync(() => click('[data-viewspec-save]'));
    ok(
      (container.querySelector('[data-viewspec-status]')?.textContent ?? '').includes('Saved'),
      'save reports success in-page',
    );
    const storedRaw = window.localStorage.getItem(SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY);
    ok(storedRaw !== null, 'save writes to browser-local storage');
    const stored = JSON.parse(storedRaw!) as {
      designIR?: unknown;
      viewSpec?: { widgets?: unknown[]; layout?: { nodes?: unknown[] } };
    };
    ok(Array.isArray(stored.viewSpec?.widgets), 'the saved bundle carries the compiled ViewSpec JSON');
    ok(stored.designIR !== undefined, 'the saved bundle carries the authored DesignIR');

    // Mutate the canvas after the save; load must restore the saved surface.
    flushSync(() => click('[data-builder-region="main"]'));
    flushSync(() => click('[data-palette-entry="relic-scd4-document-inspector"]'));
    equal(
      container.querySelectorAll('[data-placed-role]').length,
      placedBeforeSave + 1,
      'a placement after the save changes the canvas',
    );
    flushSync(() => click('[data-viewspec-load]'));
    equal(
      container.querySelectorAll('[data-placed-role]').length,
      placedBeforeSave,
      'load restores the saved canvas from the saved DesignIR',
    );
    ok(
      (container.querySelector('[data-viewspec-status]')?.textContent ?? '').includes('Loaded'),
      'load reports success in-page',
    );

    // A saved ViewSpec that names an unregistered widget is refused, not mounted.
    const tampered = JSON.parse(storedRaw!) as { viewSpec: { widgets: Array<{ widget: { type: string } }> } };
    tampered.viewSpec.widgets[0]!.widget.type = 'NoSuchWidgetType';
    window.localStorage.setItem(SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY, JSON.stringify(tampered));
    const placedBeforeTamperedLoad = container.querySelectorAll('[data-placed-role]').length;
    flushSync(() => click('[data-viewspec-load]'));
    ok(
      (container.querySelector('[data-viewspec-status]')?.textContent ?? '').includes('refused'),
      'an incomplete saved ViewSpec is refused in-page',
    );
    equal(
      container.querySelectorAll('[data-placed-role]').length,
      placedBeforeTamperedLoad,
      'a refused load changes nothing',
    );
    logs.push(
      'p5-e dom: ViewSpec JSON saves and loads from browser-local storage; an incomplete saved mount is refused without mutation',
    );

    // ── P5-F: Mount as Full View through the public ViewSpecRuntime ──
    const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 60));
    const expectedMountedWidgets = container.querySelectorAll('[data-placed-role]').length;
    ok(expectedMountedWidgets > 0, 'there is a compiled surface to mount');
    flushSync(() => click('[data-mount-view-open]'));
    await settle();
    const fullView = container.querySelector('[data-mount-view]');
    ok(fullView !== null, 'mount as full view opens a full-view surface');
    equal(fullView!.getAttribute('role'), 'dialog', 'the full view is a dialog');
    equal((fullView as HTMLElement).style.margin, '0px', 'the fixed full view neutralizes parent spacing margins');
    equal(
      fullView!.querySelectorAll('.runtime-widget-container').length,
      expectedMountedWidgets,
      'the full view mounts one container per compiled widget',
    );
    ok(
      (fullView!.querySelector('[data-mount-view-status]')?.textContent ?? '').includes(
        `Mounted ${expectedMountedWidgets}/${expectedMountedWidgets}`,
      ),
      'the mount status reports every compiled widget mounted',
    );
    ok(
      (container.querySelector('[data-mount-plan]')?.textContent ?? '').includes(
        'relic-wr-reducer-board',
      ),
      'the compiled mount plan names the relic type the placement chose',
    );
    equal(
      fullView!.getAttribute('data-mount-view-binding'),
      'fixture',
      'the full view is marked as a fixture preview',
    );
    ok(fullView!.querySelector('.live-dot') === null, 'the full view carries no live indicator');
    const fullViewHeader = fullView!.querySelector('header')?.textContent ?? '';
    ok(
      fullViewHeader.includes('FIXTURE PREVIEW · MOUNTED VIEWSPEC'),
      'the full view header names the fixture preview',
    );
    ok(
      fullViewHeader.includes('ruled relics: defaultProps previews'),
      'the full view states ruled relics render from defaultProps',
    );
    ok(
      fullViewHeader.includes('generic widgets: runtime fixtures'),
      'the full view states generic widgets render from runtime fixtures',
    );
    ok(fullViewHeader.includes('no live feeds'), 'the full view states there are no live feeds');
    ok(
      !fullViewHeader.includes('generic runtime widgets'),
      'the stale generic runtime widgets label is gone',
    );
    ok(
      fullView!.querySelector('[data-feed-envelope], [data-feed-error]') === null,
      'the full view carries no feed provenance',
    );

    flushSync(() => click('[data-mount-view-exit]'));
    equal(container.querySelector('[data-mount-view]'), null, 'exit closes the full view');

    flushSync(() => click('[data-mount-view-open]'));
    await settle();
    equal(container.querySelectorAll('[data-mount-view]').length, 1, 'remount opens exactly one full view');
    equal(
      container.querySelectorAll('[data-mount-view] .runtime-widget-container').length,
      expectedMountedWidgets,
      'remount does not duplicate widgets (destroy ran on exit)',
    );
    flushSync(() => click('[data-mount-view-exit]'));
    equal(container.querySelector('[data-mount-view]'), null, 'the second exit closes cleanly');

    const detached = document.createElement('div');
    throwsCode(
      () =>
        mountBuilderSurfaceView(
          tampered.viewSpec as unknown as Parameters<typeof mountBuilderSurfaceView>[0],
          detached,
        ),
      'INCOMPLETE_MOUNT',
      'runtime mount refuses a spec with an unregistered widget type',
    );
    equal(detached.childElementCount, 0, 'a refused mount leaves the host container empty');
    logs.push(
      'p5-f dom: Mount as Full View mounts the verified ViewSpec, reports complete instantiation, tears down on exit, and remounts without duplication',
    );

    flushSync(() => {
      root.unmount();
    });
    container.remove();
  });

  // ── DOM: mounted-view wiring hydration, port routing and cleanup (item 2) ──
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
    let model = seedBuilderSurface();
    model = placeRelic(model, 'relic-wr-reducer-board', 'main', palette);
    model = placeRelic(model, 'relic-gestalt-pressure-tables', 'sidebar', palette);
    const spec = compileBuilderSurface(model).viewSpec;
    const edge: WireEdge = {
      fromRoleId: 'role-relic-wr-reducer-board',
      fromPort: 'selection',
      toRoleId: 'role-relic-gestalt-pressure-tables',
      toPort: 'filter',
    };
    const invalidEdge: WireEdge = { ...edge, fromPort: 'filter' };
    const customEvent = (detail: unknown): Event =>
      new (
        window as unknown as {
          CustomEvent: new (type: string, init: { detail: unknown; bubbles?: boolean }) => Event;
        }
      ).CustomEvent('widget-event', { detail, bubbles: true });
    const findWidgetElement = (host: HTMLElement, roleId: string) => {
      const widget = spec.widgets.find((candidate) => candidate.role === roleId);
      ok(widget !== undefined, `compiled widget exists for ${roleId}`);
      const element = Array.from(host.querySelectorAll('.runtime-widget-container')).find(
        (node) => node.getAttribute('data-widget-id') === widget!.id,
      ) as HTMLElement | undefined;
      ok(element !== undefined, `mounted widget element exists for ${roleId}`);
      return { widget: widget!, element: element! };
    };

    const emptyHost = document.createElement('div');
    document.body.appendChild(emptyHost);
    const emptyMounted = mountBuilderSurfaceView(spec, emptyHost);
    equal(emptyMounted.wiring.edges().length, 0, 'mount without edges returns fresh empty wiring');
    equal(emptyMounted.hydration.droppedEdges, 0, 'mount without edges reports zero drops');
    equal(emptyMounted.hydration.droppedEdgeIds.length, 0, 'mount without edges reports empty dropped ids');
    emptyMounted.destroy();
    equal(emptyHost.childElementCount, 0, 'mount without edges tears down cleanly');
    emptyHost.remove();

    const host = document.createElement('div');
    document.body.appendChild(host);
    const mounted = mountBuilderSurfaceView(spec, host, { edges: [edge, invalidEdge, edge] });
    equal(mounted.wiring.edges().length, 1, 'mount hydrates only the valid edge');
    ok(
      mounted.wiring.edges()[0]?.fromPort === 'selection' && mounted.wiring.edges()[0]?.toPort === 'filter',
      'hydrated edge keeps its validated ports',
    );
    equal(mounted.hydration.droppedEdges, 2, 'mount reports invalid and duplicate edges dropped');
    equal(
      mounted.hydration.droppedEdgeIds.join(','),
      [wireEdgeId(invalidEdge), wireEdgeId(edge)].join(','),
      'mount reports dropped edge ids in persisted order',
    );

    const received: Array<Record<string, unknown> | undefined> = [];
    const offInput = mounted.wiring.registerInput(edge.toRoleId, edge.toPort, (payload) => received.push(payload));
    const source = findWidgetElement(host, edge.fromRoleId);
    const payload = { id: 'mounted-1' };
    source.element.dispatchEvent(
      customEvent({ type: 'selection', payload, source: edge.fromRoleId }),
    );
    equal(received.length, 1, 'mounted widget-event routes to the registered target input');
    ok(received[0] === payload, 'mounted target input receives payload as-is');
    equal(mounted.wiring.deliveries().length, 1, 'mounted bridge records one delivery');
    equal(mounted.wiring.deliveries()[0]?.source, edge.fromRoleId, 'mounted delivery source is wired role');
    equal(mounted.wiring.deliveries()[0]?.eventType, 'selection', 'mounted delivery type matches fromPort');

    source.element.dispatchEvent(
      customEvent({ type: 'filter', payload: { wrongPort: true }, source: edge.fromRoleId }),
    );
    equal(received.length, 1, 'mounted wrong-port widget-event does not reach target input');
    equal(mounted.wiring.deliveries().length, 1, 'mounted wrong-port widget-event records nothing');
    source.element.dispatchEvent(
      customEvent({ type: 'selection', payload: { wrongSource: true }, source: 'role-other' }),
    );
    equal(received.length, 1, 'mounted mismatched detail.source is ignored');
    equal(mounted.wiring.deliveries().length, 1, 'mounted mismatched detail.source records nothing');

    const noSourcePayload = { id: 'mounted-2' };
    source.element.dispatchEvent(customEvent({ type: 'selection', payload: noSourcePayload }));
    equal(received.length, 2, 'mounted widget-event without detail.source routes by mapped role');
    ok(received[1] === noSourcePayload, 'mounted no-source payload is passed as-is');

    const sourceElement = source.element;
    mounted.destroy();
    mounted.destroy();
    equal(host.childElementCount, 0, 'mounted wiring destroy empties the host');
    equal(mounted.wiring.edges().length, 0, 'destroy removes hydrated edges');
    equal(mounted.wiring.publish(edge.fromRoleId, 'selection', { after: true }), 0, 'destroyed mount wiring delivers nothing');
    sourceElement.dispatchEvent(
      customEvent({ type: 'selection', payload: { afterDestroy: true }, source: edge.fromRoleId }),
    );
    equal(received.length, 2, 'destroy removes the DOM widget-event listener');
    offInput();
    offInput();
    host.remove();

    const remountHost = document.createElement('div');
    document.body.appendChild(remountHost);
    const remounted = mountBuilderSurfaceView(spec, remountHost, { edges: [edge] });
    const remountReceived: Array<Record<string, unknown> | undefined> = [];
    const offRemount = remounted.wiring.registerInput(edge.toRoleId, edge.toPort, (value) =>
      remountReceived.push(value),
    );
    const remountSource = findWidgetElement(remountHost, edge.fromRoleId);
    const remountPayload = { fresh: true };
    remountSource.element.dispatchEvent(
      customEvent({ type: 'selection', payload: remountPayload, source: edge.fromRoleId }),
    );
    equal(remountReceived.length, 1, 'remount delivers once with fresh wiring');
    equal(remounted.wiring.deliveries().length, 1, 'remount starts with fresh delivery history');
    ok(remountReceived[0] === remountPayload, 'remount target input receives payload as-is');
    offRemount();
    remounted.destroy();
    remountHost.remove();
    logs.push(
      'item2 mount: edges hydrate with drop report, widget-event bridges by role/port, destroy cleans listeners/wiring and remount does not duplicate',
    );
  });

  // ── DOM: builder full-view passes active edges and remounts on edge change ──
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);
    flushSync(() => root.render(createElement(SurfaceBuilder, {})));
    const wait = async () => {
      for (let tick = 0; tick < 3; tick += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    };
    const click = (selector: string) => {
      const node = container.querySelector(selector) as HTMLElement | null;
      ok(node !== null, `expected ${selector} to exist`);
      node!.click();
    };
    const setSelect = (selector: string, value: string) => {
      const node = container.querySelector(selector) as HTMLSelectElement | null;
      ok(node !== null, `expected ${selector} to exist`);
      const descriptor = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value');
      descriptor?.set?.call(node, value);
      node!.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
    };
    const mountStatus = () =>
      container.querySelector('[data-mount-view-status]')?.textContent ?? '';

    flushSync(() => click('[data-builder-region="main"]'));
    flushSync(() => click('[data-palette-entry="relic-wr-reducer-board"]'));
    flushSync(() => click('[data-builder-region="sidebar"]'));
    flushSync(() => click('[data-palette-entry="relic-gestalt-pressure-tables"]'));
    flushSync(() => setSelect('[data-wire-from]', 'role-relic-wr-reducer-board'));
    flushSync(() => setSelect('[data-wire-to]', 'role-relic-gestalt-pressure-tables'));
    flushSync(() => click('[data-wire-connect]'));
    await wait();
    equal(container.querySelectorAll('[data-wire-edge]').length, 1, 'builder has one active edge before mount');

    flushSync(() => click('[data-mount-view-open]'));
    await new Promise<void>((resolve) => setTimeout(resolve, 60));
    ok(
      mountStatus().includes('Wiring: 1 edge(s) active.'),
      'builder full-view mount receives active edges',
    );
    flushSync(() => click(`[data-wire-remove]`));
    await new Promise<void>((resolve) => setTimeout(resolve, 60));
    ok(
      mountStatus().includes('Wiring: 0 edge(s) active.'),
      'builder full-view remounts with updated active edges while open',
    );
    equal(
      container.querySelectorAll('[data-mount-view]').length,
      1,
      'edge edit while open leaves exactly one mounted full view',
    );
    flushSync(() => click('[data-mount-view-exit]'));
    equal(container.querySelector('[data-mount-view]'), null, 'builder full view exits cleanly after wiring remount');
    flushSync(() => root.unmount());
    container.remove();
    window.localStorage.clear();
    logs.push('item2 builder: full-view mount passes active edges and remounts when edges change while open');
  });

  // ── DOM: per-surface event wiring across session surfaces ──
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
    const storage = window.localStorage;
    const edgeA =
      'edge-role-relic-wr-reducer-board:selection->role-relic-gestalt-pressure-tables:filter';
    const edgeB =
      'edge-role-relic-hierarchy-navigator:selection->role-relic-gestalt-pressure-tables:filter';

    const tick = async () => {
      for (let i = 0; i < 3; i += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    };
    const click = (selector: string) => {
      const node = document.querySelector(selector) as HTMLElement | null;
      ok(node !== null, `expected ${selector} to exist`);
      node!.click();
    };
    const setSelect = (selector: string, value: string) => {
      const node = document.querySelector(selector) as HTMLSelectElement | null;
      ok(node !== null, `expected ${selector} to exist`);
      const descriptor = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value');
      descriptor?.set?.call(node, value);
      node!.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
    };
    const type = (selector: string, value: string) => {
      const node = document.querySelector(selector) as HTMLInputElement | null;
      ok(node !== null, `expected ${selector} to exist`);
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
      setter.call(node, value);
      node!.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    };
    const setTextarea = (selector: string, value: string) => {
      const node = document.querySelector(selector) as HTMLTextAreaElement | null;
      ok(node !== null, `expected ${selector} to exist`);
      const descriptor = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
      descriptor?.set?.call(node, value);
      node!.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    };
    const connectEdge = (fromRole: string, toRole: string) => {
      flushSync(() => setSelect('[data-wire-from]', fromRole));
      flushSync(() => setSelect('[data-wire-to]', toRole));
      flushSync(() => click('[data-wire-connect]'));
    };
    const edgeIds = () =>
      Array.from(document.querySelectorAll('[data-wire-edge]')).map(
        (node) => node.getAttribute('data-wire-edge') ?? '',
      );
    const deliveries = () =>
      Array.from(document.querySelectorAll('[data-wire-delivery]')).map(
        (node) => node.textContent ?? '',
      );
    const activeSession = () =>
      document
        .querySelector('[data-surface-session-active="true"]')
        ?.getAttribute('data-surface-session-open') ?? '';
    const sessionDirty = (key: string) =>
      document
        .querySelector(`[data-surface-session-open="${key}"]`)
        ?.getAttribute('data-surface-session-dirty') ?? '';

    const seedLibrary = () => {
      storage.clear();
      let beta = seedBuilderSurface();
      beta = placeRelic(beta, 'relic-hierarchy-navigator', 'main', palette);
      beta = placeRelic(beta, 'relic-gestalt-pressure-tables', 'sidebar', palette);
      let alpha = seedBuilderSurface();
      alpha = placeRelic(alpha, 'relic-wr-reducer-board', 'main', palette);
      alpha = placeRelic(alpha, 'relic-gestalt-pressure-tables', 'sidebar', palette);
      saveSurfaceToLibrary(storage, 'Beta Board', beta, '2026-12-16T03:00:00.000Z');
      saveSurfaceToLibrary(storage, 'Alpha Board', alpha, '2026-12-16T03:01:00.000Z');
    };
    const mount = async (onEmitDesignIR?: (designIR: unknown) => void) => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container as unknown as Element);
      flushSync(() =>
        root.render(
          onEmitDesignIR
            ? createElement(SurfaceBuilder, { onEmitDesignIR })
            : createElement(SurfaceBuilder, {}),
        ),
      );
      await tick();
      return { root, container };
    };

    // Switch A→B→A keeps A's edge; B's edit prunes only B's wiring.
    {
      seedLibrary();
      const { root, container } = await mount();
      equal(activeSession(), 'library:alpha-board', 'wiring: Alpha restores as active');
      connectEdge('role-relic-wr-reducer-board', 'role-relic-gestalt-pressure-tables');
      equal(edgeIds().join(','), edgeA, 'wiring: Alpha has its edge');
      flushSync(() => click('[data-wire-publish]'));
      equal(deliveries().length, 1, 'wiring: Alpha publishes one delivery');
      ok(deliveries()[0]!.includes('source=role-relic-wr-reducer-board'), 'wiring: Alpha delivery source');

      flushSync(() => click('[data-library-open="beta-board"]'));
      await tick();
      equal(edgeIds().length, 0, 'wiring: Beta starts with no edges');
      equal(deliveries().length, 0, 'wiring: Beta starts with no deliveries');
      connectEdge('role-relic-hierarchy-navigator', 'role-relic-gestalt-pressure-tables');
      equal(edgeIds().join(','), edgeB, 'wiring: Beta has its own edge');
      flushSync(() => click('[data-wire-publish]'));
      equal(deliveries().length, 1, 'wiring: Beta publishes one delivery');
      ok(deliveries()[0]!.includes('source=role-relic-hierarchy-navigator'), 'wiring: Beta delivery source');

      flushSync(() => click('[data-surface-session-open="library:alpha-board"]'));
      await tick();
      equal(edgeIds().join(','), edgeA, 'wiring: switch back restores Alpha edge only');
      equal(deliveries().length, 1, 'wiring: switch back keeps Alpha delivery only');
      ok(deliveries()[0]!.includes('source=role-relic-wr-reducer-board'), 'wiring: Alpha delivery history retained');

      flushSync(() => click('[data-surface-session-open="library:beta-board"]'));
      await tick();
      equal(edgeIds().join(','), edgeB, 'wiring: Beta restores its own edge');
      const emitted = JSON.parse(
        document.querySelector('[data-builder-designir]')?.textContent ?? '{}',
      ) as {
        roles: Record<string, { capability: { id: string }; constraints: { layoutBias: string } }>;
        layoutTree: unknown;
      };
      const onlyGestalt = {
        ...emitted,
        roles: {
          'role-relic-gestalt-pressure-tables': emitted.roles['role-relic-gestalt-pressure-tables']!,
        },
      };
      flushSync(() => setTextarea('[data-designir-editor]', JSON.stringify(onlyGestalt, null, 2)));
      flushSync(() => click('[data-designir-apply]'));
      ok(
        (document.querySelector('[data-ast-status]')?.textContent ?? '').includes('1 edge(s) pruned'),
        'wiring: Beta edit reports only its own pruned edge',
      );
      equal(edgeIds().length, 0, 'wiring: Beta edit prunes Beta edge');

      flushSync(() => click('[data-surface-session-open="library:alpha-board"]'));
      await tick();
      equal(edgeIds().join(','), edgeA, 'wiring: Alpha edge survives Beta JSON edit');
      equal(deliveries().length, 1, 'wiring: Alpha deliveries survive Beta JSON edit');
      flushSync(() => root.unmount());
      container.remove();
      storage.clear();
    }

    // A DesignIR capability edit that invalidates an active port prunes only
    // that edge and reports the drop truthfully.
    {
      seedLibrary();
      const emitted: unknown[] = [];
      const { root, container } = await mount((ir) => emitted.push(ir));
      connectEdge('role-relic-wr-reducer-board', 'role-relic-gestalt-pressure-tables');
      equal(edgeIds().join(','), edgeA, 'wiring: capability-edit starts with Alpha edge');
      flushSync(() => click('[data-wire-publish]'));
      equal(deliveries().length, 1, 'wiring: capability-edit edge delivers before edit');

      const emittedDocument = JSON.parse(
        document.querySelector('[data-builder-designir]')?.textContent ?? '{}',
      ) as {
        roles: Record<string, { capability: { id: string }; constraints: { layoutBias: string } }>;
        layoutTree: unknown;
      };
      const portChanged = JSON.parse(JSON.stringify(emittedDocument)) as {
        roles: Record<string, { capability: { id: string }; constraints: { layoutBias: string } }>;
        layoutTree: unknown;
      };
      portChanged.roles['role-relic-gestalt-pressure-tables']!.capability.id = 'MetricSeries';
      const emittedBefore = emitted.length;
      flushSync(() => setTextarea('[data-designir-editor]', JSON.stringify(portChanged, null, 2)));
      flushSync(() => click('[data-designir-apply]'));
      const status = document.querySelector('[data-ast-status]')?.textContent ?? '';
      ok(status.includes('Applied.'), 'wiring: capability edit applies cleanly');
      ok(status.includes('1 edge(s) pruned'), 'wiring: capability edit reports pruned edge');
      ok(!status.includes('removed roles'), 'wiring: capability edit does not claim removed roles');
      equal(edgeIds().length, 0, 'wiring: capability edit prunes edge with unresolved port');
      equal(emitted.length, emittedBefore + 1, 'wiring: capability edit emits the next DesignIR');
      const nextRoles =
        (emitted[emitted.length - 1] as { roles?: Record<string, { capability?: { id?: string } }> })
          .roles ?? {};
      equal(
        nextRoles['role-relic-gestalt-pressure-tables']?.capability?.id,
        'MetricSeries',
        'wiring: emitted DesignIR carries the edited capability',
      );
      const deliveriesBefore = deliveries().length;
      flushSync(() => click('[data-wire-publish]'));
      equal(
        deliveries().length,
        deliveriesBefore,
        'wiring: port-pruned edge causes no further delivery after capability edit',
      );
      flushSync(() => root.unmount());
      container.remove();
      storage.clear();
    }

    // Duplicate and Save as new carry active edges, matching library Duplicate;
    // deliveries are transient runtime history and are never copied.
    {
      seedLibrary();
      const { root, container } = await mount();
      equal(activeSession(), 'library:alpha-board', 'wiring: duplicate scenario starts on Alpha');
      connectEdge('role-relic-wr-reducer-board', 'role-relic-gestalt-pressure-tables');
      equal(edgeIds().join(','), edgeA, 'wiring: Alpha edge exists before duplicate');
      equal(sessionDirty('library:alpha-board'), 'true', 'wiring: connecting marks Alpha dirty');

      flushSync(() => click('[data-surface-session-duplicate]'));
      const draftButton = document.querySelector('[data-surface-session-kind="draft"]') as HTMLElement | null;
      ok(draftButton !== null, 'wiring: duplicate draft exists');
      const draftKey = draftButton!.getAttribute('data-surface-session-open') ?? '';
      flushSync(() => draftButton!.click());
      await tick();
      equal(edgeIds().join(','), edgeA, 'wiring: session duplicate carries the active edge');
      equal(deliveries().length, 0, 'wiring: session duplicate starts with fresh deliveries');
      equal(sessionDirty(draftKey), 'true', 'wiring: session duplicate starts dirty');

      flushSync(() => type('[data-library-name]', 'Gamma Board'));
      flushSync(() => click('[data-library-save]'));
      await tick();
      equal(
        document.querySelectorAll('[data-surface-session-kind="draft"]').length,
        0,
        'wiring: Save as new drops the active draft',
      );
      ok(activeSession().startsWith('library:'), 'wiring: Save as new activates the new library key');
      equal(edgeIds().join(','), edgeA, 'wiring: Save as new carries the active edge');
      equal(deliveries().length, 0, 'wiring: Save as new does not copy deliveries');
      equal(sessionDirty('library:gamma-board'), 'false', 'wiring: Save as new starts clean');
      equal(
        findLibrarySurface(storage, 'gamma-board').bundle.edges?.[0]?.fromPort,
        'selection',
        'wiring: Save as new stores the active edge in the new bundle',
      );
      flushSync(() => click('[data-surface-session-open="library:alpha-board"]'));
      await tick();
      equal(edgeIds().join(','), edgeA, 'wiring: original Alpha retains its edge');
      flushSync(() => root.unmount());
      container.remove();
      storage.clear();
    }

    // Delete active Alpha drops Alpha wiring; Beta wiring survives in its session entry.
    {
      seedLibrary();
      const { root, container } = await mount();
      connectEdge('role-relic-wr-reducer-board', 'role-relic-gestalt-pressure-tables');
      flushSync(() => click('[data-library-open="beta-board"]'));
      await tick();
      connectEdge('role-relic-hierarchy-navigator', 'role-relic-gestalt-pressure-tables');
      flushSync(() => click('[data-surface-session-open="library:alpha-board"]'));
      await tick();
      flushSync(() => click('[data-library-delete="alpha-board"]'));
      await tick();
      equal(edgeIds().length, 0, 'wiring: deleting active Alpha resets to seed wiring');
      flushSync(() => click('[data-surface-session-open="library:beta-board"]'));
      await tick();
      equal(edgeIds().join(','), edgeB, 'wiring: Beta edge survives deletion of active Alpha');
      flushSync(() => root.unmount());
      container.remove();
      storage.clear();
    }

    // Delete non-active Beta drops only Beta wiring; active Alpha is untouched.
    {
      seedLibrary();
      const { root, container } = await mount();
      connectEdge('role-relic-wr-reducer-board', 'role-relic-gestalt-pressure-tables');
      flushSync(() => click('[data-library-open="beta-board"]'));
      await tick();
      connectEdge('role-relic-hierarchy-navigator', 'role-relic-gestalt-pressure-tables');
      flushSync(() => click('[data-surface-session-open="library:alpha-board"]'));
      await tick();
      flushSync(() => click('[data-library-delete="beta-board"]'));
      await tick();
      equal(activeSession(), 'library:alpha-board', 'wiring: deleting non-active Beta keeps Alpha active');
      equal(edgeIds().join(','), edgeA, 'wiring: Alpha edge survives deletion of non-active Beta');
      equal(
        document.querySelector('[data-surface-session-open="library:beta-board"]'),
        null,
        'wiring: deleted Beta leaves the session',
      );
      flushSync(() => root.unmount());
      container.remove();
      storage.clear();
    }

    // Failed switch to a library entry deleted from storage removes the entry
    // and disposes its wiring; a later re-open of the same id starts empty.
    {
      seedLibrary();
      const { root, container } = await mount();
      equal(activeSession(), 'library:alpha-board', 'orphan: Alpha restores as active');
      connectEdge('role-relic-wr-reducer-board', 'role-relic-gestalt-pressure-tables');
      flushSync(() => click('[data-wire-publish]'));
      equal(edgeIds().join(','), edgeA, 'orphan: Alpha has its edge');
      equal(deliveries().length, 1, 'orphan: Alpha has its delivery');

      flushSync(() => click('[data-library-open="beta-board"]'));
      await tick();
      equal(activeSession(), 'library:beta-board', 'orphan: Beta opens');
      connectEdge('role-relic-hierarchy-navigator', 'role-relic-gestalt-pressure-tables');
      equal(edgeIds().join(','), edgeB, 'orphan: Beta has its own edge');
      flushSync(() => click('[data-wire-publish]'));
      equal(deliveries().length, 1, 'orphan: Beta has its own delivery');
      ok(deliveries()[0]!.includes('source=role-relic-hierarchy-navigator'), 'orphan: Beta delivery source');

      flushSync(() => click('[data-surface-session-open="library:alpha-board"]'));
      await tick();
      equal(activeSession(), 'library:alpha-board', 'orphan: Alpha active before failed switch');
      equal(edgeIds().join(','), edgeA, 'orphan: Alpha edge before failed switch');
      equal(deliveries().length, 1, 'orphan: Alpha delivery before failed switch');

      const savedBeta = findLibrarySurface(storage, 'beta-board');
      deleteLibrarySurface(storage, 'beta-board');
      flushSync(() => click('[data-surface-session-open="library:beta-board"]'));
      await tick();

      equal(activeSession(), 'library:alpha-board', 'orphan: failed switch keeps Alpha active');
      equal(edgeIds().join(','), edgeA, 'orphan: failed switch keeps Alpha edge');
      equal(deliveries().length, 1, 'orphan: failed switch keeps Alpha delivery');
      ok(
        deliveries()[0]!.includes('source=role-relic-wr-reducer-board'),
        'orphan: failed switch keeps Alpha delivery source',
      );
      equal(
        document.querySelector('[data-surface-session-open="library:beta-board"]'),
        null,
        'orphan: failed switch removes Beta from the session',
      );
      ok(
        document.querySelector('[data-surface-session-open="library:alpha-board"]') !== null,
        'orphan: failed switch preserves other session entries',
      );
      equal(
        document.querySelector('[data-library-status]')?.textContent,
        'The active surface has been deleted from the library.',
        'orphan: failed switch uses the exact status message',
      );

      const library = readSurfaceLibrary(storage);
      writeSurfaceLibrary(storage, {
        ...library,
        entries: [...library.entries, savedBeta],
      });
      flushSync(() => type('[data-library-name]', 'Gamma Board'));
      flushSync(() => click('[data-library-save]'));
      await tick();
      ok(
        document.querySelector('[data-library-open="beta-board"]') !== null,
        'orphan: restored Beta is listed after library refresh',
      );
      flushSync(() => click('[data-library-open="beta-board"]'));
      await tick();
      equal(activeSession(), 'library:beta-board', 'orphan: restored Beta reopens');
      equal(edgeIds().length, 0, 'orphan: reopened Beta starts with fresh empty wiring');
      equal(deliveries().length, 0, 'orphan: reopened Beta has no stale deliveries');

      flushSync(() => root.unmount());
      container.remove();
      storage.clear();
    }

    // Failed open of a missing library entry with no session entry keeps the
    // active surface and clears the stale library row.
    {
      seedLibrary();
      const { root, container } = await mount();
      equal(activeSession(), 'library:alpha-board', 'open-cleanup: Alpha restores as active');
      connectEdge('role-relic-wr-reducer-board', 'role-relic-gestalt-pressure-tables');
      flushSync(() => click('[data-wire-publish]'));
      equal(edgeIds().join(','), edgeA, 'open-cleanup: Alpha has its edge before failed open');
      equal(deliveries().length, 1, 'open-cleanup: Alpha has its delivery before failed open');
      equal(
        document.querySelector('[data-surface-session-open="library:beta-board"]'),
        null,
        'open-cleanup: Beta is not in session before open',
      );
      ok(
        document.querySelector('[data-library-open="beta-board"]') !== null,
        'open-cleanup: stale library list still shows Beta',
      );
      deleteLibrarySurface(storage, 'beta-board');
      flushSync(() => click('[data-library-open="beta-board"]'));
      await tick();
      equal(
        activeSession(),
        'library:alpha-board',
        'open-cleanup: fresh failed open keeps Alpha active',
      );
      equal(edgeIds().join(','), edgeA, 'open-cleanup: fresh failed open keeps Alpha edge');
      equal(deliveries().length, 1, 'open-cleanup: fresh failed open keeps Alpha delivery');
      equal(
        document.querySelector('[data-surface-session-open="library:beta-board"]'),
        null,
        'open-cleanup: fresh failed open creates no Beta session entry',
      );
      equal(
        document.querySelector('[data-library-open="beta-board"]'),
        null,
        'open-cleanup: fresh failed open refreshes the stale library row',
      );
      equal(
        document.querySelector('[data-library-status]')?.textContent,
        'Library load refused: [SurfaceLibrary] no surface "beta-board" in the library',
        'open-cleanup: fresh failed open keeps the load error status',
      );
      flushSync(() => root.unmount());
      container.remove();
      storage.clear();
    }

    // Failed open of a non-active stale session entry removes it and disposes
    // its wiring; a restored same-id entry reopens with fresh empty wiring.
    {
      seedLibrary();
      const { root, container } = await mount();
      equal(
        activeSession(),
        'library:alpha-board',
        'open-cleanup: non-active scenario starts on Alpha',
      );
      connectEdge('role-relic-wr-reducer-board', 'role-relic-gestalt-pressure-tables');
      flushSync(() => click('[data-wire-publish]'));
      equal(edgeIds().join(','), edgeA, 'open-cleanup: Alpha has edgeA');
      equal(deliveries().length, 1, 'open-cleanup: Alpha has one delivery');

      flushSync(() => click('[data-library-open="beta-board"]'));
      await tick();
      equal(activeSession(), 'library:beta-board', 'open-cleanup: Beta opens');
      connectEdge('role-relic-hierarchy-navigator', 'role-relic-gestalt-pressure-tables');
      flushSync(() => click('[data-wire-publish]'));
      equal(edgeIds().join(','), edgeB, 'open-cleanup: Beta has edgeB');
      equal(deliveries().length, 1, 'open-cleanup: Beta has one delivery');

      flushSync(() => click('[data-surface-session-open="library:alpha-board"]'));
      await tick();
      equal(
        activeSession(),
        'library:alpha-board',
        'open-cleanup: Alpha active before stale open',
      );
      equal(edgeIds().join(','), edgeA, 'open-cleanup: Alpha edge before stale open');
      equal(deliveries().length, 1, 'open-cleanup: Alpha delivery before stale open');
      ok(
        deliveries()[0]!.includes('source=role-relic-wr-reducer-board'),
        'open-cleanup: Alpha delivery source before stale open',
      );
      ok(
        document.querySelector('[data-surface-session-open="library:beta-board"]') !== null,
        'open-cleanup: non-active Beta session entry exists before stale open',
      );

      const savedBeta = findLibrarySurface(storage, 'beta-board');
      deleteLibrarySurface(storage, 'beta-board');
      flushSync(() => click('[data-library-open="beta-board"]'));
      await tick();

      equal(activeSession(), 'library:alpha-board', 'open-cleanup: stale open keeps Alpha active');
      equal(edgeIds().join(','), edgeA, 'open-cleanup: stale open keeps Alpha edge');
      equal(deliveries().length, 1, 'open-cleanup: stale open keeps Alpha delivery');
      ok(
        deliveries()[0]!.includes('source=role-relic-wr-reducer-board'),
        'open-cleanup: stale open keeps Alpha delivery source',
      );
      equal(
        document.querySelector('[data-surface-session-open="library:beta-board"]'),
        null,
        'open-cleanup: stale open removes Beta from the session',
      );
      ok(
        document.querySelector('[data-surface-session-open="library:alpha-board"]') !== null,
        'open-cleanup: stale open preserves other session entries',
      );
      equal(
        document.querySelector('[data-library-open="beta-board"]'),
        null,
        'open-cleanup: stale open refreshes the stale library row',
      );
      equal(
        document.querySelector('[data-library-status]')?.textContent,
        'Library load refused: [SurfaceLibrary] no surface "beta-board" in the library',
        'open-cleanup: stale non-active open keeps the load error status',
      );

      const library = readSurfaceLibrary(storage);
      writeSurfaceLibrary(storage, {
        ...library,
        entries: [...library.entries, savedBeta],
      });
      flushSync(() => type('[data-library-name]', 'Gamma Board'));
      flushSync(() => click('[data-library-save]'));
      await tick();
      ok(
        document.querySelector('[data-library-open="beta-board"]') !== null,
        'open-cleanup: restored Beta is listed after library refresh',
      );
      flushSync(() => click('[data-library-open="beta-board"]'));
      await tick();
      equal(activeSession(), 'library:beta-board', 'open-cleanup: restored Beta reopens');
      equal(
        edgeIds().length,
        0,
        'open-cleanup: reopened Beta starts with fresh empty wiring',
      );
      equal(deliveries().length, 0, 'open-cleanup: reopened Beta has no stale deliveries');
      flushSync(() => root.unmount());
      container.remove();
      storage.clear();
    }

    // Failed open of the active stale entry removes it, disposes wiring, and
    // resets the canvas to the seed while preserving other session entries.
    {
      seedLibrary();
      const { root, container } = await mount();
      equal(
        activeSession(),
        'library:alpha-board',
        'open-cleanup: active scenario starts on Alpha',
      );
      flushSync(() => click('[data-library-open="beta-board"]'));
      await tick();
      equal(
        activeSession(),
        'library:beta-board',
        'open-cleanup: Beta opens before switching back',
      );
      flushSync(() => click('[data-surface-session-open="library:alpha-board"]'));
      await tick();
      equal(
        activeSession(),
        'library:alpha-board',
        'open-cleanup: Alpha active before active stale open',
      );
      connectEdge('role-relic-wr-reducer-board', 'role-relic-gestalt-pressure-tables');
      flushSync(() => click('[data-wire-publish]'));
      equal(edgeIds().join(','), edgeA, 'open-cleanup: active Alpha has edgeA');
      equal(deliveries().length, 1, 'open-cleanup: active Alpha has one delivery');

      deleteLibrarySurface(storage, 'alpha-board');
      flushSync(() => click('[data-library-open="alpha-board"]'));
      await tick();

      equal(activeSession(), '', 'open-cleanup: active stale open resets active key to null');
      equal(
        edgeIds().length,
        0,
        'open-cleanup: active stale open shows seeded canvas with no edges',
      );
      equal(
        deliveries().length,
        0,
        'open-cleanup: active stale open shows seeded canvas with no deliveries',
      );
      equal(
        document.querySelector('[data-library-active]')?.textContent?.trim(),
        'active: none',
        'open-cleanup: active stale open clears the active library id',
      );
      equal(
        document.querySelector('[data-surface-session-open="library:alpha-board"]'),
        null,
        'open-cleanup: active stale open removes Alpha from the session',
      );
      ok(
        document.querySelector('[data-surface-session-open="library:beta-board"]') !== null,
        'open-cleanup: active stale open preserves other session entries',
      );
      equal(
        document.querySelector('[data-library-open="alpha-board"]'),
        null,
        'open-cleanup: active stale open refreshes the stale library row',
      );
      equal(
        document.querySelector('[data-library-status]')?.textContent,
        'The active surface has been deleted from the library.',
        'open-cleanup: active stale open uses the exact deletion status',
      );
      flushSync(() => root.unmount());
      container.remove();
      storage.clear();
    }

    // A same-cycle switch + commit lands the new model on the newly active entry.
    {
      seedLibrary();
      let loaded = seedBuilderSurface();
      loaded = placeRelic(loaded, 'relic-scd4-document-inspector', 'main', palette);
      saveBuilderViewSpec(loaded, storage, '2026-12-16T03:02:00.000Z');
      const { root, container } = await mount();
      equal(activeSession(), 'library:alpha-board', 'commit-key: starts on Alpha');
      equal(
        document.querySelectorAll('[data-placed-role]').length,
        2,
        'commit-key: Alpha starts with two placements',
      );
      // Switch to Beta and load the saved ViewSpec in one batch. commitActiveModel
      // must write to the newly active Beta entry, not the stale Alpha state.
      flushSync(() => {
        click('[data-library-open="beta-board"]');
        click('[data-viewspec-load]');
      });
      await tick();
      equal(activeSession(), 'library:beta-board', 'commit-key: Beta becomes active');
      const sessionDirty = (key: string) =>
        document
          .querySelector(`[data-surface-session-open="${key}"]`)
          ?.getAttribute('data-surface-session-dirty') ?? '';
      equal(sessionDirty('library:beta-board'), 'true', 'commit-key: Beta is dirty after load commit');
      equal(sessionDirty('library:alpha-board'), 'false', 'commit-key: Alpha stays clean');
      equal(
        document.querySelectorAll('[data-placed-role]').length,
        1,
        'commit-key: loaded model is active',
      );
      flushSync(() => click('[data-surface-session-open="library:alpha-board"]'));
      await tick();
      equal(
        document.querySelectorAll('[data-placed-role]').length,
        2,
        'commit-key: Alpha keeps its own model',
      );
      flushSync(() => click('[data-surface-session-open="library:beta-board"]'));
      await tick();
      equal(
        document.querySelectorAll('[data-placed-role]').length,
        1,
        'commit-key: Beta keeps the committed loaded model',
      );
      flushSync(() => root.unmount());
      container.remove();
      storage.clear();
    }

    // Save changes stores active edges; add/remove dirty state, async-free
    // save behavior, transient publish semantics, and remount hydration.
    {
      seedLibrary();
      const first = await mount();
      equal(activeSession(), 'library:alpha-board', 'persist: Alpha starts active');
      equal(sessionDirty('library:alpha-board'), 'false', 'persist: Alpha starts clean');
      connectEdge('role-relic-wr-reducer-board', 'role-relic-gestalt-pressure-tables');
      equal(sessionDirty('library:alpha-board'), 'true', 'persist: Connect marks Alpha dirty');
      flushSync(() => click('[data-library-save-edits]'));
      await tick();
      const stored = findLibrarySurface(storage, 'alpha-board');
      equal(stored.bundle.edges?.length ?? 0, 1, 'persist: Save changes stores the active edge');
      equal(
        stored.bundle.edges?.[0]?.fromRoleId,
        'role-relic-wr-reducer-board',
        'persist: stored edge names its source role',
      );
      equal(sessionDirty('library:alpha-board'), 'false', 'persist: Save changes clears Alpha dirty');

      flushSync(() => click(`[data-wire-remove="${edgeA}"]`));
      equal(edgeIds().length, 0, 'persist: Remove disconnects the active edge');
      equal(sessionDirty('library:alpha-board'), 'true', 'persist: Remove marks Alpha dirty');
      flushSync(() => click('[data-library-save-edits]'));
      await tick();
      equal(
        findLibrarySurface(storage, 'alpha-board').bundle.edges?.length ?? 0,
        0,
        'persist: Save changes persists the removed edge',
      );
      equal(sessionDirty('library:alpha-board'), 'false', 'persist: saving the removal clears Alpha dirty');

      connectEdge('role-relic-wr-reducer-board', 'role-relic-gestalt-pressure-tables');
      equal(sessionDirty('library:alpha-board'), 'true', 'persist: reconnecting marks Alpha dirty');
      flushSync(() => click('[data-library-save-edits]'));
      await tick();
      equal(
        findLibrarySurface(storage, 'alpha-board').bundle.edges?.length ?? 0,
        1,
        'persist: Save changes stores the reconnected edge',
      );
      equal(sessionDirty('library:alpha-board'), 'false', 'persist: saving the reconnect clears Alpha dirty');
      flushSync(() => first.root.unmount());
      first.container.remove();

      const reloaded = await mount();
      equal(activeSession(), 'library:alpha-board', 'persist: Alpha is restored on remount');
      equal(edgeIds().join(','), edgeA, 'persist: remount hydrates the saved edge');
      flushSync(() => setSelect('[data-wire-from]', 'role-relic-wr-reducer-board'));
      flushSync(() => click('[data-wire-publish]'));
      equal(deliveries().length, 1, 'persist: the hydrated edge publishes after remount');
      equal(sessionDirty('library:alpha-board'), 'false', 'persist: publish is transient and keeps Alpha clean');
      flushSync(() => reloaded.root.unmount());
      reloaded.container.remove();
      storage.clear();
    }

    // Save ViewSpec JSON stores edges; Load saved ViewSpec hydrates them.
    {
      seedLibrary();
      const { root, container } = await mount();
      connectEdge('role-relic-wr-reducer-board', 'role-relic-gestalt-pressure-tables');
      equal(edgeIds().join(','), edgeA, 'viewspec persist: Alpha has its edge');
      flushSync(() => click('[data-viewspec-save]'));
      flushSync(() => click('[data-library-open="beta-board"]'));
      await tick();
      equal(edgeIds().length, 0, 'viewspec persist: Beta starts with no edges');
      flushSync(() => click('[data-viewspec-load]'));
      await tick();
      equal(edgeIds().join(','), edgeA, 'viewspec persist: Load saved ViewSpec hydrates its edge');
      equal(
        document.querySelectorAll('[data-placed-role]').length,
        2,
        'viewspec persist: loaded model carries both roles',
      );
      flushSync(() => click('[data-wire-publish]'));
      equal(deliveries().length, 1, 'viewspec persist: the hydrated edge publishes');
      flushSync(() => root.unmount());
      container.remove();
      storage.clear();
    }

    logs.push(
      'per-surface wiring dom: switch isolation, edit pruning, duplicate/save-as-new edge carry and dirty state, edge removal, delete cleanup, LIBRARY_NOT_FOUND switch cleanup, openLibrarySurface LIBRARY_NOT_FOUND stale cleanup, same-cycle switch+commit active key, persisted edges across save/remount and ViewSpec save/load',
    );
  });

  // ── Neon-03: real source click through SurfaceBuilder's mounted full view. ──
  // The suite above stubs the relics for React-free conformance; swap in the
  // real relic registrations for this final block, then restore the stubs.
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const { clearHostWidgets } = await import('../core/hostWidgetSeam');
    const { registerRelicWidgets } = await import('../core/relicWidgets');
    clearHostWidgets();
    registerRelicWidgets();
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    flushSync(() => root.render(createElement(SurfaceBuilder, {})));
    const wait = async () => {
      for (let tick = 0; tick < 12; tick += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    };
    await wait();
    const click = (selector: string) => {
      const node = container.querySelector(selector) as HTMLElement | null;
      ok(node !== null, `expected ${selector} to exist`);
      node!.click();
    };
    const setSelect = (selector: string, value: string) => {
      const node = container.querySelector(selector) as HTMLSelectElement | null;
      ok(node !== null, `expected ${selector} to exist`);
      const descriptor = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value');
      descriptor?.set?.call(node, value);
      node!.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
    };

    // Place two compatible reducers (same output/input contract) in main.
    flushSync(() => click('[data-builder-region="main"]'));
    flushSync(() => click('[data-palette-entry="relic-wr-reducer-board"]'));
    flushSync(() => click('[data-palette-entry="relic-wr-reducer-board"]'));
    await wait();
    const placedRoles = Array.from(container.querySelectorAll('[data-placed-role]')).map((node) =>
      node.getAttribute('data-placed-role'),
    );
    equal(
      placedRoles.join(','),
      'role-relic-wr-reducer-board,role-relic-wr-reducer-board-2',
      'two reducer roles are placed for the wired UI check',
    );
    flushSync(() => setSelect('[data-wire-from]', 'role-relic-wr-reducer-board'));
    flushSync(() => setSelect('[data-wire-to]', 'role-relic-wr-reducer-board-2'));
    flushSync(() => click('[data-wire-connect]'));
    await wait();
    equal(container.querySelectorAll('[data-wire-edge]').length, 1, 'builder connects one selection edge');

    flushSync(() => click('[data-mount-view-open]'));
    await new Promise<void>((resolve) => setTimeout(resolve, 80));
    await wait();
    const mountStatus = container.querySelector('[data-mount-view-status]')?.textContent ?? '';
    ok(mountStatus.includes('Wiring: 1 edge(s) active.'), 'mounted full view receives the active edge');
    const widgets = Array.from(
      container.querySelectorAll('[data-mount-view-container] .runtime-widget-container'),
    ) as HTMLElement[];
    const source = widgets.find(
      (widget) => widget.getAttribute('data-widget-id') === 'widget-role-relic-wr-reducer-board',
    );
    const target = widgets.find(
      (widget) => widget.getAttribute('data-widget-id') === 'widget-role-relic-wr-reducer-board-2',
    );
    ok(source !== undefined, 'mounted source reducer exists');
    ok(target !== undefined, 'mounted target reducer exists');
    const clickSourceRequest = () => {
      const row = source!.querySelector('[data-request-id="wr-3"]') as HTMLButtonElement | null;
      ok(row !== null, 'mounted source request row exists');
      flushSync(() => row!.click());
    };

    clickSourceRequest();
    await wait();
    equal(
      target!.querySelector('[data-relic="WorkRequestReducerBoard"]')?.getAttribute('data-selection'),
      'wr-3',
      'mounted UI source click emits widget-event and target selection reacts',
    );
    equal(
      target!.querySelector('[data-request-id="wr-3"]')?.getAttribute('data-selected'),
      'true',
      'mounted UI target marks the wired request row selected',
    );
    clickSourceRequest();
    await wait();
    equal(
      target!.querySelector('[data-relic="WorkRequestReducerBoard"]')?.getAttribute('data-selection'),
      'none',
      'mounted UI second click emits null and clears the target selection',
    );
    flushSync(() => click('[data-mount-view-exit]'));
    flushSync(() => root.unmount());
    container.remove();
    clearHostWidgets();
    registerRelicStubs();
    logs.push(
      'neon-03 mounted ui: real source click in SurfaceBuilder full view emits widget-event, wired target reacts, toggle clears; target DOM verified',
    );
  });

  // ── Neon-04: lazy viewspec tab renders the extracted builder panels. ──
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const storage = window.localStorage;
    storage.clear();
    const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
    const lazyModel = placeRelic(seedBuilderSurface(), 'relic-wr-reducer-board', 'main', palette);
    saveSurfaceToLibrary(storage as unknown as Parameters<typeof saveSurfaceToLibrary>[0], 'Lazy Board', lazyModel);
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    const { SurfaceRecomposedView } = await import('../SurfaceRecomposedView');
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    flushSync(() => root.render(createElement(SurfaceRecomposedView, { activeTab: 'viewspec' })));
    for (let tick = 0; tick < 50; tick += 1) {
      if (container.querySelector('[data-surface-builder]') !== null) break;
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    }
    ok(container.querySelector('[data-surface-builder]') !== null, 'lazy viewspec tab renders SurfaceBuilder after Suspense');
    ok(container.querySelector('[data-surface-session]') !== null, 'extracted session panel keeps its marker');
    ok(container.querySelector('[data-surface-library]') !== null, 'extracted library panel keeps its marker');
    ok(container.querySelector('[data-library-list]') !== null, 'extracted library list keeps its marker');
    ok(container.querySelector('[data-library-entry="lazy-board"]') !== null, 'extracted library entry keeps its marker');
    flushSync(() => root.unmount());
    container.remove();
    storage.clear();
    logs.push('neon-04 lazy viewspec: SurfaceRecomposedView lazy-loads SurfaceBuilder; session and library panel markers intact');
  });

  // ── Neon-05: per-region grid-split builder control ──
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const storage = window.localStorage;
    storage.clear();
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    const vfs = createFixtureVfs();
    const emitted: unknown[] = [];
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    flushSync(() => {
      root.render(
        createElement(SurfaceBuilder, {
          vfs,
          onEmitDesignIR: (ir: unknown) => emitted.push(ir),
        }),
      );
    });
    const click = (selector: string) => {
      const node = container.querySelector(selector) as HTMLElement | null;
      ok(node !== null, `expected ${selector} to exist`);
      node!.click();
    };
    const splitReadout = (regionId: string) =>
      container
        .querySelector(`[data-builder-region="${regionId}"] [data-region-split]`)
        ?.textContent?.trim() ?? '';
    const designIR = () =>
      JSON.parse(container.querySelector('[data-builder-designir]')!.textContent ?? '{}') as {
        layoutTree?: {
          regions: Array<{
            id: string;
            split?: { axis: string; fractions: number[] };
          }>;
        };
      };
    const regionSplit = (regionId: string) =>
      designIR().layoutTree?.regions.find((region) => region.id === regionId)?.split;

    equal(splitReadout('main'), 'split: none', 'main starts unsplit');
    equal(splitReadout('sidebar'), 'split: none', 'sidebar starts unsplit');

    flushSync(() => click('[data-builder-region="main"] [data-split-columns]'));
    equal(splitReadout('main'), 'split: columns 1/2, 1/2', 'columns split readout updates');
    equal(regionSplit('main')?.axis, 'columns', 'emitted layoutTree carries columns split');
    equal(regionSplit('main')?.fractions.join(','), '0.5,0.5', 'emitted layoutTree carries preset fractions');
    equal(emitted.length, 1, 'split emits DesignIR');
    const mainColumnsGrid = container.querySelector(
      '[data-builder-region="main"] [data-region-grid]',
    ) as HTMLElement | null;
    ok(mainColumnsGrid !== null, 'columns split establishes a preview grid track container');
    equal(mainColumnsGrid!.style.display, 'grid', 'preview columns split sets display:grid');
    equal(
      mainColumnsGrid!.style.gridTemplateColumns,
      '0.5fr 0.5fr',
      'preview columns split maps authored fractions to fr tracks',
    );
    equal(mainColumnsGrid!.style.gridTemplateRows, '', 'columns split sets no row tracks');
    equal(mainColumnsGrid!.style.gap, '8px', 'preview split uses the shared track gap');
    ok(
      container.querySelector('[data-builder-region="main"] [data-region-empty="true"]') !== null,
      'empty split region keeps its visible drop-target marker',
    );
    equal(
      container.querySelector('[data-builder-region="main"]')?.getAttribute('data-active'),
      'false',
      'split button does not change the selected drop target',
    );
    equal(
      vfs.load('authored-surface').regions.find((region) => region.id === 'main')?.split?.axis,
      'columns',
      'VFS persists the split',
    );

    flushSync(() => click('[data-builder-region="main"] [data-split-rows]'));
    equal(splitReadout('main'), 'split: rows 1/2, 1/2', 'rows split replaces columns');
    equal(regionSplit('main')?.axis, 'rows', 'emitted layoutTree carries rows split');
    equal(emitted.length, 2, 'split change emits DesignIR');
    const mainRowsGrid = container.querySelector(
      '[data-builder-region="main"] [data-region-grid]',
    ) as HTMLElement | null;
    ok(mainRowsGrid !== null, 'rows split establishes a preview grid track container');
    equal(mainRowsGrid!.style.display, 'grid', 'preview rows split sets display:grid');
    equal(
      mainRowsGrid!.style.gridTemplateRows,
      '0.5fr 0.5fr',
      'preview rows split maps authored fractions to fr tracks',
    );
    equal(mainRowsGrid!.style.gridTemplateColumns, '', 'rows split sets no column tracks');

    flushSync(() => click('[data-builder-region="main"] [data-split-clear]'));
    equal(splitReadout('main'), 'split: none', 'clear split readout resets');
    equal(regionSplit('main'), undefined, 'emitted layoutTree has no split after clear');
    equal(emitted.length, 3, 'clear emits DesignIR');
    equal(
      vfs.load('authored-surface').regions.find((region) => region.id === 'main')?.split,
      undefined,
      'VFS clears the split',
    );
    equal(
      container.querySelector('[data-builder-region="main"] [data-region-grid]'),
      null,
      'clear split removes the preview grid track container',
    );

    flushSync(() => click('[data-builder-region="sidebar"]'));
    equal(
      container.querySelector('[data-builder-region="sidebar"]')?.getAttribute('data-active'),
      'true',
      'region click still selects the drop target',
    );
    flushSync(() => click('[data-builder-region="sidebar"] [data-split-columns]'));
    equal(
      container.querySelector('[data-builder-region="sidebar"]')?.getAttribute('data-active'),
      'true',
      'split button preserves the active drop target',
    );
    equal(splitReadout('sidebar'), 'split: columns 1/2, 1/2', 'sidebar split readout updates');

    flushSync(() => click('[data-palette-entry="relic-wr-reducer-board"]'));
    ok(
      container.querySelector(
        '[data-builder-region="sidebar"] [data-placed-role="role-relic-wr-reducer-board"]',
      ) !== null,
      'placement still works in a split region',
    );
    equal(regionSplit('sidebar')?.axis, 'columns', 'placement preserves the region split');
    const sidebarGrid = container.querySelector(
      '[data-builder-region="sidebar"] [data-region-grid]',
    ) as HTMLElement | null;
    ok(sidebarGrid !== null, 'split region with placement keeps a preview grid container');
    equal(sidebarGrid!.style.display, 'grid', 'sidebar preview grid uses display:grid');
    equal(
      sidebarGrid!.style.gridTemplateColumns,
      '0.5fr 0.5fr',
      'sidebar preview grid keeps authored columns',
    );
    equal(
      sidebarGrid!.querySelectorAll('[data-placed-role]').length,
      1,
      'placed role renders as a grid cell in the preview grid',
    );

    flushSync(() => click('[data-palette-entry="relic-gestalt-pressure-tables"]'));
    const sidebarCells = Array.from(
      container.querySelectorAll(
        '[data-builder-region="sidebar"] [data-region-grid] > [data-placed-role]',
      ),
    ).map((cell) => cell.getAttribute('data-placed-role'));
    equal(
      sidebarCells.join(','),
      'role-relic-wr-reducer-board,role-relic-gestalt-pressure-tables',
      'preview grid cells keep authored placement order',
    );

    const splitModel = vfs.load('authored-surface');
    const savedSplitBundle = saveBuilderViewSpec(splitModel, storage);
    const reloadedSplit = loadBuilderViewSpec(storage, splitModel);
    equal(
      reloadedSplit.model.regions.find((region) => region.id === 'sidebar')?.split?.axis,
      'columns',
      'saved ViewSpec layoutTree round-trips the split',
    );
    equal(
      JSON.stringify(reloadedSplit.bundle.viewSpec),
      JSON.stringify(savedSplitBundle.viewSpec),
      'saved ViewSpec drift comparison stays identical',
    );
    const librarySaved = saveSurfaceToLibrary(storage, 'Split Board', splitModel);
    const libraryRestored = switchLibrarySurface(storage, librarySaved.entry.id, splitModel);
    equal(
      libraryRestored.model.regions.find((region) => region.id === 'sidebar')?.split?.axis,
      'columns',
      'library save/load preserves the split',
    );

    const splitCompiled = compileBuilderSurface(splitModel);
    const gridHost = document.createElement('div');
    document.body.appendChild(gridHost);
    const gridMounted = mountBuilderSurfaceView(splitCompiled.viewSpec, gridHost, {
      layoutModel: splitModel,
    });
    for (const kind of ['main', 'sidebar', 'header', 'footer', 'overlay']) {
      ok(
        gridHost.querySelector(`.runtime-region-${kind}`) !== null,
        `mounted split view keeps runtime-region-${kind}`,
      );
    }
    const mountedSidebar = gridHost.querySelector('.runtime-region-sidebar') as HTMLElement | null;
    const mountedMain = gridHost.querySelector('.runtime-region-main') as HTMLElement | null;
    ok(mountedSidebar !== null && mountedMain !== null, 'mounted split regions exist');
    equal(mountedSidebar!.style.display, 'grid', 'mounted split region renders display:grid');
    equal(
      mountedSidebar!.style.gridTemplateColumns,
      '0.5fr 0.5fr',
      'mounted split region maps authored fractions to grid columns',
    );
    equal(mountedSidebar!.style.gridTemplateRows, '', 'columns split sets no rows on mounted region');
    ok(mountedMain!.style.display !== 'grid', 'unsplit mounted region is not a grid');
    equal(mountedMain!.style.gridTemplateColumns, '', 'unsplit mounted region has no grid columns');
    equal(mountedMain!.style.gridTemplateRows, '', 'unsplit mounted region has no grid rows');
    gridMounted.destroy();
    equal(gridHost.childElementCount, 0, 'destroying the split mount empties its host');

    const rowsSplitModel = withGridSplit(splitModel, 'main', {
      axis: 'rows',
      fractions: [0.5, 0.5],
    });
    const rowsHost = document.createElement('div');
    document.body.appendChild(rowsHost);
    const rowsMounted = mountBuilderSurfaceView(compileBuilderSurface(rowsSplitModel).viewSpec, rowsHost, {
      layoutModel: rowsSplitModel,
    });
    const mountedRowsMain = rowsHost.querySelector('.runtime-region-main') as HTMLElement | null;
    ok(mountedRowsMain !== null, 'mounted rows split region exists');
    equal(mountedRowsMain!.style.display, 'grid', 'mounted empty rows split region renders display:grid');
    equal(mountedRowsMain!.style.gridTemplateRows, '0.5fr 0.5fr', 'mounted rows split maps authored fractions');
    equal(mountedRowsMain!.style.gridTemplateColumns, '', 'rows split sets no columns on mounted region');
    rowsMounted.destroy();
    rowsHost.remove();
    gridHost.remove();

    const unsplitModel = withoutGridSplit(splitModel, 'sidebar');
    const fallbackHost = document.createElement('div');
    document.body.appendChild(fallbackHost);
    const fallbackMounted = mountBuilderSurfaceView(
      compileBuilderSurface(unsplitModel).viewSpec,
      fallbackHost,
      { layoutModel: unsplitModel },
    );
    const fallbackSidebar = fallbackHost.querySelector('.runtime-region-sidebar') as HTMLElement | null;
    ok(fallbackSidebar !== null, 'mounted unsplit region exists');
    equal(fallbackSidebar!.style.display, 'block', 'mounted unsplit non-empty region keeps block fallback');
    equal(fallbackSidebar!.style.gridTemplateColumns, '', 'mounted unsplit region has no grid columns');
    equal(fallbackSidebar!.style.gridTemplateRows, '', 'mounted unsplit region has no grid rows');
    fallbackMounted.destroy();
    fallbackHost.remove();

    flushSync(() => root.unmount());
    container.remove();
    storage.clear();
    logs.push(
      'neon-05 dom: per-region columns/rows/clear split controls render CSS grid in preview and mounted view, update readout/DesignIR/VFS without changing drop target; splits round-trip saved ViewSpec and library; clear restores fallback',
    );
  });

  return { allPassed: true, logs };
}
