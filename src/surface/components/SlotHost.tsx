import React from 'react';

import {
  RendererSlotBridge,
  evaluateSlotGuards,
  type RendererAdapterRegistry,
  type ResolvedSlot,
  type SlotGuardEvaluator,
  type SlotGuardTable,
  type SlotReadSetSnapshot,
  type WidgetInstance,
} from '@nexus/projection-core';
import { globalThemeRegistry, type StateTokenTreatment, type ThemeDefinition } from '../core/themeRegistry';

/**
 * Slot host renderer (record d43a8d6d §6, §11 AC3/AC4).
 *
 * A host owns its interior layout: this component renders the host's RESOLVED slots in the
 * declaration order `resolveSlots` preserves, never a flat list of widgets. It is the React
 * half of the contract; a `rendererKind: "canvas2d" | "webgl"` slot instead mounts through
 * `RendererSlotBridge` into a `RendererSlotHost` (§6) — a ReactNode cannot live inside a
 * Three.js frame loop, so the adapter gets the container and the slot's state token.
 *
 * A `refused` slot (guard pass, runtime/slotGuards.ts) renders the refusal treatment and
 * never its occupant: the occupant list is empty by construction, and the refusal names the
 * guard and reason so the decision is auditable from the markup.
 *
 * Two rendering obligations are non-negotiable here:
 *   - a required slot with no occupant renders its named caption, never nothing (§7.2);
 *   - the envelope treatment comes from the theme's state tokens, so the claim is carried on
 *     at least two perceptual channels (colour + stroke pattern), not colour alone (EAC-4).
 */
export interface SlotHostProps {
  /** Instance id of the host widget whose slots these are. */
  hostWidgetId: string;
  slots: readonly ResolvedSlot[];
  /** Theme override; defaults to the active surface theme. */
  themeId?: string;
  /** Renders one occupant. Defaults to a labelled placeholder naming type and instance. */
  renderOccupant?: (occupant: WidgetInstance, slot: ResolvedSlot) => React.ReactNode;
  /**
   * Adapters available to `renderer` slots. When supplied, each renderer occupant's mount
   * node is driven by a `RendererSlotBridge` (mount → token → dispose); when omitted the
   * mount node is rendered unwired for a host that owns its own canvas.
   */
  rendererRegistry?: RendererAdapterRegistry;
  /** Optional guard table; requires readSet and evaluator to evaluate slots before render. */
  guardTable?: SlotGuardTable;
  /** Optional pinned read-set for guard evaluation. */
  readSet?: SlotReadSetSnapshot;
  /** Optional guard evaluator; all three guard props are required for evaluation. */
  evaluator?: SlotGuardEvaluator;
  /** Tighter spacing and padding for dense live surfaces; default is the full frame. */
  compact?: boolean;
  className?: string;
}

/**
 * One renderer occupant's mount point. `RendererSlotBridge` owns the lifecycle, so a token
 * change is a token update rather than a remount, and detaching disposes the adapter.
 */
const SlotRendererMount: React.FC<{
  registry?: RendererAdapterRegistry;
  slot: ResolvedSlot;
  occupant: WidgetInstance;
  compact?: boolean;
}> = ({ registry, slot, occupant, compact = false }) => {
  const mountRef = React.useRef<HTMLDivElement | null>(null);

  const bridge = React.useMemo(() => {
    if (!registry || !occupant.renderer) return undefined;
    return new RendererSlotBridge(registry, occupant.renderer, occupant.widget.props);
  }, [registry, occupant.id, occupant.renderer?.adapterId, occupant.renderer?.kind]);

  React.useEffect(() => {
    if (!bridge) return;
    bridge.update(occupant.widget.props ?? {});
  }, [bridge, occupant.widget.props]);

  React.useEffect(() => {
    if (!bridge || !slot.effectiveEnvelope) return;
    bridge.setStateToken(slot.effectiveEnvelope);
  }, [bridge, slot.effectiveEnvelope]);

  React.useEffect(() => {
    const node = mountRef.current;
    if (!bridge || !node) return;
    bridge.attach(node);
    return () => bridge.dispose();
  }, [bridge]);

  return (
    <div
      ref={mountRef}
      data-renderer-mount={occupant.renderer?.adapterId ?? ''}
      data-renderer-kind={slot.descriptor.rendererKind ?? 'react'}
      data-renderer-wired={bridge ? 'true' : 'false'}
      className={compact ? 'h-[130px] min-h-0 w-full' : 'min-h-[120px] w-full'}
    />
  );
};

function treatmentFor(
  slot: ResolvedSlot,
  treatments: ThemeDefinition['stateTokens'],
): StateTokenTreatment | undefined {
  return slot.effectiveEnvelope ? treatments[slot.effectiveEnvelope] : undefined;
}

