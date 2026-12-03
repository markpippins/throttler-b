/**
 * Composition emission conformance (record d43a8d6d §11, decisions Q1/Q3).
 *
 * The compiler is the composition graph's only producer: a role declares
 * `constraints.compositionHost` naming a PINNED host, and `synthesizeComposition`
 * emits the host instance plus one occupant per declared slot into
 * `ViewSpec.composition`. These checks prove the emitted AST passes V1–V9, stays
 * deterministic (replayable / content-addressable), gives occupants their own
 * adapters (§7.4), emits no layout node for occupants (region places roots only),
 * and fails fast on unpinned or mismatched hosts (Q3).
 *
 * Script-style suite: the shared runner in `scripts/run-tests.ts` calls this and
 * treats a throw as a failure, matching the other projection-core suites.
 */

import type { DesignIR, SurfaceSpec } from "../types/designIR.js";
import type { ViewSpec } from "../types/viewSpec.js";
import { analyzeComposition, hasComposition } from "../types/composition.js";
import { WidgetCatalog, type WidgetDefinition } from "../widget/catalog.js";
import { registerPinnedHosts } from "../widget/hostDefinitions.js";
import { catalogDefinitionResolver } from "../types/composition.js";
import {
  compileDesignIR,
  compileSurfaceSpec,
} from "./compiler.js";
import { IncrementalDesignIRCompiler } from "./incrementalCompiler.js";
import { validateViewSpec } from "../types/viewSpec.js";

