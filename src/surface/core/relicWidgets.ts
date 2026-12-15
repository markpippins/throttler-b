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
    registerHostWidget({
      id: relicId,
      render: (props, container) => {
        const root = rootFor(container);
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
          widget.render({ ...(widget.defaultProps ?? {}), ...props }),
        );
        // SurfaceBuilder mounts inside a React passive effect; React defers a
        // flushSync from there, so schedule a normal render on this root.
        root.render(element);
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
    root.unmount();
  }
}
