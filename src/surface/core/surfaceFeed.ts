/**
 * SurfaceFeed — the five live-feed clients for the ruled palette relics.
 *
 * Contract (decision f0d3b3ce, section 5):
 *
 *   GET /api/feed?kind=<relic-id>
 *   { kind, fetchedAt, envelope?, sourceServerId?, runId?, digest?, items: [...] }
 *
 * The optional `envelope` field marks the feed payload state: it may sit on
 * the response envelope or, for hierarchy and inspector items, on the item.
 * A response-level envelope wins over an item envelope, and an absent one
 * stays absent (the UI shows it as unknown, never as live). The three provenance fields are optional and live on the response envelope,
 * not on individual items. They are exposed on `SurfaceFeedResult` and the
 * live `SurfaceFeedMountState`; a response without them decodes to undefined.
 * Empty or whitespace-only values are treated as absent, and a non-string
 * value refuses `INVALID_PAYLOAD` with its path. The dev handler emits none.
 *
 * The five kinds are the real relic ids, and each item is a whole payload for
 * that relic, not a row: hierarchy `{systems, expandedIds}`, work requests
 * `{requests, selection, envelope, title}`, pressure `{pressure, selection,
 * expandedId, envelope, title}`, aggregate `{domains, selection, envelope,
 * title}`, and inspector `{document, themeId}`. A client therefore accepts at
 * most one item; two or more is `INVALID_PAYLOAD` at `items[1]`, with no
 * merging and no last-wins.
 *
 * Rules:
 * - A kind outside the five refuses `UNKNOWN_FEED_KIND` before any request.
 * - An empty `items: []` is success with empty props, never a 404.
 * - The response kind must match the request (`FEED_KIND_MISMATCH`); a
 *   non-ISO `fetchedAt`, a non-array `items`, or a bad item refuses
 *   `INVALID_PAYLOAD` with its path, and no partial props are returned.
 * - HTTP 400 is `INVALID_PAYLOAD` (or the body's `UNKNOWN_FEED_KIND`), 401
 *   `AUTH_REQUIRED`, 404 `FEED_NOT_FOUND`, another non-2xx
 *   `SERVICE_UNAVAILABLE`, a transport throw `NETWORK_ERROR`, and an abort is
 *   rethrown unchanged.
 * - Base URL comes from `VITE_SURFACE_SRV_URL`, exactly as the save path;
 *   with no URL the call is same-origin. The client never reads
 *   `VITE_SURFACE_SRV_AUTH_TOKEN` and sends no bearer header; auth comes from
 *   same-origin session credentials or an external proxy.
 * - `refresh()` applies a response only if its sequence is newer than the last
 *   applied one, so an older response cannot overwrite a newer one.
 *   `startPolling` replaces the whole payload every 15 s and `stop()` aborts
 *   the in-flight request.
 *
 * The transport is injected, so tests never touch the network. No DesignIR or
 * mirrored-pair change is involved.
 */

import type { HierarchySystem } from '../relics/HierarchyNavigator';
import type {
  GestaltPressure,
  PressureSelection,
} from '../relics/GestaltPressureTables';
import type { WorkRequestSummary } from '../relics/WorkRequestReducerBoard';
import type {
  EntitySelection,
  PlatformDomains,
} from '../relics/data-views/types';
import type { Scd4SystemDocument } from '../relics/Scd4DocumentInspector';
import type { ThemeId } from './themeRegistry';

export const SURFACE_FEED_KINDS = [
  'relic-hierarchy-navigator',
  'relic-wr-reducer-board',
  'relic-gestalt-pressure-tables',
  'relic-aggregate-platform-visualizer',
  'relic-scd4-document-inspector',
] as const;

export type SurfaceFeedKind = (typeof SURFACE_FEED_KINDS)[number];

export const SURFACE_FEED_POLL_MS = 15_000;

export const FEED_ENVELOPE_STATES = ['live', 'degraded', 'refusal', 'unknown', 'demo'] as const;
export type FeedEnvelopeState = (typeof FEED_ENVELOPE_STATES)[number];

export type SurfaceFeedErrorCode =
  | 'UNKNOWN_FEED_KIND'
  | 'FEED_KIND_MISMATCH'
  | 'INVALID_PAYLOAD'
  | 'AUTH_REQUIRED'
  | 'FEED_NOT_FOUND'
  | 'SERVICE_UNAVAILABLE'
  | 'NETWORK_ERROR';

export class SurfaceFeedError extends Error {
  readonly code: SurfaceFeedErrorCode;
  readonly status?: number;

  constructor(code: SurfaceFeedErrorCode, message: string, status?: number) {
    super(message);
    this.name = 'SurfaceFeedError';
    this.code = code;
    if (status !== undefined) this.status = status;
  }
}

/** The props a client returns for its relic. */
export interface SurfaceFeedPropsMap {
  'relic-hierarchy-navigator': {
    systems: HierarchySystem[];
    expandedIds: ReadonlySet<string>;
    envelope?: FeedEnvelopeState;
  };
  'relic-wr-reducer-board': {
    requests: WorkRequestSummary[];
    selection: string | null;
    envelope?: FeedEnvelopeState;
    title?: string;
  };
  'relic-gestalt-pressure-tables': {
    pressure: GestaltPressure;
    selection: PressureSelection | null;
    expandedId: string | null;
    envelope?: FeedEnvelopeState;
    title?: string;
  };
  'relic-aggregate-platform-visualizer': {
    domains: PlatformDomains;
    selection: EntitySelection | null;
    envelope?: FeedEnvelopeState;
    title?: string;
  };
  'relic-scd4-document-inspector': {
    document?: Scd4SystemDocument;
    themeId?: ThemeId;
    envelope?: FeedEnvelopeState;
  };
}

