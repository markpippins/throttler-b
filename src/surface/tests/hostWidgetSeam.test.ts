/**
 * Host widget-implementation seam (Phase 5, option A) — host-side conformance.
 *
 * Proves the seam is real rather than a silent no-op:
 *  - a spec naming a host widget is refused (`INCOMPLETE_MOUNT`) before the
 *    host registers it, and mounts/renders after;
 *  - the mount path really carries the host registry (a spec naming a host
 *    widget mounts through `mountBuilderSurfaceView`, with a default widget
 *    alongside it in the same view);
 *  - clearing the registrations refuses the spec again, so the wiring — not
 *    a fixture — is what makes it mount;
 *  - the seam refuses empty ids, default-type shadowing and duplicates.
 */

import { Window } from 'happy-dom';

import {
  assertMountableViewSpec,
  buildBuilderPalette,
  compileBuilderSurface,
  isRegisteredWidgetType,
  placeRelic,
  registeredWidgetTypes,
  seedBuilderSurface,
  SurfaceBuilderError,
} from '../core/surfaceBuilderModel';
import { withRelicStubs } from './relicStubs';
import {
  clearHostWidgets,
  createHostWidgetRegistry,
  HostWidgetSeamError,
  hostWidgetIds,
  isHostRegisteredWidgetType,
  registerHostWidget,
} from '../core/hostWidgetSeam';
import { mountBuilderSurfaceView } from '../core/surfaceMountHost';
import { widgetAbsorptionService } from '../widgetAbsorption';

const HOST_WIDGET_TYPE = 'HostProbeWidget';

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

