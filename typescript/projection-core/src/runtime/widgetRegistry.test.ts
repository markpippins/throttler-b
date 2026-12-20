/**
 * Widget registry ↔ selector catalog conformance.
 *
 * `CANONICAL_WIDGET_CATALOG` is the vocabulary the deterministic selector
 * scores; `WidgetRegistry.registerDefaults()` is the vocabulary the runtime
 * can instantiate. When the two drift, compilation still succeeds and the
 * runtime silently skips the widget (`Widget implementation not found`), so
 * a ViewSpec can pass every compile-time gate and mount an empty node.
 *
 * `CardGrid` was that drift: it is a valid catalog candidate for
 * `EntityCollection` but had no default implementation, so the host had to
 * pin around it. This suite fails if any catalog entry ever lacks a
 * registered implementation again, in either canonical core copy.
 */

import { CANONICAL_WIDGET_CATALOG } from "../compiler/widgetSelector.js";
import { WidgetRegistry } from "./widgetRegistry.js";

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

export async function runWidgetRegistryConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];
  const registry = new WidgetRegistry();
  registry.registerDefaults();

  const missing: string[] = [];
  for (const entry of CANONICAL_WIDGET_CATALOG) {
    const implementation = registry.get(entry.id);
    if (!implementation) {
      missing.push(entry.id);
      continue;
    }
    ok(
      typeof implementation.render === "function",
      `${entry.id}: registered implementation has no render function`,
    );
    ok(
      Array.isArray(implementation.events),
      `${entry.id}: registered implementation has no events array`,
    );
  }
  ok(
    missing.length === 0,
    `${missing.length} selector catalog entr(ies) have no default implementation: ${missing.join(", ")}`,
  );

  // The slice's regression: EntityCollection's card-grid variant is real.
  ok(
    registry.get("CardGrid") !== undefined,
    "CardGrid is a selector candidate and must be instantiable by the runtime",
  );

  // Audit is one-to-one over the catalog: every candidate resolves.
  ok(
    CANONICAL_WIDGET_CATALOG.every((entry) => registry.get(entry.id) !== undefined),
    "every CANONICAL_WIDGET_CATALOG entry resolves to a default implementation",
  );

  // An unknown type still reports absent, so the audit is not vacuous.
  ok(
    registry.get("NoSuchWidgetType") === undefined,
    "an unknown widget type resolves to no implementation",
  );

  const rendered: string[] = [];
  for (const entry of CANONICAL_WIDGET_CATALOG) {
    const implementation = registry.get(entry.id);
    if (!implementation) continue;
    rendered.push(entry.id);
  }
  logs.push(
    `registry: all ${CANONICAL_WIDGET_CATALOG.length} selector candidates implemented (${rendered
      .sort()
      .join(", ")})`,
  );

  return { allPassed: true, logs };
}
