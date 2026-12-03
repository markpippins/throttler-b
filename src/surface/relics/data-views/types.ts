/**
 * Four-domain models for the aggregate platform visualiser (design note `e5a8a86b`).
 *
 * Read-only shapes: the relic has no write path, so these types are the only
 * coupling either host has to the platform domains. Field names are kept
 * generic — no barbie-specific identity, telemetry or theming survives
 * extraction (design note §3), and every sample row below is synthetic.
 */

export type HealthStatus = 'healthy' | 'degraded' | 'critical' | 'unknown';

export type Environment = 'production' | 'staging' | 'development';

export type SystemTier = 'Tier 1 - Critical' | 'Tier 2 - Important' | 'Tier 3 - Standard';

export interface System {
  id: string;
  name: string;
  description: string;
  /** Role placeholder, never a person's name (design note §3 redaction rules). */
  owner: string;
  environment: Environment;
  status: HealthStatus;
  servicesCount: number;
  services: string[];
  tier: SystemTier;
}

export interface Service {
  id: string;
  name: string;
  type: string;
  version: string;
  status: HealthStatus;
  systemId: string;
  systemName: string;
  /** Public-shaped placeholder, never an internal endpoint. */
  endpoint: string;
  environment: Environment;
  serverId?: string;
  rps: number;
  latencyMs: number;
  errorRate: number;
}

export interface Server {
  id: string;
  name: string;
  hostname: string;
  serverType: string;
  operatingSystem: string;
  environment: Environment;
  status: HealthStatus;
  cpuUsage: number;
  memoryUsage: number;
  datacenterRegion: string;
  activeServicesCount: number;
}

export interface Deployment {
  id: string;
  serviceId: string;
  serviceName: string;
  environment: Environment;
  version: string;
  status: HealthStatus;
  deployedAt: string;
  /** Role placeholder, never a person's name. */
  deployedBy: string;
  replicasReady: number;
  replicasTarget: number;
  commitShortSha: string;
}

/** What a table row can select; the filter route narrows the other three domains. */
export type EntityKind = 'system' | 'service' | 'server' | 'deployment';

export interface EntitySelection {
  kind: EntityKind;
  id: string;
}

export interface PlatformDomains {
  systems: readonly System[];
  services: readonly Service[];
  servers: readonly Server[];
  deployments: readonly Deployment[];
}

/**
 * Deterministic synthetic fixture. Sorted by id so two runs — and two callers —
 * always produce identical rows (design note §4 determinism).
 */
export function samplePlatformDomains(): PlatformDomains {
  const systems: System[] = [
    {
      id: 'sys-1',
      name: 'atlas-core',
      description: 'Placement and topology domain',
      owner: '[platform-owner]',
      environment: 'production',
      status: 'healthy',
      servicesCount: 2,
      services: ['svc-1', 'svc-2'],
      tier: 'Tier 1 - Critical',
    },
    {
      id: 'sys-2',
      name: 'ledger-core',
      description: 'Record and settlement domain',
      owner: '[platform-owner]',
      environment: 'staging',
      status: 'degraded',
      servicesCount: 1,
      services: ['svc-3'],
      tier: 'Tier 2 - Important',
    },
  ];

  const services: Service[] = [
    {
      id: 'svc-1',
      name: 'topology-api',
      type: 'http',
      version: '2026.11.1',
      status: 'healthy',
      systemId: 'sys-1',
      systemName: 'atlas-core',
      endpoint: 'https://example.com/topology',
      environment: 'production',
      serverId: 'srv-1',
      rps: 420,
      latencyMs: 38,
      errorRate: 0.002,
    },
    {
      id: 'svc-2',
      name: 'placement-worker',
      type: 'worker',
      version: '2026.11.0',
      status: 'degraded',
      systemId: 'sys-1',
      systemName: 'atlas-core',
      endpoint: 'https://example.com/placement',
      environment: 'production',
      serverId: 'srv-2',
      rps: 95,
      latencyMs: 210,
      errorRate: 0.031,
    },
    {
      id: 'svc-3',
      name: 'ledger-api',
      type: 'http',
      version: '2026.10.4',
      status: 'critical',
      systemId: 'sys-2',
      systemName: 'ledger-core',
      endpoint: 'https://example.com/ledger',
      environment: 'staging',
      serverId: 'srv-1',
      rps: 12,
      latencyMs: 940,
      errorRate: 0.12,
    },
  ];

  const servers: Server[] = [
    {
      id: 'srv-1',
      name: 'srv-alpha',
      hostname: 'alpha.example.com',
      serverType: 'container-host',
      operatingSystem: 'linux',
      environment: 'production',
      status: 'healthy',
      cpuUsage: 0.34,
      memoryUsage: 0.52,
      datacenterRegion: 'eu-west',
      activeServicesCount: 2,
    },
    {
      id: 'srv-2',
      name: 'srv-beta',
      hostname: 'beta.example.com',
      serverType: 'container-host',
      operatingSystem: 'linux',
      environment: 'production',
      status: 'degraded',
      cpuUsage: 0.88,
      memoryUsage: 0.74,
      datacenterRegion: 'eu-west',
      activeServicesCount: 1,
    },
  ];

  const deployments: Deployment[] = [
    {
      id: 'dep-1',
      serviceId: 'svc-1',
      serviceName: 'topology-api',
      environment: 'production',
      version: '2026.11.1',
      status: 'healthy',
      deployedAt: '2026-11-28T09:12:00Z',
      deployedBy: '[release-operator]',
      replicasReady: 3,
      replicasTarget: 3,
      commitShortSha: 'a1b2c3d',
    },
    {
      id: 'dep-2',
      serviceId: 'svc-2',
      serviceName: 'placement-worker',
      environment: 'production',
      version: '2026.11.0',
      status: 'degraded',
      deployedAt: '2026-11-27T16:40:00Z',
      deployedBy: '[release-operator]',
      replicasReady: 1,
      replicasTarget: 3,
      commitShortSha: 'e4f5a6b',
    },
  ];

  return { systems, services, servers, deployments };
}

/** Aggregate counts shown in the visualiser header (derived, never stored). */
export interface PlatformAggregate {
  totalSystems: number;
  totalServices: number;
  totalServers: number;
  totalDeployments: number;
  healthyCount: number;
  degradedCount: number;
  criticalCount: number;
}

export function aggregateDomains(domains: PlatformDomains): PlatformAggregate {
  const statuses = [
    ...domains.systems.map((s) => s.status),
    ...domains.services.map((s) => s.status),
    ...domains.servers.map((s) => s.status),
    ...domains.deployments.map((s) => s.status),
  ];
  return {
    totalSystems: domains.systems.length,
    totalServices: domains.services.length,
    totalServers: domains.servers.length,
    totalDeployments: domains.deployments.length,
    healthyCount: statuses.filter((s) => s === 'healthy').length,
    degradedCount: statuses.filter((s) => s === 'degraded').length,
    criticalCount: statuses.filter((s) => s === 'critical').length,
  };
}