export interface SurfaceFeedProvenance {
  sourceServerId?: string;
  runId?: string;
  digest?: string;
}

export interface SurfaceFeedResult<K extends SurfaceFeedKind> extends SurfaceFeedProvenance {
  kind: K;
  fetchedAt: string;
  url: string;
  props: SurfaceFeedPropsMap[K];
}

export interface SurfaceFeedConfig {
  /** Absolute base URL with no trailing slash, or '' for same-origin. */
  baseUrl: string;
}

export interface SurfaceFeedRequest {
  url: string;
  method: 'GET';
  headers: Record<string, string>;
  signal?: AbortSignal;
}

export interface SurfaceFeedResponse {
  status: number;
  statusText?: string;
  body: string;
}

export type SurfaceFeedTransport = (request: SurfaceFeedRequest) => Promise<SurfaceFeedResponse>;

export type SurfaceFeedScheduler = {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
};

/**
 * Reads the service settings. Unlike the save path, feeds default to
 * same-origin (`''`), because the decision's feed contract is a same-origin
 * `/api` route unless a deployment sets the env var.
 */
export function resolveSurfaceFeedConfig(
  env: Record<string, string | undefined> = readEnv(),
): SurfaceFeedConfig {
  const raw = env.VITE_SURFACE_SRV_URL;
  const baseUrl = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
  return { baseUrl };
}

function readEnv(): Record<string, string | undefined> {
  try {
    // Read only the URL property so Vite never serialises the whole env object
    // (which could otherwise inline a deployment-supplied auth token).
    const url = (import.meta as unknown as { env: { VITE_SURFACE_SRV_URL?: string } }).env
      .VITE_SURFACE_SRV_URL;
    return typeof url === 'string' ? { VITE_SURFACE_SRV_URL: url } : {};
  } catch {
    return {};
  }
}

/** Builds the feed URL for one kind. */
export function surfaceFeedUrl(config: SurfaceFeedConfig, kind: SurfaceFeedKind): string {
  return `${config.baseUrl}/api/feed?kind=${encodeURIComponent(kind)}`;
}

/** True only for the five ruled relic ids. */
export function isSurfaceFeedKind(value: string): value is SurfaceFeedKind {
  return (SURFACE_FEED_KINDS as readonly string[]).includes(value);
}

function assertSurfaceFeedKind(value: string): asserts value is SurfaceFeedKind {
  if (isSurfaceFeedKind(value)) return;
  throw new SurfaceFeedError(
    'UNKNOWN_FEED_KIND',
    `[SurfaceFeed] unknown feed kind ${JSON.stringify(value)} (expected one of ${SURFACE_FEED_KINDS.join(', ')})`,
  );
}

/** The browser transport. Injected so tests never need a network. */
export function createSurfaceFeedFetchTransport(
  fetchImpl: typeof fetch = fetch,
): SurfaceFeedTransport {
  return async (request) => {
    const response = await fetchImpl(request.url, {
      method: request.method,
      headers: request.headers,
      signal: request.signal,
      credentials: 'same-origin',
    });
    return { status: response.status, statusText: response.statusText, body: await response.text() };
  };
}

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { name?: string }).name === 'AbortError';
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function invalidPayload(path: string, detail: string): never {
  throw new SurfaceFeedError('INVALID_PAYLOAD', `[SurfaceFeed] ${path}: ${detail}`);
}

type JsonObject = Record<string, unknown>;

function objectAt(value: unknown, path: string): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    invalidPayload(path, 'expected an object');
  }
  return value as JsonObject;
}

function arrayAt(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) invalidPayload(path, 'expected an array');
  return value;
}

function stringAt(obj: JsonObject, key: string, path: string): string {
  const value = obj[key];
  if (typeof value !== 'string') invalidPayload(`${path}.${key}`, 'expected a string');
  return value;
}

function optionalStringAt(obj: JsonObject, key: string, path: string): string | undefined {
  const value = obj[key];
  if (value === undefined) return undefined;
  if (typeof value !== 'string') invalidPayload(`${path}.${key}`, 'expected a string');
  return value;
}

function nullableStringAt(obj: JsonObject, key: string, path: string): string | null {
  if (!(key in obj)) invalidPayload(`${path}.${key}`, 'expected a string or null');
  const value = obj[key];
  if (value === null) return null;
  if (typeof value !== 'string') invalidPayload(`${path}.${key}`, 'expected a string or null');
  return value;
}

function optionalNullableStringAt(
  obj: JsonObject,
  key: string,
  path: string,
): string | null | undefined {
  if (!(key in obj) || obj[key] === undefined) return undefined;
  const value = obj[key];
  if (value === null) return null;
  if (typeof value !== 'string') invalidPayload(`${path}.${key}`, 'expected a string or null');
  return value;
}

function numberAt(obj: JsonObject, key: string, path: string): number {
  const value = obj[key];
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    invalidPayload(`${path}.${key}`, 'expected a finite number');
  }
  return value;
}

function optionalNullableNumberAt(
  obj: JsonObject,
  key: string,
  path: string,
): number | null | undefined {
  if (!(key in obj) || obj[key] === undefined) return undefined;
  const value = obj[key];
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    invalidPayload(`${path}.${key}`, 'expected a finite number or null');
  }
  return value;
}

