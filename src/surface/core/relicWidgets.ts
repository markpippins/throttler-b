/**
 * RelicWidgetRegistrations — Phase 5 slice P5-I (backlog #1), host-side.
 *
 * The five ruled palette relics are real React components driven by
 * `AbsorbedWidget.render` / `defaultProps`. Until this slice the runtime
 * mounted instead only the core's generic renderers (`Data Table: …`),
 * because nothing registered the relic components as widget implementations.
 *
 * This module registers each relic through the host seam (`hostWidgetSeam`)
 * using exactly the component the absorption registry already carries — no
 * new relic types, no restyling. A spec that names a relic id
 * (`relic-wr-reducer-board`, …) then mounts the actual relic through the real
 * mount path.
 *
 * Decisions held from P5-H:
 * - registration is host-only; the canonical core pair is untouched;
 * - the P5-E pin table and authored-output behaviour stay default-only, so
 *   authored surfaces never select a relic implicitly — a relic mounts only
 *   when a spec names its id;
 * - `registerRelicWidgets` is idempotent, so bootstrap and tests can call it
 *   without duplicating registrations.
 *
 * React roots are tracked per mount container because the runtime clears the
 * container rather than calling `WidgetImplementation.destroy`; the mount
 * host calls `disposeRelicWidgets` before tearing a view down.
 */

import React from 'react';
import { createRoot, type Root } from 'react-dom/client';

import { widgetAbsorptionService } from '../widgetAbsorption';
import { hostWidgetIds, registerHostWidget, registerHostWidgetTeardown } from './hostWidgetSeam';
import { BUILDER_PALETTE_RELIC_IDS } from './surfaceBuilderModel';

/** The five ruled relics, in authored order — the exact set the palette holds. */
export const RELIC_WIDGET_IDS: readonly string[] = BUILDER_PALETTE_RELIC_IDS;

const roots = new Map<HTMLElement, Root>();
const latestProps = new Map<HTMLElement, Record<string, unknown>>();

/** React roots need explicit teardown; the mount path invokes this via the seam. */
registerHostWidgetTeardown((container) => disposeRelicWidgets(container));

function rootFor(container: HTMLElement): Root {
  const existing = roots.get(container);
  if (existing) return existing;
  const root = createRoot(container);
  roots.set(container, root);
  return root;
}

/**
 * Dispatches the mounted widget's outgoing `widget-event` on the host
 * container. The mount host listens on this element, resolves the source role
 * from the widget id, and publishes onto the wiring bus; `detail.source` is
 * left absent so the mount host attributes it by role. Prefer the container's
 * own window constructor so browser and happy-dom DOM tests use one realm.
 */
function dispatchWidgetEvent(
  container: HTMLElement,
  type: string,
  payload: Record<string, unknown>,
): void {
  const view = container.ownerDocument?.defaultView;
  const CustomEventCtor = view?.CustomEvent ?? globalThis.CustomEvent;
  if (typeof CustomEventCtor !== 'function') return;
  container.dispatchEvent(
    new CustomEventCtor('widget-event', { detail: { type, payload }, bubbles: true }),
  );
}

/**
 * Keeps the selection/document relics controllable when they receive
 * prop-driven updates or the operator clicks a row/tab, and emits the relic's
 * declared output port (`selection` or `navigate`) as a DOM `widget-event`.
 * A caller-supplied change callback is preserved and invoked alongside the
 * emission; it never suppresses production event emission.
 */
function bindRelicInteractions(
  relicId: string,
  props: Record<string, unknown>,
  rerender: (patch: Record<string, unknown>) => void,
  container: HTMLElement,
): Record<string, unknown> {
  if (relicId === 'relic-scd4-document-inspector') {
    return {
      ...props,
      onTabChange: (activeTabId: unknown) => {
        dispatchWidgetEvent(container, 'navigate', { activeTabId });
        if (typeof props.onTabChange === 'function') {
          (props.onTabChange as (id: unknown) => void)(activeTabId);
        }
        rerender({ activeTabId });
      },
    };
  }
  if (
    relicId === 'relic-hierarchy-navigator' ||
    relicId === 'relic-wr-reducer-board' ||
    relicId === 'relic-gestalt-pressure-tables' ||
    relicId === 'relic-aggregate-platform-visualizer'
  ) {
    return {
      ...props,
      onSelectionChange: (selection: unknown) => {
        dispatchWidgetEvent(container, 'selection', { selection });
        if (typeof props.onSelectionChange === 'function') {
          (props.onSelectionChange as (value: unknown) => void)(selection);
        }
        rerender({ selection });
      },
    };
  }
  return props;
}

/**
 * Registers the relic components as host widget implementations. Returns the
 * ids registered by this call (empty when already registered). Throws if a
 * palette relic is missing from the absorption registry, so a broken wiring
 * cannot pass silently.
 */
export function registerRelicWidgets(): string[] {
  const registered: string[] = [];
  const alreadyRegistered = new Set(hostWidgetIds());

  for (const relicId of RELIC_WIDGET_IDS) {
    if (alreadyRegistered.has(relicId)) continue;
    const widget = widgetAbsorptionService.getWidgetById(relicId);
    if (!widget) {
      throw new Error(
        `[RelicWidgets] palette relic "${relicId}" is not in the absorption registry`,
      );
    }
    const defaultProps = widget.defaultProps ?? {};
    const draw = (props: Record<string, unknown>, container: HTMLElement): void => {
      const root = rootFor(container);
      const merged = { ...defaultProps, ...props };
      const rerender = (patch: Record<string, unknown>): void => {
        const current = latestProps.get(container) ?? props;
        const next = { ...current, ...patch };
        latestProps.set(container, next);
        draw(next, container);
      };
      const element = React.createElement(
        'div',
        {
          'data-relic-binding': 'fixture',
          'data-relic-preview': 'true',
        } as React.HTMLAttributes<HTMLDivElement>,
        React.createElement(
          'div',
          { className: 'mb-1 flex justify-end' },
          React.createElement(
            'span',
            {
              'data-relic-preview-badge': 'true',
              title:
                'Rendered from deterministic defaultProps; no live feed is bound in this host-mounted preview.',
              className:
                'rounded border border-border/60 bg-muted/40 px-1.5 py-0.2 font-mono text-[10px] text-muted-foreground',
            } as React.HTMLAttributes<HTMLSpanElement>,
            'fixture preview',
          ),
        ),
        widget.render(bindRelicInteractions(relicId, merged, rerender, container)),
      );
      // SurfaceBuilder mounts inside a React passive effect; React defers a
      // flushSync from there, so schedule a normal render on this root.
      root.render(element);
    };
    registerHostWidget({
      id: relicId,
      render: (props, container) => {
        latestProps.set(container, { ...props });
        draw(props, container);
      },
      update: (props, container) => {
        latestProps.set(container, { ...props });
        draw(props, container);
      },
      destroy: (container) => disposeRelicWidgets(container),
      events: ['click', 'select'],
    });
    registered.push(relicId);
  }

  return registered;
}

/** Tracked relic roots; 0 after teardown. Used by the conformance suite. */
export function relicRootCount(): number {
  return roots.size;
}

/**
 * Unmounts relic React roots. With no argument, every tracked root; with a
 * container, that container and every tracked root inside it. Call before the
 * runtime empties a container, because containment is checked against the
 * live DOM.
 */
export function disposeRelicWidgets(container?: HTMLElement): void {
  for (const [target, root] of [...roots]) {
    if (container && target !== container && !container.contains(target)) continue;
    roots.delete(target);
    latestProps.delete(target);
    root.unmount();
  }
}
