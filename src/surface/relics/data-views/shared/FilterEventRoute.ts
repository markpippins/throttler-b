/**
 * Local cross-filter event route for the aggregate platform visualiser
 * (design note `e5a8a86b` §2).
 *
 * The route is owned by the relic, not by `SlotHost` or the catalog host: the
 * host never touches occupant payload (§7.4), so a selection made in one table
 * narrows the other three only inside this relic. No schema field, no
 * `schemaVersion` bump.
 *
 * Pure and store-agnostic so a test can drive it without React: `reduce` is the
 * only mutation path, and the same event list always yields the same state.
 */

import type { EntitySelection, PlatformDomains } from '../types';

export type FilterEvent =
  | { type: 'filter'; selection: EntitySelection }
  | { type: 'clear' };

export interface FilterState {
  /** `null` = no narrowing. */
  selection: EntitySelection | null;
}

export const INITIAL_FILTER_STATE: FilterState = { selection: null };

/** The route's single reducer: last selection wins, `clear` empties it. */
export function reduceFilter(state: FilterState, event: FilterEvent): FilterState {
  if (event.type === 'clear') return INITIAL_FILTER_STATE;
  return { selection: event.selection };
}

/**
 * Narrows the three *other* domains to the selected entity's owner/consumer
 * chain. Selecting a system keeps its services, its servers, and their
 * deployments; selecting a server keeps the services it hosts and that
 * server's deployments; selecting a service keeps its deployments. A selection
 * never narrows its own domain (the table the operator clicked stays intact).
 */
export function filterDomains(
  domains: PlatformDomains,
  selection: EntitySelection | null,
): PlatformDomains {
  if (!selection) return domains;

  if (selection.kind === 'system') {
    const services = domains.services.filter((service) => service.systemId === selection.id);
    const serverIds = new Set(services.map((service) => service.serverId).filter(Boolean));
    const servers = domains.servers.filter((server) => serverIds.has(server.id));
    const serviceIds = new Set(services.map((service) => service.id));
    const deployments = domains.deployments.filter((dep) => serviceIds.has(dep.serviceId));
    return { systems: domains.systems, services, servers, deployments };
  }

  if (selection.kind === 'server') {
    const services = domains.services.filter((service) => service.serverId === selection.id);
    const serviceIds = new Set(services.map((service) => service.id));
    return {
      systems: domains.systems,
      services,
      servers: domains.servers,
      deployments: domains.deployments.filter((dep) => serviceIds.has(dep.serviceId)),
    };
  }

  if (selection.kind === 'service') {
    const service = domains.services.find((candidate) => candidate.id === selection.id);
    return {
      systems: domains.systems,
      services: domains.services,
      servers: service?.serverId
        ? domains.servers.filter((server) => server.id === service.serverId)
        : domains.servers,
      deployments: domains.deployments.filter((dep) => dep.serviceId === selection.id),
    };
  }

  // A deployment selection narrows to its own service and that service's system.
  const deployment = domains.deployments.find((candidate) => candidate.id === selection.id);
  const service = deployment
    ? domains.services.find((candidate) => candidate.id === deployment.serviceId)
    : undefined;
  return {
    systems: service
      ? domains.systems.filter((system) => system.id === service.systemId)
      : domains.systems,
    services: service ? [service] : domains.services,
    servers: domains.servers,
    deployments: domains.deployments,
  };
}