function enumAt<T extends string>(value: unknown, allowed: readonly T[], path: string): T {
  if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
    return value as T;
  }
  invalidPayload(path, `expected one of ${allowed.join(', ')}`);
}

function optionalEnumAt<T extends string>(
  obj: JsonObject,
  key: string,
  allowed: readonly T[],
  path: string,
): T | undefined {
  if (!(key in obj) || obj[key] === undefined) return undefined;
  return enumAt(obj[key], allowed, `${path}.${key}`);
}

function stringArrayAt(value: unknown, path: string): string[] {
  return arrayAt(value, path).map((entry, index) => {
    if (typeof entry !== 'string') invalidPayload(`${path}[${index}]`, 'expected a string');
    return entry;
  });
}

const HEALTH_STATUSES = ['healthy', 'degraded', 'critical', 'unknown'] as const;
const PRESSURE_HEALTH = ['healthy', 'degraded', 'critical', 'offline'] as const;
const JENKINS_STATUSES = [
  'success',
  'failure',
  'building',
  'aborted',
  'unstable',
  'not_built',
] as const;
const SONAR_RATINGS = ['A', 'B', 'C', 'D', 'E'] as const;
const QUALITY_GATES = ['passed', 'failed', 'none'] as const;
const ENVIRONMENTS = ['production', 'staging', 'development'] as const;
const SYSTEM_TIERS = [
  'Tier 1 - Critical',
  'Tier 2 - Important',
  'Tier 3 - Standard',
] as const;
const ENTITY_KINDS = ['system', 'service', 'server', 'deployment'] as const;
const PRESSURE_SOURCES = ['ballerina', 'jenkins', 'sonarqube'] as const;
const WORK_REQUEST_STATUSES = [
  'pending',
  'decomposed',
  'in_progress',
  'blocked',
  'validating',
  'completed',
  'failed',
] as const;
const STEP_TYPES = ['analysis', 'generation', 'transformation', 'validation', 'execution'] as const;
const SCD4_TAB_IDS = [
  'artifacts',
  'architecture',
  'readme',
  'specification',
  'reference-guide',
  'notes',
  'harvest_context',
] as const;
const SCD4_TAB_SOURCES = ['disk', 'api', 'generated', 'default'] as const;
const SCD4_ARTIFACT_KINDS = ['Subsystem', 'Feature', 'Workspace'] as const;
const THEME_IDS = [
  'theme-light',
  'theme-dark',
  'theme-midnight',
  'theme-nord',
  'theme-solarized',
  'theme-steel',
  'theme-system',
] as const;

const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

export function isIsoTimestamp(value: string): boolean {
  return ISO_TIMESTAMP.test(value) && Number.isFinite(Date.parse(value));
}

// ── Wire decoders ──────────────────────────────────────────────────────────

function decodeHierarchy(item: JsonObject, path: string): SurfaceFeedPropsMap['relic-hierarchy-navigator'] {
  const systems = arrayAt(item.systems, `${path}.systems`).map((entry, systemIndex) => {
    const systemPath = `${path}.systems[${systemIndex}]`;
    const system = objectAt(entry, systemPath);
    const subsystems = arrayAt(system.subsystems, `${systemPath}.subsystems`).map(
      (subsystemEntry, subsystemIndex) => {
        const subsystemPath = `${systemPath}.subsystems[${subsystemIndex}]`;
        const subsystem = objectAt(subsystemEntry, subsystemPath);
        const features = arrayAt(subsystem.features, `${subsystemPath}.features`).map(
          (featureEntry, featureIndex) => {
            const featurePath = `${subsystemPath}.features[${featureIndex}]`;
            const feature = objectAt(featureEntry, featurePath);
            return {
              id: stringAt(feature, 'id', featurePath),
              name: stringAt(feature, 'name', featurePath),
              ...(optionalStringAt(feature, 'description', featurePath) !== undefined
                ? { description: feature.description as string }
                : {}),
              ...(optionalStringAt(feature, 'subsystemId', featurePath) !== undefined
                ? { subsystemId: feature.subsystemId as string }
                : {}),
              ...(optionalEnumAt(feature, 'status', HEALTH_STATUSES, featurePath) !== undefined
                ? { status: feature.status as (typeof HEALTH_STATUSES)[number] }
                : {}),
            };
          },
        );
        return {
          id: stringAt(subsystem, 'id', subsystemPath),
          name: stringAt(subsystem, 'name', subsystemPath),
          ...(optionalStringAt(subsystem, 'description', subsystemPath) !== undefined
            ? { description: subsystem.description as string }
            : {}),
          ...(optionalStringAt(subsystem, 'systemId', subsystemPath) !== undefined
            ? { systemId: subsystem.systemId as string }
            : {}),
          ...(optionalStringAt(subsystem, 'color', subsystemPath) !== undefined
            ? { color: subsystem.color as string }
            : {}),
          ...(optionalEnumAt(subsystem, 'status', HEALTH_STATUSES, subsystemPath) !== undefined
            ? { status: subsystem.status as (typeof HEALTH_STATUSES)[number] }
            : {}),
          features,
        };
      },
    );
    return {
      id: stringAt(system, 'id', systemPath),
      name: stringAt(system, 'name', systemPath),
      ...(optionalStringAt(system, 'description', systemPath) !== undefined
        ? { description: system.description as string }
        : {}),
      ...(optionalEnumAt(system, 'status', HEALTH_STATUSES, systemPath) !== undefined
        ? { status: system.status as (typeof HEALTH_STATUSES)[number] }
        : {}),
      subsystems,
    };
  });
  const envelope = optionalEnumAt(item, 'envelope', FEED_ENVELOPE_STATES, path);
  return {
    systems,
    expandedIds: new Set(stringArrayAt(item.expandedIds, `${path}.expandedIds`)),
    ...(envelope !== undefined ? { envelope } : {}),
  };
}