function expectSeamError(fn: () => unknown, code: string, message: string): void {
  try {
    fn();
  } catch (error) {
    ok(
      error instanceof HostWidgetSeamError,
      `${message}: expected HostWidgetSeamError, got ${String(error)}`,
    );
    equal((error as HostWidgetSeamError).code, code, `${message}: error code`);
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

/**
 * A compiled spec built from pinned (capability-only) placements, so this suite
 * exercises the seam rather than the relic ids. Deleting `widgetType` is exactly
 * what a surface saved before that field existed carries.
 */
function pinnedWidgetSpec(relicIds: string[]): ReturnType<typeof compileBuilderSurface>['viewSpec'] {
  const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
  let model = seedBuilderSurface();
  for (const relicId of relicIds) model = placeRelic(model, relicId, 'main', palette);
  const pinned = JSON.parse(JSON.stringify(model)) as typeof model;
  for (const region of pinned.regions) {
    for (const placement of region.placements) delete (placement as { widgetType?: string }).widgetType;
  }
  return compileBuilderSurface(pinned).viewSpec;
}

/** A compiled, completeness-verified spec whose first widget names the host type. */
function hostWidgetSpec(): ReturnType<typeof compileBuilderSurface>['viewSpec'] {
  const spec = JSON.parse(
    JSON.stringify(pinnedWidgetSpec(['relic-wr-reducer-board', 'relic-hierarchy-navigator'])),
  ) as ReturnType<typeof compileBuilderSurface>['viewSpec'];
  spec.widgets[0]!.widget.type = HOST_WIDGET_TYPE;
  return spec;
}

export async function runHostWidgetSeamConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];
  clearHostWidgets();

  try {
    // ── Before registration: the spec is refused, never half-mounted. ──
    {
      const spec = hostWidgetSpec();
      ok(!isRegisteredWidgetType(HOST_WIDGET_TYPE), 'an unregistered host type is not mountable');
      throwsCode(
        () => assertMountableViewSpec(spec),
        'INCOMPLETE_MOUNT',
        'a spec naming an unregistered host widget refuses the mount gate',
      );
      logs.push('seam: before registration the spec naming the host widget is refused');
    }

    // ── Refusals: the seam fails loudly, never silently no-ops. ──
    {
      expectSeamError(
        () => registerHostWidget({ id: '  ', render: () => {} }),
        'INVALID_HOST_WIDGET',
        'an empty host widget id is refused',
      );
      expectSeamError(
        () => registerHostWidget({ id: HOST_WIDGET_TYPE, render: undefined as never }),
        'INVALID_HOST_WIDGET',
        'a host widget without a render function is refused',
      );
      expectSeamError(
        () => registerHostWidget({ id: 'DataTable', render: () => {} }),
        'SHADOWS_DEFAULT_WIDGET',
        'a host widget cannot shadow a core default',
      );
      logs.push('seam: empty id, missing render and default shadowing are all refused');
    }

    // ── Registration: the host vocabulary and registry gain the widget. ──
    const registration = registerHostWidget({
      id: HOST_WIDGET_TYPE,
      render: (props, container) => {
        container.innerHTML = `<div class="host-probe">HOST PROBE WIDGET: ${JSON.stringify(
          props.data,
        )}</div>`;
      },
      events: ['click', 'hover'],
    });
    equal(registration.events?.join(','), 'click,hover', 'the registration keeps its declared events');
    expectSeamError(
      () => registerHostWidget({ id: HOST_WIDGET_TYPE, render: () => {} }),
      'DUPLICATE_HOST_WIDGET',
      'a duplicate host registration is refused',
    );
    ok(hostWidgetIds().includes(HOST_WIDGET_TYPE), 'the seam lists the host registration');
    ok(
      isHostRegisteredWidgetType(HOST_WIDGET_TYPE),
      'the host type is part of the mountable vocabulary',
    );
    ok(
      registeredWidgetTypes().includes(HOST_WIDGET_TYPE),
      'the completeness vocabulary includes the host type',
    );
    ok(
      createHostWidgetRegistry().get(HOST_WIDGET_TYPE) !== undefined,
      'the host registry resolves the host widget',
    );
    ok(
      createHostWidgetRegistry().get('DataTable') !== undefined,
      'the host registry still carries the core defaults',
    );
    logs.push('seam: registration is listed, mountable, and resolvable through the host registry');

    // ── DOM: the host widget mounts and renders beside a default widget. ──
    await withDom(async (window) => {
      const document = window.document as unknown as Document;
      const spec = hostWidgetSpec();

      const host = document.createElement('div');
      document.body.appendChild(host);
      const mounted = mountBuilderSurfaceView(spec, host);
      equal(mounted.widgetCount, 2, 'both widgets mount (host + default)');
      equal(
        host.querySelectorAll('.runtime-widget-container').length,
        2,
        'one container per compiled widget',
      );
      ok(
        (host.textContent ?? '').includes('HOST PROBE WIDGET:'),
        'the host-registered widget renders its own markup',
      );
      ok(
        (host.textContent ?? '').includes('Data Table:'),
        'the default widget still renders in the same view',
      );
      ok(host.querySelector('.host-probe') !== null, 'the host render target is present');
      mounted.destroy();
      equal(host.childElementCount, 0, 'destroy empties the host container');

      // ── Negative control: unwire the seam and the same spec is refused. ──
      clearHostWidgets();
      const detached = document.createElement('div');
      throwsCode(
        () => mountBuilderSurfaceView(spec, detached),
        'INCOMPLETE_MOUNT',
        'with the seam unwired the host widget spec is refused again',
      );
      equal(detached.childElementCount, 0, 'a refused mount leaves the container empty');
      logs.push(
        'seam dom: host widget mounts and renders beside a default; clearing the seam refuses the same spec',
      );

      // ── Regression: a pinned (no named type) spec still mounts unchanged. ──
      const plainSpec = pinnedWidgetSpec(['relic-hierarchy-navigator']);
      const plainHost = document.createElement('div');
      document.body.appendChild(plainHost);
      const plainMounted = mountBuilderSurfaceView(plainSpec, plainHost);
      ok(
        (plainHost.textContent ?? '').includes('Data Table:'),
        'a default-only spec still mounts its default widget',
      );
      plainMounted.destroy();
      logs.push('seam dom: the default mount path is unchanged');
    });
  } finally {
    clearHostWidgets();
  }

  return { allPassed: true, logs };
}