export const SlotHost: React.FC<SlotHostProps> = ({
  hostWidgetId,
  slots,
  themeId,
  renderOccupant,
  rendererRegistry,
  guardTable,
  readSet,
  evaluator,
  compact = false,
  className,
}) => {
  const theme = globalThemeRegistry.getTheme(themeId);
  const evaluatedSlots = React.useMemo(() => {
    if (!guardTable || !readSet || !evaluator) return slots;
    const report = evaluateSlotGuards(
      new Map([[hostWidgetId, slots]]),
      guardTable,
      readSet,
      evaluator,
    );
    return report.slotsByHost.get(hostWidgetId) ?? slots;
  }, [slots, hostWidgetId, guardTable, readSet, evaluator]);

  return (
    <div
      className={`flex flex-col ${compact ? 'gap-0.5' : 'gap-2'} ${className ?? ''}`}
      data-slot-host={hostWidgetId}
      data-theme-id={theme.id}
      data-slot-density={compact ? 'compact' : 'default'}
    >
      {evaluatedSlots.map((slot) => {
        // A guard refusal is an overlay on the slot's own claim (F-1): the claim channel
        // stays what it was — a refused demo panel is still demo — while the TREATMENT
        // channel becomes the blocking refusal token.
        const refused = slot.status === 'refused';
        const treatment = refused
          ? theme.stateTokens.refusal
          : treatmentFor(slot, theme.stateTokens);
        const density = slot.descriptor.layoutHint?.density;
        const isRendererSlot = slot.descriptor.kind === 'renderer';

        return (
          <section
            key={slot.slotId}
            data-slot={slot.slotId}
            data-slot-kind={slot.descriptor.kind}
            data-status={slot.status}
            data-envelope={slot.effectiveEnvelope ?? 'none'}
            data-doc-anchor={slot.descriptor.docAnchor ?? ''}
            data-stroke-pattern={treatment?.strokePattern ?? 'none'}
            data-refusal={refused ? 'true' : 'false'}
            data-refusal-guard={slot.refusalGuardId ?? ''}
            data-refusal-reason={slot.refusalReason ?? ''}
            data-density={density ?? 'default'}
            className={`flex flex-col ${
              compact ? 'gap-0.5 rounded-md p-1' : 'gap-1.5 rounded-lg p-2'
            } border border-border/60 bg-surface/60 ${treatment?.border ?? ''} ${
              treatment?.surfaceTint ?? ''
            }`}
          >
            <header className="flex items-center justify-between gap-2">
              <span
                className={`font-mono uppercase tracking-wide text-muted-foreground ${
                  compact ? 'text-[10px]' : 'text-[11px]'
                }`}
              >
                {slot.slotId}
              </span>
              {treatment && (
                <span
                  className={`rounded px-1.5 py-0.5 font-mono ${
                    compact ? 'text-[9px]' : 'text-[10px]'
                  } ${treatment.badgeClass}`}
                  data-envelope-badge={slot.effectiveEnvelope}
                >
                  {treatment.glyph} {treatment.stateToken}
                </span>
              )}
            </header>

            {refused ? (
              <p
                data-caption="refused"
                className={`rounded border-2 ${
                  compact ? 'px-1.5 py-0.5 text-[11px] leading-tight' : 'px-2 py-1.5 text-xs'
                } ${treatment?.badgeClass ?? ''}`}
              >
                {treatment?.glyph ?? '🛑'} Refused by guard "{slot.refusalGuardId}":{' '}
                {slot.refusalReason}
              </p>
            ) : slot.status === 'degraded-missing' ? (
              <p
                data-caption="missing"
                className={`rounded border border-dashed border-amber-500/60 bg-amber-500/10 text-amber-600 dark:text-amber-300 ${
                  compact ? 'px-1.5 py-0.5 text-[11px] leading-tight' : 'px-2 py-1.5 text-xs'
                }`}
              >
                {slot.caption}
              </p>
            ) : slot.status === 'empty' ? (
              <p
                data-slot-empty="true"
                className={
                  compact
                    ? 'px-1.5 py-0.5 text-[11px] text-muted-foreground/70'
                    : 'px-2 py-1.5 text-xs text-muted-foreground/70'
                }
              >
                No occupant
              </p>
            ) : (
              slot.occupants.map((occupant) => (
                <div
                  key={occupant.id}
                  data-occupant={occupant.widget.type}
                  data-occupant-id={occupant.id}
                  className="min-w-0"
                >
                  {isRendererSlot ? (
                    <SlotRendererMount
                      registry={rendererRegistry}
                      slot={slot}
                      occupant={occupant}
                      compact={compact}
                    />
                  ) : renderOccupant ? (
                    renderOccupant(occupant, slot)
                  ) : (
                    <span className="font-mono text-xs text-muted-foreground">
                      {occupant.widget.type} · {occupant.id}
                    </span>
                  )}
                </div>
              ))
            )}
          </section>
        );
      })}
    </div>
  );
};

export default SlotHost;