function decodeWorkRequests(item: JsonObject, path: string): SurfaceFeedPropsMap['relic-wr-reducer-board'] {
  const requests = arrayAt(item.requests, `${path}.requests`).map((entry, index) => {
    const requestPath = `${path}.requests[${index}]`;
    const request = objectAt(entry, requestPath);
    const steps = arrayAt(request.steps, `${requestPath}.steps`).map((stepEntry, stepIndex) => {
      const stepPath = `${requestPath}.steps[${stepIndex}]`;
      const step = objectAt(stepEntry, stepPath);
      return {
        id: stringAt(step, 'id', stepPath),
        description: stringAt(step, 'description', stepPath),
        dependencies: stringArrayAt(step.dependencies, `${stepPath}.dependencies`),
        type: enumAt(step.type, STEP_TYPES, `${stepPath}.type`),
      };
    });
    const currentStep = optionalNullableStringAt(request, 'currentStep', requestPath);
    const progress = optionalNullableNumberAt(request, 'progress', requestPath);
    const retries = optionalNullableNumberAt(request, 'retries', requestPath);
    const errorState = optionalNullableStringAt(request, 'errorState', requestPath);
    return {
      id: stringAt(request, 'id', requestPath),
      title: stringAt(request, 'title', requestPath),
      status: enumAt(request.status, WORK_REQUEST_STATUSES, `${requestPath}.status`),
      steps,
      ...(currentStep !== undefined ? { currentStep } : {}),
      ...(progress !== undefined ? { progress } : {}),
      ...(retries !== undefined ? { retries } : {}),
      ...(errorState !== undefined ? { errorState } : {}),
    };
  });
  return {
    requests,
    selection: nullableStringAt(item, 'selection', path),
    envelope: enumAt(item.envelope, FEED_ENVELOPE_STATES, `${path}.envelope`),
    title: stringAt(item, 'title', path),
  };
}

function decodeGestalt(item: JsonObject, path: string): SurfaceFeedPropsMap['relic-gestalt-pressure-tables'] {
  const pressurePath = `${path}.pressure`;
  const pressure = objectAt(item.pressure, pressurePath);
  const packages = arrayAt(pressure.packages, `${pressurePath}.packages`).map((entry, index) => {
    const packagePath = `${pressurePath}.packages[${index}]`;
    const pack = objectAt(entry, packagePath);
    return {
      id: stringAt(pack, 'id', packagePath),
      org: stringAt(pack, 'org', packagePath),
      name: stringAt(pack, 'name', packagePath),
      version: stringAt(pack, 'version', packagePath),
      platform: stringAt(pack, 'platform', packagePath),
      license: stringAt(pack, 'license', packagePath),
      ...(optionalStringAt(pack, 'description', packagePath) !== undefined
        ? { description: pack.description as string }
        : {}),
      dependencies: arrayAt(pack.dependencies, `${packagePath}.dependencies`).map(
        (dependencyEntry, dependencyIndex) => {
          const dependencyPath = `${packagePath}.dependencies[${dependencyIndex}]`;
          const dependency = objectAt(dependencyEntry, dependencyPath);
          return {
            org: stringAt(dependency, 'org', dependencyPath),
            name: stringAt(dependency, 'name', dependencyPath),
            version: stringAt(dependency, 'version', dependencyPath),
          };
        },
      ),
      lastUpdated: stringAt(pack, 'lastUpdated', packagePath),
    };
  });
  const services = arrayAt(pressure.services, `${pressurePath}.services`).map((entry, index) => {
    const servicePath = `${pressurePath}.services[${index}]`;
    const service = objectAt(entry, servicePath);
    return {
      id: stringAt(service, 'id', servicePath),
      packageRef: stringAt(service, 'packageRef', servicePath),
      name: stringAt(service, 'name', servicePath),
      endpoint: stringAt(service, 'endpoint', servicePath),
      listenerPort: stringAt(service, 'listenerPort', servicePath),
      status: enumAt(service.status, PRESSURE_HEALTH, `${servicePath}.status`),
    };
  });
  const jobs = arrayAt(pressure.jobs, `${pressurePath}.jobs`).map((entry, index) => {
    const jobPath = `${pressurePath}.jobs[${index}]`;
    const job = objectAt(entry, jobPath);
    return {
      id: stringAt(job, 'id', jobPath),
      name: stringAt(job, 'name', jobPath),
      status: enumAt(job.status, JENKINS_STATUSES, `${jobPath}.status`),
      lastBuildNumber: numberAt(job, 'lastBuildNumber', jobPath),
      lastBuildDuration: numberAt(job, 'lastBuildDuration', jobPath),
      scmBranch: stringAt(job, 'scmBranch', jobPath),
      triggeredBy: stringAt(job, 'triggeredBy', jobPath),
      builds: arrayAt(job.builds, `${jobPath}.builds`).map((buildEntry, buildIndex) => {
        const buildPath = `${jobPath}.builds[${buildIndex}]`;
        const build = objectAt(buildEntry, buildPath);
        return {
          id: stringAt(build, 'id', buildPath),
          buildNumber: numberAt(build, 'buildNumber', buildPath),
          status: enumAt(build.status, JENKINS_STATUSES, `${buildPath}.status`),
          commitHash: stringAt(build, 'commitHash', buildPath),
          duration: numberAt(build, 'duration', buildPath),
        };
      }),
    };
  });
  const projects = arrayAt(pressure.projects, `${pressurePath}.projects`).map((entry, index) => {
    const projectPath = `${pressurePath}.projects[${index}]`;
    const project = objectAt(entry, projectPath);
    return {
      id: stringAt(project, 'id', projectPath),
      key: stringAt(project, 'key', projectPath),
      name: stringAt(project, 'name', projectPath),
      gate: enumAt(project.gate, QUALITY_GATES, `${projectPath}.gate`),
      reliabilityRating: enumAt(project.reliabilityRating, SONAR_RATINGS, `${projectPath}.reliabilityRating`),
      securityRating: enumAt(project.securityRating, SONAR_RATINGS, `${projectPath}.securityRating`),
      maintainabilityRating: enumAt(
        project.maintainabilityRating,
        SONAR_RATINGS,
        `${projectPath}.maintainabilityRating`,
      ),
      coveragePercent: numberAt(project, 'coveragePercent', projectPath),
      duplicationsPercent: numberAt(project, 'duplicationsPercent', projectPath),
      linesOfCode: numberAt(project, 'linesOfCode', projectPath),
      lastAnalysis: stringAt(project, 'lastAnalysis', projectPath),
    };
  });

  const selectionPath = `${path}.selection`;
  const rawSelection = item.selection;
  let selection: PressureSelection | null;
  if (rawSelection === null) {
    selection = null;
  } else {
    const selected = objectAt(rawSelection, selectionPath);
    selection = {
      source: enumAt(selected.source, PRESSURE_SOURCES, `${selectionPath}.source`),
      id: stringAt(selected, 'id', selectionPath),
    };
  }

  return {
    pressure: { packages, services, jobs, projects },
    selection,
    expandedId: nullableStringAt(item, 'expandedId', path),
    envelope: enumAt(item.envelope, FEED_ENVELOPE_STATES, `${path}.envelope`),
    title: stringAt(item, 'title', path),
  };
}

