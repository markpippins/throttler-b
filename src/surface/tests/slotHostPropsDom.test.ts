/**
 * SlotHost renderer occupancy in a real DOM (Neon review item 5).
 *
 * Proves the React half of the imperative renderer contract:
 *  - `SlotHost` passes `occupant.widget.props` into `RendererSlotBridge` on mount;
 *  - a later occupant prop change calls `bridge.update` and reaches the mounted
 *    renderer without remounting the canvas;
 *  - the slot's epistemic token is preserved across prop updates;
 *  - identical updates are no-ops, explicit token props override, and unmounting
 *    or replacing the occupant disposes the bridge.
 */

import { createElement } from 'react';
import { Window } from 'happy-dom';

import {
  RendererAdapterRegistry,
  type ImperativeRenderer,
  type ResolvedSlot,
  type WidgetInstance,
} from '@nexus/projection-core';
import { SlotHost } from '../components/SlotHost';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

const DOM_GLOBALS = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'Element',
  'Node',
  'Event',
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

async function settle(): Promise<void> {
  await Promise.resolve();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function rendererSlot(
  props: Record<string, unknown>,
  options: { envelope?: 'live' | 'degraded'; occupantId?: string } = {},
): ResolvedSlot {
  const occupantId = options.occupantId ?? 'occ-diagram';
  const occupant = {
    id: occupantId,
    contract: {},
    widget: {
      id: 'DiagramSurfaceCanvas2d',
      type: 'DiagramSurfaceCanvas2d',
      props,
      contract: 'InspectorPanel',
    },
    renderer: { adapterId: 'probe-canvas2d', kind: 'canvas2d' },
  } as unknown as WidgetInstance;
  return {
    slotId: 'diagram',
    descriptor: {
      id: 'diagram',
      kind: 'renderer',
      rendererKind: 'canvas2d',
      required: true,
    },
    occupants: [occupant],
    status: 'filled',
    effectiveEnvelope: options.envelope ?? 'live',
  } as unknown as ResolvedSlot;
}

export async function runSlotHostPropsDomConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];

  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');

    const mounts: Array<{ container: unknown; props: Record<string, unknown> }> = [];
    const updates: Array<Record<string, unknown>> = [];
    const tokens: string[] = [];
    let disposes = 0;

    const registry = new RendererAdapterRegistry();
    registry.register({
      id: 'probe-canvas2d',
      kind: 'canvas2d',
      mount(container, props): ImperativeRenderer {
        mounts.push({ container, props: { ...props } });
        return {
          update(next) {
            updates.push({ ...next });
          },
          dispose() {
            disposes += 1;
          },
        };
      },
      applyStateToken(token) {
        tokens.push(token);
      },
    });

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const render = (slot: ResolvedSlot): void => {
      flushSync(() => {
        root.render(
          createElement(SlotHost, {
            hostWidgetId: 'host-diagram',
            slots: [slot],
            rendererRegistry: registry,
          }),
        );
      });
    };

    try {
      render(rendererSlot({ label: 'first', keep: 'yes' }));
      await settle();
      equal(mounts.length, 1, 'mounts the renderer occupant once');
      equal(mounts[0]?.props.label, 'first', 'mount receives occupant.widget.props');
      equal(mounts[0]?.props.keep, 'yes', 'mount receives every occupant prop');
      equal(mounts[0]?.props.stateToken, 'live', 'mount carries the slot token');
      ok(tokens.includes('live'), 'slot token is applied to the adapter');
      equal(
        container.querySelector('[data-renderer-wired="true"]') !== null,
        true,
        'SlotHost wires the renderer mount node',
      );

      render(rendererSlot({ label: 'second', extra: 123 }));
      await settle();
      equal(mounts.length, 1, 'prop change updates the bridge instead of remounting');
      equal(updates.length, 1, 'prop change forwards one update');
      equal(updates[0]?.label, 'second', 'update carries the changed prop');
      equal(updates[0]?.extra, 123, 'update carries the new prop');
      equal(updates[0]?.keep, undefined, 'update clears omitted earlier props');
      equal(updates[0]?.stateToken, 'live', 'update preserves the slot token');

      render(rendererSlot({ label: 'second', extra: 123 }));
      await settle();
      equal(updates.length, 1, 'identical occupant props are a no-op');

      render(rendererSlot({ label: 'third', stateToken: 'degraded' }));
      await settle();
      equal(updates.length, 2, 'explicit token prop forwards an update');
      equal(updates[1]?.stateToken, 'degraded', 'explicit stateToken overrides the preserved token');
      equal(updates[1]?.label, 'third', 'explicit token update includes the new label');

      render(rendererSlot({ label: 'replacement' }, { occupantId: 'occ-diagram-2' }));
      await settle();
      equal(disposes, 1, 'replacing the occupant disposes the previous bridge');
      equal(mounts.length, 2, 'replacement occupant mounts a new renderer');
      equal(mounts[1]?.props.label, 'replacement', 'replacement mount receives its own props');
      equal(mounts[1]?.props.stateToken, 'live', 'replacement mount carries the slot token');

      flushSync(() => root.unmount());
      await settle();
      equal(disposes, 2, 'unmounting disposes the active bridge');
      logs.push('slot-host props: mount/update/token/remount/unmount verified in DOM');
    } finally {
      flushSync(() => root.unmount());
      container.remove();
    }
  });

  return { allPassed: true, logs };
}

