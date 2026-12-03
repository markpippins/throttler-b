/**
 * Slot guard conformance (rank 3 composition semantics, architect note `9ad6c0e4` §5).
 *
 * Pure probes: a fixed read-set + guard table with a stub evaluator. No interpreter, no
 * network, no pixels. The deterministic-repeat probe is also the detection mechanism the
 * note names for a non-deterministic host evaluator.
 */

import type {
  GuardVerdict,
  ResolvedSlot,
  SlotGuardEvaluator,
  SlotReadSetSnapshot,
} from "../types/composition.js";
import { evaluateSlotGuards, isRefusedSlot } from "./slotGuards.js";

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function slot(slotId: string, status: "filled" | "empty" | "degraded-missing"): ResolvedSlot {
  const descriptor = {
    id: slotId,
    kind: "collection" as const,
    accepts: ["EntityCollection" as const] as never,
    cardinality: "one" as const,
    required: true,
  };
  if (status === "degraded-missing") {
    return {
      slotId,
      descriptor,
      status,
      caption: `Missing required slot "${slotId}"`,
      occupants: [],
    };
  }
  return {
    slotId,
    descriptor,
    status,
    occupants:
      status === "filled"
        ? ([{ id: `${slotId}-occupant`, widget: { id: "DataTable", type: "DataTable" } }] as never)
        : [],
    effectiveEnvelope: "live",
  };
}

const READ_SET: SlotReadSetSnapshot = {
  parentPath: ["atlas", "systems"],
  nodes: [
    { id: "node-1", name: "atlas-core", type: "file" },
    { id: "node-2", name: "ledger-core", type: "file" },
  ],
  digest: "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  capturedAt: "2026-12-03T18:00:00Z",
};

function evaluator(
  fns: Record<string, (readSet: SlotReadSetSnapshot) => GuardVerdict>,
  registered?: string[],
): SlotGuardEvaluator & { calls: string[] } {
  const calls: string[] = [];
  return {
    calls,
    has: registered ? (id: string) => registered.includes(id) : undefined,
    evaluate(guardId, _condition, readSet) {
      calls.push(guardId);
      const fn = fns[guardId];
      if (!fn) throw new Error(`no such guard ${guardId}`);
      return fn(readSet);
    },
  };
}