function ok(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function catalogSurface(extraRole?: Partial<SurfaceSpec["roles"]>): SurfaceSpec {
  return {
    id: "catalog-surface",
    roles: {
      catalog: {
        capability: { id: "EntityCollection" },
        priority: "primary",
        density: "compact",
        constraints: { compositionHost: "ServiceDomainAndRuntimeCatalog" },
      },
      ...(extraRole ?? {}),
    } as SurfaceSpec["roles"],
    hierarchy: { primaryRoles: ["catalog"] },
    interactions: [],
  };
}

const RESOLVER: (widgetType: string) => WidgetDefinition | undefined = (() => {
  const catalog = registerPinnedHosts(new WidgetCatalog());
  return catalogDefinitionResolver(catalog);
})();

export function runCompositionEmissionConformance(): { allPassed: boolean; logs: string[] } {
  const logs: string[] = [];

  // ── Flat IR is unchanged (regression) ──────────────────────────────
  const flatSurface: SurfaceSpec = {
    id: "flat-surface",
    roles: {
      spark: { capability: { id: "MetricSeries" }, priority: "primary" },
    },
    hierarchy: { primaryRoles: ["spark"] },
    interactions: [],
  };
  const flat = compileSurfaceSpec("flat-surface", flatSurface);
  equal(hasComposition(flat), false, "flat DesignIR emits no composition");
  ok(!("composition" in flat), "flat ViewSpec carries no composition key (additive, absent)");
  ok(validateViewSpec(flat, RESOLVER), "flat spec validates with resolver");
  logs.push("flat IR: no composition key, validates unchanged");

  // ── Pinned catalog host: full emission ─────────────────────────────
  const spec = compileSurfaceSpec("catalog-surface", catalogSurface());
  equal(hasComposition(spec), true, "hosted DesignIR emits composition");
  equal(spec.widgets.length, 1, "one root instance (the host)");

  const host = spec.widgets[0]!;
  equal(host.widget.type, "ServiceDomainAndRuntimeCatalog", "host retyped to pinned id");
  equal(host.widget.contract, "EntityCollection", "host contract stays the role capability");
  equal(host.id, "widget-catalog", "host instance id retained for LayoutNode continuity");
  equal(spec.layout.nodes.length, 1, "host gets a layout node; occupants get none");
  equal(spec.layout.nodes[0]!.widgetId, host.id, "layout node points at the host");

  const bindings = spec.composition!;
  equal(bindings.length, 4, "one occupant per declared slot (incl. optional)");
  equal(
    bindings.map((b) => b.slotId).join(","),
    "systems,services,servers,deployments",
    "slots emitted in declaration order",
  );
  ok(
    bindings.every((b) => b.hostWidgetId === host.id),
    "every binding names the host instance",
  );
  ok(
    bindings.every((b) =>
      ["DataTable", "CardGrid"].includes(b.occupant.widget.id),
    ),
    "occupants resolve through the same deterministic selector (EntityCollection catalog entry)",
  );
  ok(
    bindings.every((b) => b.occupant.widget.contract === "EntityCollection"),
    "occupant contracts satisfy slot accepts (V4)",
  );
  ok(
    bindings.every((b) => b.occupant.id.startsWith("widget-catalog-")),
    "occupant ids are namespaced under the host instance",
  );

  // §7.4: occupants own adapters; the host never supplies occupant data.
  ok(
    bindings.every((b) => !!b.adapterBindingId),
    "every binding names its own adapter binding",
  );
  for (const binding of bindings) {
    const bindingAdapter = spec.adapters.find((a) => a.adapterId === binding.adapterBindingId);
    ok(bindingAdapter, `adapter binding ${binding.adapterBindingId} exists`);
    equal(
      bindingAdapter!.widgetId,
      binding.occupant.id,
      "occupant adapter targets the occupant, not the host",
    );
    equal(bindingAdapter!.outputContract, "EntityCollection", "occupant adapter output contract");
  }
  equal(
    spec.adapters.filter((a) => a.widgetId === host.id).length,
    1,
    "host keeps exactly its own adapter",
  );

  // V1–V9 clean on the emitted AST (this is the tester-attestable assertion).
  const analysis = analyzeComposition(spec, RESOLVER);
  equal(
    analysis.violations.length,
    0,
    `emitted spec yields zero composition violations (got ${JSON.stringify(analysis.violations)})`,
  );
  ok(validateViewSpec(spec, RESOLVER), "emitted spec validates");
  equal(analysis.slotsByHost.get(host.id)?.length, 4, "four resolved slots");
  ok(
    analysis.slotsByHost.get(host.id)?.every((s) => s.status === "filled"),
    "all emitted slots resolve filled (no V9)",
  );
  logs.push("pinned catalog host: 4 filled slots, V1–V9 clean, per-occupant adapters");

  // ── Determinism (replayable AST) ───────────────────────────────────
  const recompiled = compileSurfaceSpec("catalog-surface", catalogSurface());
  equal(
    JSON.stringify(recompiled),
    JSON.stringify(spec),
    "same DesignIR compiles to a byte-identical ViewSpec",
  );
  logs.push("determinism: recompile is byte-identical");

  // ── Canvas host: renderer slots carry RendererRefs (V8) ────────────
  const atlasSurface: SurfaceSpec = {
    id: "atlas-surface",
    roles: {
      canvas: {
        capability: { id: "InspectorPanel" },
        priority: "primary",
        constraints: { compositionHost: "AtlasTopologyCanvas" },
      },
    },
    hierarchy: { primaryRoles: ["canvas"] },
    interactions: [],
  };
  const atlas = compileSurfaceSpec("atlas-surface", atlasSurface);
  equal(atlas.widgets[0]!.widget.type, "AtlasTopologyCanvas", "atlas host retyped");
  const atlasBindings = atlas.composition!;
  equal(atlasBindings.length, 3, "canvas host emits 3 occupants");
  const nodes = atlasBindings.find((b) => b.slotId === "nodes")!;
  const edges = atlasBindings.find((b) => b.slotId === "edges")!;
  const overlay = atlasBindings.find((b) => b.slotId === "overlay")!;
  equal(nodes.occupant.renderer?.kind, "webgl", "nodes occupant carries a webgl RendererRef");
  equal(edges.occupant.renderer?.kind, "webgl", "edges occupant carries a webgl RendererRef");
  equal(overlay.occupant.renderer, undefined, "react overlay occupant carries no RendererRef");
  equal(
    analyzeComposition(atlas, RESOLVER).violations.length,
    0,
    "canvas emission yields zero composition violations (V8 clean)",
  );
  ok(validateViewSpec(atlas, RESOLVER), "canvas emission validates");
  logs.push("canvas host: webgl renderer occupants, react overlay, V8 clean");

  // ── Fail-fast: unknown host, capability mismatch (Q3) ──────────────
  let threwUnknown = false;
  try {
    compileSurfaceSpec("bad-surface", {
      id: "bad-surface",
      roles: {
        x: {
          capability: { id: "EntityCollection" },
          constraints: { compositionHost: "InventedHostByGeneration" },
        },
      },
      hierarchy: {},
      interactions: [],
    });
  } catch {
    threwUnknown = true;
  }
  ok(threwUnknown, "unknown compositionHost fails fast (pinned only)");

  let threwMismatch = false;
  try {
    compileSurfaceSpec("mismatch-surface", {
      id: "mismatch-surface",
      roles: {
        y: {
          capability: { id: "MetricSeries" },
          constraints: { compositionHost: "ServiceDomainAndRuntimeCatalog" },
        },
      },
      hierarchy: {},
      interactions: [],
    });
  } catch {
    threwMismatch = true;
  }
  ok(threwMismatch, "host/role capability mismatch fails fast");
  logs.push("fail-fast: unknown host and capability mismatch both throw");

  // ── compileDesignIR (app generative surface path) ──────────────────
  const ir: DesignIR = {
    surfaces: { "catalog-surface": catalogSurface() },
    workflows: [],
  };
  const multi = compileDesignIR(ir);
  const viaGenerative = multi.surfaces["catalog-surface"]!;
  equal(hasComposition(viaGenerative), true, "compileDesignIR emits composition");
  equal(
    analyzeComposition(viaGenerative, RESOLVER).violations.length,
    0,
    "compileDesignIR emission is V1–V9 clean",
  );
  logs.push("compileDesignIR path (app generative surface): emits composition, clean");

  // ── Single-surface fallback path ───────────────────────────────────
  const singleIr: DesignIR = {
    roles: {
      catalog: {
        capability: { id: "EntityCollection" },
        priority: "primary",
        constraints: { compositionHost: "ServiceDomainAndRuntimeCatalog" },
      },
    },
    hierarchy: { primaryRoles: ["catalog"] },
    interactions: [],
    workflows: [],
  };
  const single = compileDesignIR(singleIr).surfaces["main"]!;
  equal(hasComposition(single), true, "single-surface fallback emits composition");
  equal(
    analyzeComposition(single, RESOLVER).violations.length,
    0,
    "single-surface emission is V1–V9 clean",
  );
  logs.push("single-surface fallback: emits composition, clean");

  // ── Incremental compiler parity ────────────────────────────────────
  const incremental = new IncrementalDesignIRCompiler();
  const first = incremental.compile(ir);
  const firstSpec: ViewSpec = first.spec.surfaces["catalog-surface"]!;
  equal(hasComposition(firstSpec), true, "incremental cold compile emits composition");
  equal(
    analyzeComposition(firstSpec, RESOLVER).violations.length,
    0,
    "incremental cold compile is V1–V9 clean",
  );

  // Roles change (role label touched) → composition re-emitted, not stale.
  const changed = structuredClone(ir);
  changed.surfaces = {
    "catalog-surface": {
      ...catalogSurface(),
      roles: {
        catalog: {
          capability: { id: "EntityCollection" },
          priority: "primary",
          density: "spacious",
          constraints: { compositionHost: "ServiceDomainAndRuntimeCatalog" },
        },
      },
    },
  };
  const second = incremental.compile(changed);
  const secondSpec: ViewSpec = second.spec.surfaces["catalog-surface"]!;
  equal(hasComposition(secondSpec), true, "incremental recompile keeps composition");
  equal(
    analyzeComposition(secondSpec, RESOLVER).violations.length,
    0,
    "incremental recompile is V1–V9 clean",
  );
  // Removing the host declaration drops the key entirely (no stale bindings).
  const flatAgain = structuredClone(changed);
  flatAgain.surfaces = {
    "catalog-surface": {
      id: "catalog-surface",
      roles: { catalog: { capability: { id: "EntityCollection" }, priority: "primary" } },
      hierarchy: { primaryRoles: ["catalog"] },
      interactions: [],
    },
  };
  const third = incremental.compile(flatAgain);
  const thirdSpec: ViewSpec = third.spec.surfaces["catalog-surface"]!;
  equal(hasComposition(thirdSpec), false, "removing compositionHost drops composition (no stale cache)");
  ok(!("composition" in thirdSpec), "no stale composition key after removal");
  logs.push("incremental compiler: cold + re-emit + removal all consistent");

  return { allPassed: true, logs };
}
