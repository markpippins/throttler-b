import type { EpistemicEnvelope } from '../types';

export type FleetTransport = (url: string, init: RequestInit) => Promise<Response>;
export type FleetScheduler = (callback: () => void, delay: number) => () => void;
export type FleetFilters = { releaseId?: string; hostId?: string };
type Env = { VITE_NEBULA_SRV_URL?: string; VITE_SURFACE_SRV_URL?: string };
export function resolveFleetApiConfig(
  env: Env = (import.meta as ImportMeta & { env?: Env }).env ?? {},
) {
  return {
    baseUrl: (env.VITE_NEBULA_SRV_URL?.trim() || env.VITE_SURFACE_SRV_URL?.trim() || '').replace(
      /\/+$/,
      '',
    ),
  };
}
export type FleetErrorCode =
  | 'VALIDATION_FAILED'
  | 'AUTH_REQUIRED'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'GATE_FAILED'
  | 'HALTED'
  | 'SERVICE_UNAVAILABLE'
  | 'NETWORK_ERROR'
  | 'INVALID_PAYLOAD';
export class FleetApiError extends Error {
  constructor(public code: FleetErrorCode, message: string, public status?: number) {
    super(message);
    this.name = 'FleetApiError';
  }
}

// Decode only declared fields, preserving the path through nested arrays.
type Decoder<T> = (value: unknown, path: string) => T;
function invalid(path: string): never {
  throw new FleetApiError('INVALID_PAYLOAD', 'Invalid fleet payload at ' + path);
}
const str: Decoder<string> = (v, p) => typeof v === 'string' ? v : invalid(p);
const bool: Decoder<boolean> = (v, p) => typeof v === 'boolean' ? v : invalid(p);
const count: Decoder<number> = (v, p) =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? v : invalid(p);
const record: Decoder<Record<string, unknown>> = (v, p) =>
  v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : invalid(p);
function shape<S extends Record<string, Decoder<unknown>>>(
  schema: S,
): Decoder<{ [K in keyof S]: ReturnType<S[K]> }> {
  return (v, p) => {
    const data = record(v, p);
    return Object.fromEntries(
      Object.entries(schema).map(([k, decode]) => [k, decode(data[k], p + '.' + k)]),
    ) as { [K in keyof S]: ReturnType<S[K]> };
  };
}
function list<T>(decode: Decoder<T>): Decoder<T[]> {
  return (v, p) => Array.isArray(v) ? v.map((x, i) => decode(x, p + '[' + i + ']')) : invalid(p);
}
function nullable<T>(decode: Decoder<T>): Decoder<T | null> {
  return (v, p) => v === null ? null : decode(v, p);
}
function choice<T extends string>(...values: T[]): Decoder<T> {
  return (v, p) => values.includes(v as T) ? v as T : invalid(p);
}
const maybe = nullable(str);
const timestamp: Decoder<string> = (v, p) =>
  Number.isFinite(Date.parse(str(v, p))) ? String(v) : invalid(p);
