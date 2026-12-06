/**
 * HostWidgetSeam — Phase 5 slice P5-H (option A), host-side.
 *
 * `ViewSpecRuntime` can only instantiate widget types its `WidgetRegistry`
 * knows. Until this slice the registry was created privately inside the
 * runtime and seeded with `registerDefaults()`, so a host could not
 * contribute an implementation: every compiled spec was limited to the
 * core's generic renderers, and a type the host could render mounted as an
 * empty node or not at all.
 *
 * The seam is deliberately thin:
 * - `registerHostWidget` records an implementation in host code only;
 * - `createHostWidgetRegistry` builds a registry with the core defaults plus
 *   the host's registrations;
 * - `surfaceMountHost` passes that registry through the runtime's additive
 *   `RuntimeOptions.widgetRegistry` option, so a host-registered widget
 *   mounts and renders exactly like a default one.
 *
 * Invariants:
 * - Registrations are additive. A host widget may not shadow a default
 *   implementation or replace a previous host registration; both are
 *   refused, so a mount is always attributable to one implementation.
 * - The seam never mutates the canonical core pair; it only reads the
 *   public `WidgetRegistry`/catalog surface.
 */

import {
  CANONICAL_WIDGET_CATALOG,
  WidgetRegistry,
  type WidgetImplementation,
} from '@nexus/projection-core';

export interface HostWidgetRegistration {
  /** ViewSpec widget type the host will render (e.g. `relic-wr-reducer-board`). */
  id: string;
  render: WidgetImplementation['render'];
  update?: WidgetImplementation['update'];
  destroy?: WidgetImplementation['destroy'];
  events?: string[];
}

export class HostWidgetSeamError extends Error {
  readonly code: 'INVALID_HOST_WIDGET' | 'DUPLICATE_HOST_WIDGET' | 'SHADOWS_DEFAULT_WIDGET';

  constructor(code: HostWidgetSeamError['code'], message: string) {
    super(message);
    this.name = 'HostWidgetSeamError';
    this.code = code;
  }
}

const hostRegistrations = new Map<string, WidgetImplementation>();

/** A fresh defaults-only registry, for the default-widget vocabulary. */
function createDefaultRegistry(): WidgetRegistry {
  const registry = new WidgetRegistry();
  registry.registerDefaults();
  return registry;
}

const DEFAULT_REGISTRY: WidgetRegistry = createDefaultRegistry();

/**
 * Default widget types that resolve through `registerDefaults()` and appear
 * in the canonical selector catalog. Derived, never hard-coded, so core drift
 * stays visible to the audit suite.
 */
const DEFAULT_WIDGET_TYPES: readonly string[] = CANONICAL_WIDGET_CATALOG.filter(
  (entry) => DEFAULT_REGISTRY.get(entry.id) !== undefined,
).map((entry) => entry.id);

export function isDefaultWidgetType(widgetType: string): boolean {
  return DEFAULT_REGISTRY.get(widgetType) !== undefined;
}

/**
 * Teardown hooks for host widget implementations that own external resources
 * (e.g. a React root). Registered by host code, invoked by the mount path.
 * The mount path stays free of any renderer dependency this way.
 */
type HostWidgetTeardown = (container?: HTMLElement) => void;

const teardownHooks = new Set<HostWidgetTeardown>();

export function registerHostWidgetTeardown(hook: HostWidgetTeardown): void {
  teardownHooks.add(hook);
}

/** Runs every registered teardown hook; scoped to `container` when supplied. */
export function disposeHostWidgets(container?: HTMLElement): void {
  for (const hook of teardownHooks) hook(container);
}

/**
 * Registers a host widget implementation. Throws `HostWidgetSeamError` for an
 * empty id, a missing render function, a default type, or a duplicate host
 * registration — the seam fails loudly instead of silently no-oping.
 */
export function registerHostWidget(registration: HostWidgetRegistration): WidgetImplementation {
  if (typeof registration.id !== 'string' || registration.id.trim().length === 0) {
    throw new HostWidgetSeamError(
      'INVALID_HOST_WIDGET',
      '[HostWidgetSeam] a host widget registration needs a non-empty id',
    );
  }
  if (typeof registration.render !== 'function') {
    throw new HostWidgetSeamError(
      'INVALID_HOST_WIDGET',
      `[HostWidgetSeam] host widget "${registration.id}" has no render function`,
    );
  }
  if (isDefaultWidgetType(registration.id)) {
    throw new HostWidgetSeamError(
      'SHADOWS_DEFAULT_WIDGET',
      `[HostWidgetSeam] host widget "${registration.id}" would shadow a core default implementation`,
    );
  }
  if (hostRegistrations.has(registration.id)) {
    throw new HostWidgetSeamError(
      'DUPLICATE_HOST_WIDGET',
      `[HostWidgetSeam] host widget "${registration.id}" is already registered`,
    );
  }
  const implementation: WidgetImplementation = {
    render: registration.render,
    update: registration.update,
    destroy: registration.destroy,
    events: registration.events ?? ['click', 'select'],
  };
  hostRegistrations.set(registration.id, implementation);
  return implementation;
}

export function unregisterHostWidget(widgetType: string): boolean {
  return hostRegistrations.delete(widgetType);
}

/** Test/bootstrap isolation: forget every host registration. */
export function clearHostWidgets(): void {
  hostRegistrations.clear();
}

export function hostWidgetImplementation(widgetType: string): WidgetImplementation | undefined {
  return hostRegistrations.get(widgetType);
}

export function hostWidgetIds(): string[] {
  return [...hostRegistrations.keys()].sort();
}

/** True for a core default or a registered host widget. */
export function isHostRegisteredWidgetType(widgetType: string): boolean {
  return isDefaultWidgetType(widgetType) || hostRegistrations.has(widgetType);
}

/** The complete runtime vocabulary the host can mount, sorted. */
export function hostRegisteredWidgetTypes(): string[] {
  return [...new Set([...DEFAULT_WIDGET_TYPES, ...hostRegistrations.keys()])].sort();
}

/**
 * Core defaults plus every host registration. This is the registry the host
 * mount path passes to `ViewSpecRuntime`, so a host-registered widget
 * resolves exactly like a default one.
 */
export function createHostWidgetRegistry(): WidgetRegistry {
  const registry = createDefaultRegistry();
  for (const [id, implementation] of hostRegistrations) {
    registry.register(id, implementation);
  }
  return registry;
}