function decodeAggregate(item: JsonObject, path: string): SurfaceFeedPropsMap['relic-aggregate-platform-visualizer'] {
  const domainsPath = `${path}.domains`;
  const domains = objectAt(item.domains, domainsPath);
  const systems = arrayAt(domains.systems, `${domainsPath}.systems`).map((entry, index) => {
    const rowPath = `${domainsPath}.systems[${index}]`;
    const row = objectAt(entry, rowPath);
    return {
      id: stringAt(row, 'id', rowPath),
      name: stringAt(row, 'name', rowPath),
      description: stringAt(row, 'description', rowPath),
      owner: stringAt(row, 'owner', rowPath),
      environment: enumAt(row.environment, ENVIRONMENTS, `${rowPath}.environment`),
      status: enumAt(row.status, HEALTH_STATUSES, `${rowPath}.status`),
      servicesCount: numberAt(row, 'servicesCount', rowPath),
      services: stringArrayAt(row.services, `${rowPath}.services`),
      tier: enumAt(row.tier, SYSTEM_TIERS, `${rowPath}.tier`),
    };
  });
  const services = arrayAt(domains.services, `${domainsPath}.services`).map((entry, index) => {
    const rowPath = `${domainsPath}.services[${index}]`;
    const row = objectAt(entry, rowPath);
    return {
      id: stringAt(row, 'id', rowPath),
      name: stringAt(row, 'name', rowPath),
      type: stringAt(row, 'type', rowPath),
      version: stringAt(row, 'version', rowPath),
      status: enumAt(row.status, HEALTH_STATUSES, `${rowPath}.status`),
      systemId: stringAt(row, 'systemId', rowPath),
      systemName: stringAt(row, 'systemName', rowPath),
      endpoint: stringAt(row, 'endpoint', rowPath),
      environment: enumAt(row.environment, ENVIRONMENTS, `${rowPath}.environment`),
      ...(optionalStringAt(row, 'serverId', rowPath) !== undefined
        ? { serverId: row.serverId as string }
        : {}),
      rps: numberAt(row, 'rps', rowPath),
      latencyMs: numberAt(row, 'latencyMs', rowPath),
      errorRate: numberAt(row, 'errorRate', rowPath),
    };
  });
  const servers = arrayAt(domains.servers, `${domainsPath}.servers`).map((entry, index) => {
    const rowPath = `${domainsPath}.servers[${index}]`;
    const row = objectAt(entry, rowPath);
    return {
      id: stringAt(row, 'id', rowPath),
      name: stringAt(row, 'name', rowPath),
      hostname: stringAt(row, 'hostname', rowPath),
      serverType: stringAt(row, 'serverType', rowPath),
      operatingSystem: stringAt(row, 'operatingSystem', rowPath),
      environment: enumAt(row.environment, ENVIRONMENTS, `${rowPath}.environment`),
      status: enumAt(row.status, HEALTH_STATUSES, `${rowPath}.status`),
      cpuUsage: numberAt(row, 'cpuUsage', rowPath),
      memoryUsage: numberAt(row, 'memoryUsage', rowPath),
      datacenterRegion: stringAt(row, 'datacenterRegion', rowPath),
      activeServicesCount: numberAt(row, 'activeServicesCount', rowPath),
    };
  });
  const deployments = arrayAt(domains.deployments, `${domainsPath}.deployments`).map(
    (entry, index) => {
      const rowPath = `${domainsPath}.deployments[${index}]`;
      const row = objectAt(entry, rowPath);
      return {
        id: stringAt(row, 'id', rowPath),
        serviceId: stringAt(row, 'serviceId', rowPath),
        serviceName: stringAt(row, 'serviceName', rowPath),
        environment: enumAt(row.environment, ENVIRONMENTS, `${rowPath}.environment`),
        version: stringAt(row, 'version', rowPath),
        status: enumAt(row.status, HEALTH_STATUSES, `${rowPath}.status`),
        deployedAt: stringAt(row, 'deployedAt', rowPath),
        deployedBy: stringAt(row, 'deployedBy', rowPath),
        replicasReady: numberAt(row, 'replicasReady', rowPath),
        replicasTarget: numberAt(row, 'replicasTarget', rowPath),
        commitShortSha: stringAt(row, 'commitShortSha', rowPath),
      };
    },
  );

  const selectionPath = `${path}.selection`;
  const rawSelection = item.selection;
  let selection: EntitySelection | null;
  if (rawSelection === null) {
    selection = null;
  } else {
    const selected = objectAt(rawSelection, selectionPath);
    selection = {
      kind: enumAt(selected.kind, ENTITY_KINDS, `${selectionPath}.kind`),
      id: stringAt(selected, 'id', selectionPath),
    };
  }

  return {
    domains: { systems, services, servers, deployments },
    selection,
    envelope: enumAt(item.envelope, FEED_ENVELOPE_STATES, `${path}.envelope`),
    title: stringAt(item, 'title', path),
  };
}