export function runSlotGuardConformance(): { allPassed: boolean; logs: string[] } {
  const logs: string[] = [];

  // ── Pass: guards pass, slot renders exactly as the structural baseline ──
  {
    const base = new Map<string, readonly ResolvedSlot[]>([["host-1", [slot("systems", "filled")]]]);
    const table = { systems: [{ id: "readable", condition: "nodes.length > 0" }] };
    const ev = evaluator({
      readable: (rs) => ({ passed: rs.nodes.length > 0, readSetDigest: rs.digest }),
    });
    const report = evaluateSlotGuards(base, table, READ_SET, ev);
    const out = report.slotsByHost.get("host-1")?.[0] as ResolvedSlot;
    equal(out.status, "filled", "a passing guard leaves the slot filled");
    equal(out.occupants.length, 1, "a passing guard keeps its occupant");
    equal(report.refusals.length, 0, "no refusals on a pass");
    equal(ev.calls.join(","), "readable", "each guard is evaluated once");
    logs.push("pass: a satisfied guard leaves the slot and its occupant unchanged");
  }

  // ── Refusal: occupant dropped, reason + guard + digest recorded ──
  {
    const base = new Map<string, readonly ResolvedSlot[]>([["host-1", [slot("systems", "filled")]]]);
    const table = { systems: [{ id: "readable", condition: "nodes.length > 0" }] };
    const ev = evaluator({
      readable: (rs) => ({ passed: false, reason: "read-set is empty", readSetDigest: rs.digest }),
    });
    const report = evaluateSlotGuards(base, table, READ_SET, ev);
    const out = report.slotsByHost.get("host-1")?.[0] as ResolvedSlot;
    equal(out.status, "refused", "a failing guard refuses the slot");
    equal(out.occupants.length, 0, "a refused slot carries no occupant to render");
    equal(out.refusal, true, "refusal overlay set");
    equal(out.refusalGuardId, "readable", "refusing guard recorded");
    equal(out.refusalReason, "read-set is empty", "reason recorded verbatim");
    equal(out.refusalReadSetDigest, READ_SET.digest, "digest recorded");
    equal(out.effectiveEnvelope, "live", "refusal does not weaken the claim");
    equal(report.refusals.length, 1, "one refusal recorded");
    ok(isRefusedSlot(out), "isRefusedSlot agrees");
    logs.push("refusal: occupant dropped, guard/reason/digest recorded, claim preserved");
  }

  // ── Short-circuit: the first refusal wins, later guards never run ──
  {
    const base = new Map<string, readonly ResolvedSlot[]>([["host-1", [slot("systems", "filled")]]]);
    const table = {
      systems: [
        { id: "first", condition: "always refuse" },
        { id: "second", condition: "never reached" },
      ],
    };
    const ev = evaluator({
      first: (rs) => ({ passed: false, reason: "nope", readSetDigest: rs.digest }),
      second: (rs) => ({ passed: true, readSetDigest: rs.digest }),
    });
    const report = evaluateSlotGuards(base, table, READ_SET, ev);
    equal(ev.calls.join(","), "first", "evaluation stops at the first refusal");
    equal(report.slotsByHost.get("host-1")?.[0]?.refusalGuardId, "first", "first guard recorded");
    logs.push("ordering: guards run in declaration order and stop at the first refusal");
  }

  // ── Digest mismatch refused ──
  {
    const base = new Map<string, readonly ResolvedSlot[]>([["host-1", [slot("systems", "filled")]]]);
    const table = { systems: [{ id: "readable", condition: "nodes.length > 0" }] };
    const ev = evaluator({
      readable: () => ({ passed: true, readSetDigest: "sha256:deadbeef" }),
    });
    const report = evaluateSlotGuards(base, table, READ_SET, ev);
    const out = report.slotsByHost.get("host-1")?.[0] as ResolvedSlot;
    equal(out.status, "refused", "a verdict about other data refuses the slot");
    equal(out.refusalReason, "digest-mismatch", "mismatch names itself");
    equal(report.refusals[0]?.readSetDigest, READ_SET.digest, "the pinned digest is recorded");
    logs.push("digest: a verdict echoing another read-set is refused as digest-mismatch");
  }

  // ── Empty digest fails closed before evaluation ──
  {
    const base = new Map<string, readonly ResolvedSlot[]>([["host-1", [slot("systems", "filled")]]]);
    const table = { systems: [{ id: "readable", condition: "nodes.length > 0" }] };
    const ev = evaluator({ readable: (rs) => ({ passed: true, readSetDigest: rs.digest }) });
    const report = evaluateSlotGuards(base, table, { ...READ_SET, digest: "" }, ev);
    const out = report.slotsByHost.get("host-1")?.[0] as ResolvedSlot;
    equal(out.status, "refused", "an empty digest refuses the slot");
    equal(out.refusalReason, "read-set digest is empty", "empty digest names itself");
    equal(ev.calls.length, 0, "no evaluator call on an empty digest");
    logs.push("digest: an empty digest fails closed without calling the evaluator");
  }

  // ── Unregistered guard fails closed; throwing evaluator fails closed ──
  {
    const base = new Map<string, readonly ResolvedSlot[]>([["host-1", [slot("systems", "filled")]]]);
    const table = { systems: [{ id: "unregistered", condition: "x" }] };
    const ev = evaluator({}, []);
    const report = evaluateSlotGuards(base, table, READ_SET, ev);
    const out = report.slotsByHost.get("host-1")?.[0] as ResolvedSlot;
    equal(out.status, "refused", "an unregistered guard refuses rather than skipping");
    equal(out.refusalReason, "guard-not-registered:unregistered", "registration gap names itself");
    equal(ev.calls.length, 0, "an unregistered guard is never invoked");

    const throwing = evaluator({
      boom: () => {
        throw new Error("interpreter unavailable");
      },
    });
    const report2 = evaluateSlotGuards(
      base,
      { systems: [{ id: "boom", condition: "x" }] },
      READ_SET,
      throwing,
    );
    equal(
      report2.slotsByHost.get("host-1")?.[0]?.status,
      "refused",
      "a throwing evaluator refuses rather than propagating",
    );
    ok(
      String(report2.slotsByHost.get("host-1")?.[0]?.refusalReason).startsWith("guard-error:boom:"),
      "evaluator failure is recorded as a guard error",
    );
    logs.push("fail-closed: unregistered guard ids and evaluator throw refuse the slot");
  }

  // ── Data gaps are not refusals: degraded-missing and empty pass through ──
  {
    const base = new Map<string, readonly ResolvedSlot[]>([
      ["host-1", [slot("systems", "degraded-missing"), slot("deployments", "empty")]],
    ]);
    const table = {
      systems: [{ id: "readable", condition: "nodes.length > 0" }],
      deployments: [{ id: "readable", condition: "nodes.length > 0" }],
    };
    const ev = evaluator({
      readable: (rs) => ({ passed: false, reason: "refused", readSetDigest: rs.digest }),
    });
    const report = evaluateSlotGuards(base, table, READ_SET, ev);
    const [systems, deployments] = report.slotsByHost.get("host-1") ?? [];
    equal(systems?.status, "degraded-missing", "degraded-missing is untouched by guards");
    ok(!!systems?.caption, "degraded-missing keeps its caption");
    equal(deployments?.status, "empty", "empty is untouched by guards");
    equal(report.refusals.length, 0, "data gaps produce no refusal record");
    logs.push("data gaps: degraded-missing keeps its caption and empty stays empty");
  }

  // ── Determinism: identical inputs produce identical verdicts and refusals ──
  {
    const base = new Map<string, readonly ResolvedSlot[]>([
      ["host-1", [slot("systems", "filled"), slot("services", "filled")]],
    ]);
    const table = {
      systems: [{ id: "readable", condition: "nodes.length > 0" }],
      services: [{ id: "deterministic", condition: "digest stable" }],
    };
    const mk = () =>
      evaluator({
        readable: (rs) => ({ passed: true, readSetDigest: rs.digest }),
        deterministic: (rs) => ({ passed: false, reason: "unstable", readSetDigest: rs.digest }),
      });
    const first = evaluateSlotGuards(base, table, READ_SET, mk());
    const second = evaluateSlotGuards(base, table, READ_SET, mk());
    equal(
      JSON.stringify([...first.slotsByHost.get("host-1") ?? []]),
      JSON.stringify([...second.slotsByHost.get("host-1") ?? []]),
      "repeated evaluation is byte-identical",
    );
    equal(
      JSON.stringify(first.refusals),
      JSON.stringify(second.refusals),
      "refusal records are byte-identical",
    );
    logs.push("determinism: fixed read-set + guard table yields identical verdicts twice");
  }

  // ── Host-qualified keys win over a bare slot id ──
  {
    const base = new Map<string, readonly ResolvedSlot[]>([
      ["host-a", [slot("systems", "filled")]],
      ["host-b", [slot("systems", "filled")]],
    ]);
    const table = {
      systems: [{ id: "allow", condition: "bare" }],
      "host-b:systems": [{ id: "deny", condition: "qualified" }],
    };
    const ev = evaluator(
      {
        allow: (rs) => ({ passed: true, readSetDigest: rs.digest }),
        deny: (rs) => ({ passed: false, reason: "host-b denied", readSetDigest: rs.digest }),
      },
      ["allow", "deny"],
    );
    const report = evaluateSlotGuards(base, table, READ_SET, ev);
    equal(report.slotsByHost.get("host-a")?.[0]?.status, "filled", "bare key applies to host-a");
    equal(report.slotsByHost.get("host-b")?.[0]?.status, "refused", "qualified key applies to host-b");
    logs.push("keys: a host-qualified guard entry overrides the bare slot id");
  }

  // ── No guards declared: the structural result is returned as-is ──
  {
    const base = new Map<string, readonly ResolvedSlot[]>([["host-1", [slot("systems", "filled")]]]);
    const ev = evaluator({});
    const report = evaluateSlotGuards(base, {}, READ_SET, ev);
    equal(report.slotsByHost.get("host-1")?.[0]?.status, "filled", "no table means no evaluation");
    equal(ev.calls.length, 0, "an absent guard table never calls the evaluator");
    logs.push("opt-in: a surface without guards is untouched by the pass");
  }

  return { allPassed: true, logs };
}
