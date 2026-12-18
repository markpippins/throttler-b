/**
 * Real governance data source for the Canvas2d Slot guard surface.
 *
 * Replaces the old in-repo demo read-set with a pinned read-set captured from
 * `GovernedDirector` (VFS storage port) and a synchronous SlotGuardEvaluator
 * backed by the real Aegis target_exists guard evaluation on that exact snapshot.
 */

import type {
  SlotGuardEvaluator,
  SlotGuardTable,
  SlotReadSetSnapshot,
} from '@nexus/projection-core';

import type { GovernedDirector } from '../../governance/director';
import type { ReadSetSnapshot } from '../../governance/solscript/port';
import type { RenameItemInteraction } from '../../governance/shrapnel/types';
import { SHRAPNEL_REVISIONS } from '../../governance/shrapnel/types';

export const CANVAS2D_GUARD_HOST_ID = 'canvas2d-guard-host';
export const CANVAS2D_NODES_GUARD_ID = 'canvas2d.nodes-read';
export const CANVAS2D_NODES_GUARD_CONDITION = 'guard:target_exists';

export const GOVERNANCE_GUARD_DIRECTORY = ['Local Session', 'Documents'] as const;
export const GOVERNANCE_GUARD_TARGET_NAME = 'README.md';
export const GOVERNANCE_UNAVAILABLE_REASON = 'governance-director-missing';

export interface GovernanceSlotGuardProvenance {
  path: readonly string[];
  digest: string;
  capturedAt: string;
  guardId: string;
  condition: string;
  passed: boolean;
  reason?: string;
}

export interface GovernanceSlotGuardState {
  readSet: SlotReadSetSnapshot;
  guardTable: SlotGuardTable;
  evaluator: SlotGuardEvaluator;
  provenance: GovernanceSlotGuardProvenance;
}

/** Adapts the governance-layer ReadSetSnapshot to the opaque projection-core snapshot. */
export function adaptReadSetSnapshot(readSet: ReadSetSnapshot): SlotReadSetSnapshot {
  return {
    parentPath: [...readSet.parentPath],
    nodes: readSet.nodes.map((node) => ({
      id: node.id,
      name: node.name,
      type: node.type,
    })),
    digest: readSet.digest,
    capturedAt: readSet.capturedAt,
  };
}

function targetExistsInteraction(path: readonly string[]): RenameItemInteraction {
  const targetName = GOVERNANCE_GUARD_TARGET_NAME;
  return {
    interaction_id: 'slot-guard:canvas2d.nodes-read',
    interaction_type: 'RenameItem',
    interaction_type_revision: SHRAPNEL_REVISIONS.RenameItem,
    actor: { id: 'surface.canvas2d', role: 'surface-guard' },
    subject: { id: `${path.join('/')}/${targetName}`, concept: 'File' },
    context: { pane_id: 1, source_path: [...path] },
    payload: { old_name: targetName, new_name: targetName },
    correlation_id: 'slot-guard:canvas2d.nodes-read',
    timestamp: new Date().toISOString(),
  };
}

/**
 * Captures one real directory read-set and runs the real Aegis target_exists
 * guard evaluation against that same pinned snapshot. The returned evaluator
 * is synchronous and fails closed on digest mismatch, a missing guard result,
 * or an evaluator error.
 */
export async function loadGovernanceSlotGuardState(
  director: GovernedDirector,
): Promise<GovernanceSlotGuardState> {
  const path = [...GOVERNANCE_GUARD_DIRECTORY];
  const rawReadSet = await director.getDirectoryReadSet(path);
  const readSet = adaptReadSetSnapshot(rawReadSet);
  const outcome = await director
    .getEvaluator()
    .evaluateRename(targetExistsInteraction(path), rawReadSet);

  const guardResults = outcome.allowed
    ? outcome.passedGuards
    : [
        ...outcome.passedGuards,
        ...(outcome.refusedGuard ? [outcome.refusedGuard] : []),
      ];
  const targetGuard = guardResults.find(
    (result) => result.guard_id === CANVAS2D_NODES_GUARD_CONDITION,
  );
  if (!targetGuard) {
    throw new Error(`governance guard ${CANVAS2D_NODES_GUARD_CONDITION} was not evaluated`);
  }
  if (targetGuard.read_set_digest !== readSet.digest) {
    throw new Error('governance guard verdict digest does not match the pinned read-set');
  }

  const passed = targetGuard.result === 'passed';
  const reason = passed
    ? undefined
    : targetGuard.reason || `governance guard ${CANVAS2D_NODES_GUARD_CONDITION} refused`;

  const guardTable: SlotGuardTable = {
    [`${CANVAS2D_GUARD_HOST_ID}:nodes`]: [
      {
        id: CANVAS2D_NODES_GUARD_ID,
        condition: CANVAS2D_NODES_GUARD_CONDITION,
      },
    ],
  };

  const evaluator: SlotGuardEvaluator = {
    has: (guardId) => guardId === CANVAS2D_NODES_GUARD_ID,
    evaluate(guardId, _condition, suppliedReadSet) {
      if (guardId !== CANVAS2D_NODES_GUARD_ID) {
        return {
          passed: false,
          reason: `guard-not-registered:${guardId}`,
          readSetDigest: suppliedReadSet.digest,
        };
      }
      if (suppliedReadSet.digest !== readSet.digest) {
        return {
          passed: false,
          reason: 'digest-mismatch',
          readSetDigest: suppliedReadSet.digest,
        };
      }
      return passed
        ? { passed: true, readSetDigest: suppliedReadSet.digest }
        : {
            passed: false,
            reason,
            readSetDigest: suppliedReadSet.digest,
          };
    },
  };

  return {
    readSet,
    guardTable,
    evaluator,
    provenance: {
      path,
      digest: readSet.digest,
      capturedAt: readSet.capturedAt,
      guardId: CANVAS2D_NODES_GUARD_ID,
      condition: CANVAS2D_NODES_GUARD_CONDITION,
      passed,
      ...(reason ? { reason } : {}),
    },
  };
}