const time = nullable(timestamp);
const state = choice('draft', 'approved', 'running', 'halted', 'succeeded', 'failed', 'cancelled');
const outcome = choice(
  'pass',
  'skipped',
  'drain_timeout',
  'build_failed',
  'restart_failed',
  'health_failed',
  'contract_failed',
  'self_update_failed',
  'halted',
  'rolled_back',
);
const reconciliation = choice('current', 'drifted', 'merged_not_approved', 'unverified', 'failed');
const releaseFields = {
  id: str,
  releaseKey: str,
  sourceSha: str,
  mergedSha: str,
  desiredSha: str,
  state,
  status: str,
  minMigrationLabel: maybe,
};
const approved = shape({ state: choice('PENDING', 'APPROVED', 'REJECTED'), by: maybe, at: time });
const halt = shape({ active: bool, reason: maybe, at: time });
const hosts = list(
  shape({
    host: str,
    status: reconciliation,
    runningSha: maybe,
    verifiedAt: time,
    latestOutcome: nullable(outcome),
  }),
);
const spec = shape({
  serviceName: str,
  service: str,
  enabled: bool,
  buildCommand: maybe,
  unitName: maybe,
  wave: count,
  dependencies: list(str),
  restartPolicy: choice('halt_on_failure', 'retry_once', 'manual'),
  healthUrl: maybe,
  healthTimeoutMs: count,
  healthRetries: count,
  contractProbe: record,
  drainMetadata: record,
  metadataJson: record,
  createdAt: time,
  updatedAt: time,
});
const receipt = shape({
  receiptId: str,
  id: str,
  releaseId: str,
  host: str,
  hostId: str,
  service: str,
  attempt: count,
  fromSha: maybe,
  toSha: str,
  buildMs: nullable(count),
  drainedOk: nullable(bool),
  healthOk: nullable(bool),
  probeOk: nullable(bool),
  outcome,
  verifiedAt: time,
  detailJson: record,
  recordedAt: time,
});
export function decodeFleetReleaseStatus(value: unknown) {
  const empty = record(value, 'status').release === null;
  return shape({
    generatedAt: timestamp,
    stale: bool,
    release: nullable(shape(releaseFields)),
    merged: shape({
      state: choice('UNKNOWN', 'VERIFIED', 'PENDING'),
      sha: maybe,
      ci: shape({ state: choice('PASS', 'UNKNOWN'), runId: maybe }),
    }),
    approved,
    halt,
    running: shape({
      state: choice('NOT_STARTED', 'PARTIAL', 'RUNNING', 'HALTED', 'FAILED'),
      desiredHosts: count,
      reportedHosts: count,
      healthyHosts: count,
      failedHosts: count,
      lastReceiptAt: time,
    }),
    waves: list(
      shape({
        number: count,
        purpose: str,
        state: choice('PENDING', 'ACTIVE', 'COMPLETE', 'BLOCKED'),
        services: list(str),
        hosts: list(shape({ hostId: str, state: str, lastReceiptAt: time, error: maybe })),
      }),
    ),
    services: list(shape({
      name: str,
      desiredSha: maybe,
      runningSha: maybe,
      health: choice('DOWN', 'HEALTHY', 'DEGRADED', 'UNKNOWN'),
      status: reconciliation,
      wave: count,
      dependencies: list(str),
      hosts: (v, p) => empty && v === undefined ? [] : hosts(v, p),
    })),
    actions: shape({
      canCreate: bool,
      canPromote: bool,
      canHalt: bool,
      canRollback: bool,
      disabledReasons: list(str),
    }),
    serviceSpecs: list(spec),
    receipts: list(receipt),
  })(value, 'status');
}
export type FleetReleaseStatus = ReturnType<typeof decodeFleetReleaseStatus>;
export function decodeFleetDrainStatus(value: unknown) {
  const result = shape({
    checkedAt: timestamp,
    safeToDrain: bool,
    activeHarnessJobs: count,
    activeAttempts: count,
    activeLeases: count,
    staleLeases: count,
    totalBlockers: count,
    blockers: list(str),
    sources: shape({ harnessJobs: str, executionAttempts: str, executionLeases: str }),
  })(value, 'drain');
  const total = result.activeHarnessJobs + result.activeAttempts + result.activeLeases +
    result.staleLeases;
  if (result.totalBlockers !== total) invalid('drain.totalBlockers');
  if (result.safeToDrain !== (total === 0) || (result.safeToDrain && result.blockers.length)) {
    invalid('drain.safeToDrain');
  }
  return result;
}
export type FleetDrainStatus = ReturnType<typeof decodeFleetDrainStatus> | {
  safeToDrain: false;
  errorCode: 'SERVICE_UNAVAILABLE';
  message: string;
};
export type CreateReleaseInput = {
  mergedSha: string;
  desiredSha?: string;
  repository?: string;
  branch?: string;
  releaseKey?: string;
  minMigrationLabel?: string;
  ciRunId?: string;
  requestedBy?: string;
  reason?: string;
  wavePolicy?: Record<string, unknown>;
  idempotencyKey?: string;
};
export type PromoteReleaseInput = {
  approvedBy: string;
  expectedSourceSha?: string;
  minMigrationLabel?: string;
  ciRunId?: string;
  dryRun?: boolean;
};
export type HaltReleaseInput = { reason: string };
export type RollbackReleaseInput = {
  reason: string;
  requestedBy?: string;
  approvedBy?: string;
  autoApprove?: boolean;
  targetSha?: string;
  targetReleaseId?: string;
  idempotencyKey?: string;
};
const formatted = {
  ...releaseFields,
  releaseId: str,
  repository: str,
  branch: str,
  ciRunId: maybe,
  requestedBy: maybe,
  approvedBy: maybe,
  approvedAt: time,
  reason: maybe,
  idempotencyKey: maybe,
  rollbackOfReleaseId: maybe,
  wavePolicy: record,
  haltedReason: maybe,
  merged: shape({ state: choice('VERIFIED', 'PENDING'), sha: str, ciRunId: maybe }),
  approved,
  halt,
  createdAt: time,
  updatedAt: time,
};
const mutation = shape({ ...formatted, idempotentReplay: bool });
const dryRun = shape({ dryRun: bool, eligible: bool, release: shape(formatted) });
function errorCode(status: number, error: unknown): FleetErrorCode {
  if (status === 401 || status === 403) return 'AUTH_REQUIRED';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) {
    return error === 'gate_failed' ? 'GATE_FAILED' : error === 'halted' ? 'HALTED' : 'CONFLICT';
  }
  return status >= 500 ? 'SERVICE_UNAVAILABLE' : 'VALIDATION_FAILED';
}
export function createFleetClient(
  transport: FleetTransport = (url, init) => fetch(url, init),
  { baseUrl } = resolveFleetApiConfig(),
) {
  async function request(
    path: string,
    signal?: AbortSignal,
    body?: object,
    key?: string,
  ): Promise<unknown> {
    let response: Response;
    try {
      response = await transport(baseUrl + '/api/fleet/' + path, {
        credentials: 'same-origin',
        signal,
        method: body ? 'POST' : 'GET',
        ...(body
          ? {
            headers: {
              'Content-Type': 'application/json',
              ...(key ? { 'Idempotency-Key': key } : {}),
            },
            body: JSON.stringify(body),
          }
          : {}),
      });
    } catch (e) {
      throw new FleetApiError('NETWORK_ERROR', e instanceof Error ? e.message : String(e));
    }
    const data: unknown = await response.json().catch(() => null);
    if (!response.ok) {
      const details = data && typeof data === 'object' ? data as Record<string, unknown> : {};
      throw new FleetApiError(
        errorCode(response.status, details.error),
        typeof details.message === 'string' ? details.message : 'Fleet HTTP ' + response.status,
        response.status,
      );
    }
    return data;
  }
  const action = (id: string, name: string) => 'releases/' + encodeURIComponent(id) + '/' + name;
  return {
    async getReleaseStatus({ releaseId, hostId }: FleetFilters = {}, signal?: AbortSignal) {
      const query = new URLSearchParams({ includeServiceSpecs: 'true', includeReceipts: 'true' });
      if (releaseId) query.set('releaseId', releaseId);
      if (hostId) query.set('hostId', hostId);
      return decodeFleetReleaseStatus(await request('release-status?' + query, signal));
    },
    async getDrainStatus(signal?: AbortSignal): Promise<FleetDrainStatus> {
      try {
        return decodeFleetDrainStatus(await request('drain-status', signal));
      } catch (e) {
        if (e instanceof FleetApiError && e.status === 503) {
          return { safeToDrain: false, errorCode: 'SERVICE_UNAVAILABLE', message: e.message };
        }
        throw e;
      }
    },
    async createRelease({ idempotencyKey, ...body }: CreateReleaseInput) {
      return mutation(await request('releases', undefined, body, idempotencyKey), 'create');
    },
    async promoteRelease(id: string, body: PromoteReleaseInput) {
      const data = await request(action(id, 'promote'), undefined, body);
      return record(data, 'promote').dryRun === true
        ? dryRun(data, 'promote')
        : mutation(data, 'promote');
    },
    async haltRelease(id: string, body: HaltReleaseInput) {
      return mutation(await request(action(id, 'halt'), undefined, body), 'halt');
    },
    async rollbackRelease(id: string, { idempotencyKey, ...body }: RollbackReleaseInput) {
      return mutation(
        await request(action(id, 'rollback'), undefined, body, idempotencyKey),
        'rollback',
      );
    },
  };
}
export function reduceFleetReleaseSnapshot(
  status: FleetReleaseStatus | null,
  drain: FleetDrainStatus | null,
) {
  const newCounts = () => ({
    current: 0,
    drifted: 0,
    merged_not_approved: 0,
    unverified: 0,
    failed: 0,
  });
  const counts = newCounts();
  const running = new Set<string>();
  const byHost = new Map<string, typeof counts>();
  type Cell = {
    row?: FleetReleaseStatus['services'][number]['hosts'][number];
    receipts: FleetReleaseStatus['receipts'];
  };
  const matrix = new Map<string, Map<string, Cell>>();
  function cell(service: string, host: string): Cell {
    const cells = matrix.get(service) ?? new Map<string, Cell>();
    matrix.set(service, cells);
    const value = cells.get(host) ?? { receipts: [] };
    cells.set(host, value);
    return value;
  }
  for (const service of status?.services ?? []) {
    for (const row of service.hosts) {
      cell(service.name, row.host).row = row;
      if (row.runningSha) running.add(row.runningSha);
    }
  }
  // Receipts are newest first. A receipt alone does not establish a running SHA.
  for (const receipt of status?.receipts ?? []) {
    cell(receipt.service, receipt.host).receipts.push(receipt);
  }
  for (const cells of matrix.values()) {
    for (const [host, { row, receipts }] of cells) {
      const totals = byHost.get(host) ?? newCounts();
      const latest = row?.latestOutcome ?? receipts[0]?.outcome;
      const failed = latest && !['pass', 'skipped', 'rolled_back'].includes(latest);
      const key = failed ? 'failed' : row?.status ?? 'unverified';
      totals[key]++;
      counts[key]++;
      byHost.set(host, totals);
    }
  }
  const envelope: EpistemicEnvelope = !status
    ? 'unknown'
    : status.stale || !drain || 'errorCode' in drain
    ? 'degraded'
    : 'live';
  return {
    status,
    drain,
    envelope,
    counts,
    byHost,
    matrix,
    mergedSha: status?.merged.sha ?? null,
    desiredSha: status?.release?.desiredSha ?? null,
    approvedSha: status?.approved.state === 'APPROVED' ? status.release?.desiredSha ?? null : null,
    runningShas: [...running].sort(),
    actions: status?.actions ??
      {
        canCreate: false,
        canHalt: false,
        canRollback: false,
        canPromote: false,
        disabledReasons: ['Release status unavailable'],
      },
    safeToDrain: drain?.safeToDrain ?? false,
  };
}
export type FleetReleaseSnapshot =
  & Omit<ReturnType<typeof reduceFleetReleaseSnapshot>, 'envelope'>
  & { envelope: EpistemicEnvelope };
