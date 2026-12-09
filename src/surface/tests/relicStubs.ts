/**
 * React-free relic stubs for headless suites.
 *
 * A placed palette relic now names its exact widget type, so compiling or
 * mounting an authored surface requires the host seam to know the five relic
 * ids. Suites that only exercise the model, the library or the seam do not
 * render relics; importing `relicWidgets` there would load React before any
 * document exists, which the suite harness forbids (see `run-tests.ts`).
 *
 * `registerRelicStubs` therefore installs no-op implementations under the real
 * relic ids, and `withRelicStubs` removes only the ids it added, so a suite can
 * still prove the "not registered ⇒ refused" control.
 */

import { hostWidgetIds, registerHostWidget, unregisterHostWidget } from '../core/hostWidgetSeam';
import { BUILDER_PALETTE_RELIC_IDS } from '../core/surfaceBuilderModel';

/** Registers a no-op implementation for every palette relic id not yet registered. */
export function registerRelicStubs(): string[] {
  const added: string[] = [];
  const registered = new Set(hostWidgetIds());
  for (const relicId of BUILDER_PALETTE_RELIC_IDS) {
    if (registered.has(relicId)) continue;
    registerHostWidget({ id: relicId, render: () => undefined, destroy: () => undefined });
    added.push(relicId);
  }
  return added;
}

/** Removes every stub this module could have added; real registrations are untouched. */
export function unregisterRelicStubs(): void {
  for (const relicId of BUILDER_PALETTE_RELIC_IDS) unregisterHostWidget(relicId);
}

/** Runs `run` with the relic ids mountable, then removes only the stubs it added. */
export function withRelicStubs<T>(run: () => T): T {
  const added = registerRelicStubs();
  try {
    return run();
  } finally {
    for (const relicId of added) unregisterHostWidget(relicId);
  }
}
