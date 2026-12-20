/**
 * Slot guard evaluation (rank 3 composition semantics, architect note `9ad6c0e4`).
 *
 * Composition is structural: `analyzeComposition` answers "which occupant sits in which
 * slot?". This pass answers the next question — "is this occupant permitted to render against
 * the pinned read-set?" — without touching that pure core.
 *
 * Deliberately NOT here:
 *   - no interpreter: `@nexus/solscript` is private and in another repository, so the host
 *     binds a `SlotGuardEvaluator` and this package only drives it;
 *   - no I/O and no async: the caller supplies a pinned `SlotReadSetSnapshot`;
 *   - no authorization issuance: a verdict, not an invocation request.
 *
 * Fail-closed rules: an unregistered guard id, a throwing evaluator, an empty digest, or a
 * verdict that echoes a different digest all refuse the slot. A skipped guard would be an
 * authorization hole, so nothing is skipped.
 */

import type {
  GuardVerdict,
  ResolvedSlot,
  SlotEvaluationReport,
  SlotGuardDeclaration,
  SlotGuardEvaluator,
  SlotGuardTable,
  SlotReadSetSnapshot,
  SlotRefusal,
} from "../types/composition.js";

/** Guard lookup: host-qualified key wins over a bare slot id (slot ids may repeat across hosts). */
function guardsFor(
  guardTable: SlotGuardTable,
  hostWidgetId: string,
  slotId: string,
): readonly SlotGuardDeclaration[] | undefined {
  return guardTable[`${hostWidgetId}:${slotId}`] ?? guardTable[slotId];
}

function refuse(
  slot: ResolvedSlot,
  guardId: string,
  reason: string,
  digest: string,
): ResolvedSlot {
  // Occupants are dropped, not merely hidden: a consumer that maps `occupants` without
  // checking `status` must not be able to render a refused panel.
  return {
    slotId: slot.slotId,
    descriptor: slot.descriptor,
    status: "refused",
    occupants: [],
    ...(slot.effectiveEnvelope ? { effectiveEnvelope: slot.effectiveEnvelope } : {}),
    refusal: true,
    refusalGuardId: guardId,
    refusalReason: reason,
    refusalReadSetDigest: digest,
  };
}

/**
 * Evaluates the declared guards for every FILLED slot and returns a new slot map.
 *
 * `degraded-missing` and `empty` slots pass through untouched: a missing occupant is a data
 * gap reported by V9, not something a guard can authorize or refuse.
 *
 * Each guard runs once, in declaration order, short-circuiting on the first refusal. The
 * evaluator is never retried, so a refusal is a deterministic function of the read-set.
 */
export function evaluateSlotGuards(
  slotsByHost: ReadonlyMap<string, readonly ResolvedSlot[]>,
  guardTable: SlotGuardTable,
  readSet: SlotReadSetSnapshot,
  evaluator: SlotGuardEvaluator,
): SlotEvaluationReport {
  const evaluated = new Map<string, ResolvedSlot[]>();
  const refusals: SlotRefusal[] = [];

  for (const [hostWidgetId, slots] of slotsByHost) {
    const next: ResolvedSlot[] = [];

    for (const slot of slots) {
      const guards = guardsFor(guardTable, hostWidgetId, slot.slotId);
      if (slot.status !== "filled" || !guards || guards.length === 0) {
        next.push(slot);
        continue;
      }

      // An empty digest cannot be echoed honestly, so it fails closed before evaluation.
      if (!readSet.digest) {
        const refused = refuse(slot, "digest-missing", "read-set digest is empty", "");
        next.push(refused);
        refusals.push({
          hostWidgetId,
          slotId: slot.slotId,
          guardId: "digest-missing",
          reason: "read-set digest is empty",
          readSetDigest: "",
        });
        continue;
      }

      let refusedSlot: ResolvedSlot | undefined;
      for (const guard of guards) {
        if (evaluator.has && !evaluator.has(guard.id)) {
          refusedSlot = refuse(
            slot,
            guard.id,
            `guard-not-registered:${guard.id}`,
            readSet.digest,
          );
          refusals.push({
            hostWidgetId,
            slotId: slot.slotId,
            guardId: guard.id,
            reason: `guard-not-registered:${guard.id}`,
            readSetDigest: readSet.digest,
          });
          break;
        }

        let verdict: GuardVerdict;
        try {
          verdict = evaluator.evaluate(guard.id, guard.condition, readSet);
        } catch (error) {
          const reason = `guard-error:${guard.id}:${
            error instanceof Error ? error.message : String(error)
          }`;
          refusedSlot = refuse(slot, guard.id, reason, readSet.digest);
          refusals.push({
            hostWidgetId,
            slotId: slot.slotId,
            guardId: guard.id,
            reason,
            readSetDigest: readSet.digest,
          });
          break;
        }

        // A verdict judged against different data is not a verdict about this read-set.
        if (verdict.readSetDigest !== readSet.digest) {
          const reason = "digest-mismatch";
          refusedSlot = refuse(slot, guard.id, reason, readSet.digest);
          refusals.push({
            hostWidgetId,
            slotId: slot.slotId,
            guardId: guard.id,
            reason,
            readSetDigest: readSet.digest,
          });
          break;
        }

        if (!verdict.passed) {
          const reason = verdict.reason ?? `guard-refused:${guard.id}`;
          refusedSlot = refuse(slot, guard.id, reason, readSet.digest);
          refusals.push({
            hostWidgetId,
            slotId: slot.slotId,
            guardId: guard.id,
            reason,
            readSetDigest: readSet.digest,
          });
          break;
        }
      }

      next.push(refusedSlot ?? slot);
    }

    evaluated.set(hostWidgetId, next);
  }

  return { slotsByHost: evaluated, refusals, readSetDigest: readSet.digest };
}

/**
 * A refusal is an overlay on the slot's own claim, so it never strengthens an envelope: a
 * `demo` slot refused stays `demo` (a refused demo panel is still demo data), and an
 * authoritative `live` slot refused keeps `live` with blocking treatment (F-1). The
 * treatment channel — not the claim — is what changes.
 */
export function isRefusedSlot(slot: ResolvedSlot): boolean {
  return slot.status === "refused";
}