function decodeScd4(item: JsonObject, path: string): SurfaceFeedPropsMap['relic-scd4-document-inspector'] {
  const documentPath = `${path}.document`;
  const document = objectAt(item.document, documentPath);
  const systemPath = `${documentPath}.system`;
  const system = objectAt(document.system, systemPath);
  const tabs = document.tabs === undefined
    ? undefined
    : arrayAt(document.tabs, `${documentPath}.tabs`).map((entry, index) => {
        const tabPath = `${documentPath}.tabs[${index}]`;
        const tab = objectAt(entry, tabPath);
        return {
          id: enumAt(tab.id, SCD4_TAB_IDS, `${tabPath}.id`),
          ...(optionalStringAt(tab, 'label', tabPath) !== undefined
            ? { label: tab.label as string }
            : {}),
          ...(optionalStringAt(tab, 'content', tabPath) !== undefined
            ? { content: tab.content as string }
            : {}),
          ...(optionalEnumAt(tab, 'source', SCD4_TAB_SOURCES, tabPath) !== undefined
            ? { source: tab.source as (typeof SCD4_TAB_SOURCES)[number] }
            : {}),
        };
      });
  const artifacts = document.artifacts === undefined
    ? undefined
    : arrayAt(document.artifacts, `${documentPath}.artifacts`).map((entry, index) => {
        const artifactPath = `${documentPath}.artifacts[${index}]`;
        const artifact = objectAt(entry, artifactPath);
        return {
          kind: enumAt(artifact.kind, SCD4_ARTIFACT_KINDS, `${artifactPath}.kind`),
          name: stringAt(artifact, 'name', artifactPath),
          ...(optionalStringAt(artifact, 'description', artifactPath) !== undefined
            ? { description: artifact.description as string }
            : {}),
          ...(artifact.featureCount !== undefined
            ? { featureCount: numberAt(artifact, 'featureCount', artifactPath) }
            : {}),
          ...(optionalStringAt(artifact, 'workspacePath', artifactPath) !== undefined
            ? { workspacePath: artifact.workspacePath as string }
            : {}),
        };
      });

  const envelope = optionalEnumAt(item, 'envelope', FEED_ENVELOPE_STATES, path);
  return {
    document: {
      system: {
        id: stringAt(system, 'id', systemPath),
        name: stringAt(system, 'name', systemPath),
        ...(optionalStringAt(system, 'description', systemPath) !== undefined
          ? { description: system.description as string }
          : {}),
      },
      ...(tabs !== undefined ? { tabs } : {}),
      ...(artifacts !== undefined ? { artifacts } : {}),
    },
    ...(item.themeId !== undefined
      ? { themeId: enumAt(item.themeId, THEME_IDS, `${path}.themeId`) }
      : {}),
    ...(envelope !== undefined ? { envelope } : {}),
  };
}

function emptyProps<K extends SurfaceFeedKind>(kind: K): SurfaceFeedPropsMap[K] {
  switch (kind) {
    case 'relic-hierarchy-navigator':
      return { systems: [], expandedIds: new Set<string>() } as unknown as SurfaceFeedPropsMap[K];
    case 'relic-wr-reducer-board':
      return {
        requests: [],
        selection: null,
      } as unknown as SurfaceFeedPropsMap[K];
    case 'relic-gestalt-pressure-tables':
      return {
        pressure: { packages: [], services: [], jobs: [], projects: [] },
        selection: null,
        expandedId: null,
      } as unknown as SurfaceFeedPropsMap[K];
    case 'relic-aggregate-platform-visualizer':
      return {
        domains: { systems: [], services: [], servers: [], deployments: [] },
        selection: null,
      } as unknown as SurfaceFeedPropsMap[K];
    case 'relic-scd4-document-inspector':
      return {} as unknown as SurfaceFeedPropsMap[K];
  }
  throw new SurfaceFeedError(
    'UNKNOWN_FEED_KIND',
    `[SurfaceFeed] no empty payload for ${String(kind)}`,
  );
}

