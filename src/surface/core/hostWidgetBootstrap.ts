/**
 * Host widget bootstrap — the app entry's single registration relay.
 *
 * `index.tsx` calls `bootstrapHostWidgets()` once at startup so the ruled
 * relics are mountable by any ViewSpec that names them. The conformance suite
 * calls the same relay, so deleting the registration here fails the suite
 * instead of silently shipping an app where relic specs mount nothing.
 *
 * Idempotent: `registerRelicWidgets()` skips ids that are already registered.
 */

import { registerRelicWidgets } from './relicWidgets';

export function bootstrapHostWidgets(): string[] {
  return registerRelicWidgets();
}