function decodeProps<K extends SurfaceFeedKind>(
  kind: K,
  items: unknown[],
): SurfaceFeedPropsMap[K] {
  if (items.length > 1) invalidPayload('items[1]', 'expected at most one item');
  if (items.length === 0) return emptyProps(kind);
  const item = objectAt(items[0], 'items[0]');
  switch (kind) {
    case 'relic-hierarchy-navigator':
      return decodeHierarchy(item, 'items[0]') as SurfaceFeedPropsMap[K];
    case 'relic-wr-reducer-board':
      return decodeWorkRequests(item, 'items[0]') as SurfaceFeedPropsMap[K];
    case 'relic-gestalt-pressure-tables':
      return decodeGestalt(item, 'items[0]') as SurfaceFeedPropsMap[K];
    case 'relic-aggregate-platform-visualizer':
      return decodeAggregate(item, 'items[0]') as SurfaceFeedPropsMap[K];
    case 'relic-scd4-document-inspector':
      return decodeScd4(item, 'items[0]') as SurfaceFeedPropsMap[K];
  }
  throw new SurfaceFeedError('UNKNOWN_FEED_KIND', `[SurfaceFeed] no decoder for ${String(kind)}`);
}

interface DecodedEnvelope extends SurfaceFeedProvenance {
  fetchedAt: string;
  items: unknown[];
  envelope?: FeedEnvelopeState;
}

function optionalProvenanceStringAt(
  envelope: JsonObject,
  key: 'sourceServerId' | 'runId' | 'digest',
): string | undefined {
  const value = optionalNullableStringAt(envelope, key, 'response');
  if (value === undefined || value === null) return undefined;
  return value.trim() === '' ? undefined : value;
}

function decodeEnvelope(kind: SurfaceFeedKind, parsed: unknown): DecodedEnvelope {
  const envelope = objectAt(parsed, 'response');
  const responseKind = stringAt(envelope, 'kind', 'response');
  if (responseKind !== kind) {
    throw new SurfaceFeedError(
      'FEED_KIND_MISMATCH',
      `[SurfaceFeed] response kind ${JSON.stringify(responseKind)} does not match the requested kind ${JSON.stringify(kind)}`,
    );
  }
  const fetchedAt = stringAt(envelope, 'fetchedAt', 'response');
  if (!isIsoTimestamp(fetchedAt)) {
    invalidPayload('response.fetchedAt', 'expected an ISO-8601 timestamp');
  }
  const responseEnvelope = optionalEnumAt(envelope, 'envelope', FEED_ENVELOPE_STATES, 'response');
  const sourceServerId = optionalProvenanceStringAt(envelope, 'sourceServerId');
  const runId = optionalProvenanceStringAt(envelope, 'runId');
  const digest = optionalProvenanceStringAt(envelope, 'digest');
  return {
    fetchedAt,
    items: arrayAt(envelope.items, 'response.items'),
    ...(responseEnvelope !== undefined ? { envelope: responseEnvelope } : {}),
    ...(sourceServerId !== undefined ? { sourceServerId } : {}),
    ...(runId !== undefined ? { runId } : {}),
    ...(digest !== undefined ? { digest } : {}),
  };
}

function httpRefusal(url: string, response: SurfaceFeedResponse): SurfaceFeedError {
  const status = response.status;
  const suffix = response.statusText ? ` ${response.statusText}` : '';
  if (status === 400) {
    let bodyCode: unknown;
    try {
      const parsed = JSON.parse(response.body) as { code?: unknown };
      bodyCode = parsed.code;
    } catch {
      bodyCode = undefined;
    }
    if (bodyCode === 'UNKNOWN_FEED_KIND') {
      return new SurfaceFeedError(
        'UNKNOWN_FEED_KIND',
        `[SurfaceFeed] GET ${url} returned 400: ${response.body}`,
        status,
      );
    }
    return new SurfaceFeedError(
      'INVALID_PAYLOAD',
      `[SurfaceFeed] GET ${url} returned 400${suffix}: ${response.body}`,
      status,
    );
  }
  if (status === 401) {
    return new SurfaceFeedError(
      'AUTH_REQUIRED',
      `[SurfaceFeed] GET ${url} returned 401${suffix}: authentication is required`,
      status,
    );
  }
  if (status === 404) {
    return new SurfaceFeedError(
      'FEED_NOT_FOUND',
      `[SurfaceFeed] GET ${url} returned 404${suffix}`,
      status,
    );
  }
  return new SurfaceFeedError(
    'SERVICE_UNAVAILABLE',
    `[SurfaceFeed] GET ${url} returned ${status}${suffix}`,
    status,
  );
}

export interface FetchSurfaceFeedOptions {
  config?: SurfaceFeedConfig;
  transport?: SurfaceFeedTransport;
  signal?: AbortSignal;
}

/**
 * Fetches and decodes one feed. Refuses before the request when the kind is
 * not one of the five, and refuses without partial props when the response is
 * malformed.
 */
export async function fetchSurfaceFeed<K extends SurfaceFeedKind>(
  kind: K,
  options: FetchSurfaceFeedOptions = {},
): Promise<SurfaceFeedResult<K>> {
  assertSurfaceFeedKind(kind);
  const config = options.config ?? resolveSurfaceFeedConfig();
  const transport = options.transport ?? createSurfaceFeedFetchTransport();
  const url = surfaceFeedUrl(config, kind);
  const headers: Record<string, string> = { Accept: 'application/json' };

  let response: SurfaceFeedResponse;
  try {
    response = await transport({ url, method: 'GET', headers, signal: options.signal });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new SurfaceFeedError(
      'NETWORK_ERROR',
      `[SurfaceFeed] GET ${url} failed: ${errorText(error)}`,
    );
  }

  if (response.status < 200 || response.status >= 300) throw httpRefusal(url, response);

  let parsed: unknown;
  try {
    parsed = JSON.parse(response.body);
  } catch {
    invalidPayload('response', 'expected JSON');
  }
  const { fetchedAt, items, envelope, sourceServerId, runId, digest } = decodeEnvelope(kind, parsed);
  const decodedProps = decodeProps(kind, items);
  const props =
    envelope !== undefined
      ? ({ ...decodedProps, envelope } as SurfaceFeedPropsMap[K])
      : decodedProps;
  return {
    kind,
    fetchedAt,
    url,
    props,
    ...(sourceServerId !== undefined ? { sourceServerId } : {}),
    ...(runId !== undefined ? { runId } : {}),
    ...(digest !== undefined ? { digest } : {}),
  };
}

const defaultScheduler: SurfaceFeedScheduler = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => {
    if (handle !== undefined) clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

export interface StartPollingOptions {
  intervalMs?: number;
  immediate?: boolean;
  scheduler?: SurfaceFeedScheduler;
}

export type SurfaceFeedClientOptions = {
  config?: SurfaceFeedConfig;
  transport?: SurfaceFeedTransport;
};

/**
 * One client per kind. `refresh()` is sequence-guarded: a response from an
 * older refresh resolves to `null` and cannot overwrite a newer one.
 * `startPolling` replaces the payload per tick and `stop()` aborts in flight.
 */
export class SurfaceFeedClient<K extends SurfaceFeedKind> {
  readonly kind: K;
  private readonly config?: SurfaceFeedConfig;
  private readonly transport?: SurfaceFeedTransport;
  private sequence = 0;

  constructor(kind: K, options: SurfaceFeedClientOptions = {}) {
    this.kind = kind;
    this.config = options.config;
    this.transport = options.transport;
  }

  fetchOnce(options: { signal?: AbortSignal } = {}): Promise<SurfaceFeedResult<K>> {
    return fetchSurfaceFeed(this.kind, {
      ...(this.config !== undefined ? { config: this.config } : {}),
      ...(this.transport !== undefined ? { transport: this.transport } : {}),
      ...(options.signal !== undefined ? { signal: options.signal } : {}),
    });
  }

  async refresh(options: { signal?: AbortSignal } = {}): Promise<SurfaceFeedResult<K> | null> {
    const sequence = ++this.sequence;
    const result = await this.fetchOnce(options);
    // Only the newest initiated refresh may apply. A response from an older
    // refresh is stale even when it resolves first.
    if (sequence !== this.sequence) return null;
    return result;
  }

  startPolling(
    onResult: (result: SurfaceFeedResult<K>) => void,
    onError: (error: SurfaceFeedError) => void,
    options: StartPollingOptions = {},
  ): () => void {
    const interval = options.intervalMs ?? SURFACE_FEED_POLL_MS;
    const scheduler = options.scheduler ?? defaultScheduler;
    const controller = new AbortController();
    let stopped = false;
    let handle: unknown;

    const tick = (): void => {
      void (async () => {
        try {
          const result = await this.refresh({ signal: controller.signal });
          if (!stopped && result !== null) onResult(result);
        } catch (error) {
          if (!stopped && !isAbortError(error)) {
            onError(
              error instanceof SurfaceFeedError
                ? error
                : new SurfaceFeedError('NETWORK_ERROR', `[SurfaceFeed] ${errorText(error)}`),
            );
          }
        }
        if (!stopped) handle = scheduler.set(tick, interval);
      })();
    };

    if (options.immediate === false) {
      handle = scheduler.set(tick, interval);
    } else {
      tick();
    }

    return () => {
      stopped = true;
      scheduler.clear(handle);
      controller.abort();
    };
  }
}

function createClient<K extends SurfaceFeedKind>(kind: K): SurfaceFeedClient<K> {
  return new SurfaceFeedClient(kind);
}

/** The five clients, one per ruled relic id. */
export const SURFACE_FEED_CLIENTS = {
  'relic-hierarchy-navigator': createClient('relic-hierarchy-navigator'),
  'relic-wr-reducer-board': createClient('relic-wr-reducer-board'),
  'relic-gestalt-pressure-tables': createClient('relic-gestalt-pressure-tables'),
  'relic-aggregate-platform-visualizer': createClient('relic-aggregate-platform-visualizer'),
  'relic-scd4-document-inspector': createClient('relic-scd4-document-inspector'),
} as const;

export type AnySurfaceFeedClient = {
  [K in SurfaceFeedKind]: SurfaceFeedClient<K>;
}[SurfaceFeedKind];

/** Resolves a client by kind; any other value refuses `UNKNOWN_FEED_KIND`. */
export function getSurfaceFeedClient(kind: string): AnySurfaceFeedClient {
  assertSurfaceFeedKind(kind);
  return SURFACE_FEED_CLIENTS[kind];
}
