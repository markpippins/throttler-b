import assert from 'node:assert/strict';
import {
  createFleetClient,
  decodeFleetDrainStatus,
  decodeFleetReleaseStatus,
  reduceFleetReleaseSnapshot,
  resolveFleetApiConfig,
} from '../core/fleetReleaseClient';

const now = '2026-12-20T12:00:00Z';
const desiredSha = 'aaaaaaa';
const mergedSha = 'bbbbbbb';
const release = {
  id: 'r1',
  releaseKey: 'main@aaaaaaa',
  sourceSha: desiredSha,
  desiredSha,
  mergedSha,
  state: 'draft',
  status: 'DRAFT',
  minMigrationLabel: null,
};
const approved = { state: 'PENDING', by: null, at: null };
const halt = { active: false, reason: null, at: null };
export const written = {
  ...release,
  releaseId: 'r1',
  repository: 'repo',
  branch: 'main',
  requestedBy: null,
  approvedBy: null,
  approvedAt: null,
  reason: null,
  idempotencyKey: null,
  rollbackOfReleaseId: null,
  wavePolicy: {},
  haltedReason: null,
  ciRunId: null,
  merged: { state: 'PENDING', sha: mergedSha, ciRunId: null },
  approved,
  halt,
  createdAt: now,
  updatedAt: now,
  idempotentReplay: false,
};
export const fleetStatus = {
  generatedAt: now,
  stale: false,
  release,
  approved,
  halt,
  merged: { state: 'PENDING', sha: mergedSha, ci: { state: 'UNKNOWN', runId: null } },
  running: {
    state: 'PARTIAL',
    desiredHosts: 2,
    reportedHosts: 2,
    healthyHosts: 1,
    failedHosts: 0,
    lastReceiptAt: now,
  },
  actions: {
    canCreate: true,
    canPromote: true,
    canHalt: true,
    canRollback: false,
    disabledReasons: [],
  },
  waves: [{
    number: 1,
    purpose: 'apis',
    services: ['api'],
    state: 'ACTIVE',
    hosts: [{ hostId: 'east', state: 'CURRENT', lastReceiptAt: now, error: null }],
  }],
  services: [{
    name: 'api',
    wave: 1,
    dependencies: [],
    health: 'DEGRADED',
    status: 'drifted',
    desiredSha,
    runningSha: desiredSha,
    hosts: [
      {
        host: 'east',
        runningSha: desiredSha,
        status: 'current',
        latestOutcome: 'pass',
        verifiedAt: now,
      },
      {
        host: 'west',
        runningSha: 'ccccccc',
        status: 'drifted',
        latestOutcome: null,
        verifiedAt: now,
      },
    ],
  }],
  serviceSpecs: [{
    service: 'api',
    serviceName: 'api',
    wave: 1,
    dependencies: [],
    enabled: true,
    buildCommand: null,
    unitName: null,
    restartPolicy: 'manual',
    healthUrl: null,
    healthTimeoutMs: 100,
    healthRetries: 1,
    contractProbe: {},
    drainMetadata: {},
    metadataJson: {},
    createdAt: now,
    updatedAt: now,
  }],
  receipts: [{
    receiptId: 'a',
    id: 'a',
    releaseId: 'r1',
    host: 'east',
    hostId: 'east',
    service: 'api',
    attempt: 1,
    fromSha: null,
    toSha: desiredSha,
    buildMs: null,
    drainedOk: true,
    healthOk: true,
    probeOk: null,
    outcome: 'pass',
    verifiedAt: now,
    detailJson: {},
    recordedAt: now,
  }],
};
const drain = {
  checkedAt: now,
  safeToDrain: false,
  activeHarnessJobs: 1,
  activeAttempts: 0,
  activeLeases: 0,
  staleLeases: 0,
  totalBlockers: 1,
  blockers: ['busy'],
  sources: { harnessJobs: 'jobs', executionAttempts: 'attempts', executionLeases: 'leases' },
};
export async function runFleetClient() {
  assert.equal(resolveFleetApiConfig({}).baseUrl, '');
  assert.equal(resolveFleetApiConfig({ VITE_SURFACE_SRV_URL: '/fallback/' }).baseUrl, '/fallback');
  assert.equal(
    resolveFleetApiConfig({ VITE_NEBULA_SRV_URL: '/fleet/', VITE_SURFACE_SRV_URL: '/ignored' })
      .baseUrl,
    '/fleet',
  );
  const empty = decodeFleetReleaseStatus({
    ...fleetStatus,
    release: null,
    services: [{
      ...fleetStatus.services[0],
      hosts: undefined,
      desiredSha: null,
      runningSha: null,
      status: 'unverified',
    }],
    receipts: [],
    waves: [],
    merged: { ...fleetStatus.merged, state: 'UNKNOWN', sha: null },
  });
  assert.deepEqual(empty.services[0].hosts, []);
  const parsed = decodeFleetReleaseStatus(fleetStatus);
  assert.throws(
    () =>
      decodeFleetReleaseStatus({
        ...fleetStatus,
        receipts: [{ ...fleetStatus.receipts[0], outcome: 'ok' }],
      }),
    /receipts\[0\].outcome/,
  );
  assert.throws(
    () => decodeFleetReleaseStatus({ ...fleetStatus, actions: {} }),
    /actions.canCreate/,
  );
  assert.throws(() => decodeFleetDrainStatus({ ...drain, activeAttempts: -1 }), /activeAttempts/);
  const snapshot = reduceFleetReleaseSnapshot(parsed, decodeFleetDrainStatus(drain));
  assert.equal(snapshot.envelope, 'live');
  assert.equal(snapshot.safeToDrain, false);
  assert.deepEqual([
    snapshot.mergedSha,
    snapshot.desiredSha,
    snapshot.approvedSha,
    snapshot.runningShas,
  ], [mergedSha, desiredSha, null, [desiredSha, 'ccccccc']]);
  assert.equal(snapshot.byHost.get('west')?.drifted, 1);
  assert.equal(snapshot.counts.current, 1);
  const receiptOnly = decodeFleetReleaseStatus({
    ...fleetStatus,
    receipts: [{
      ...fleetStatus.receipts[0],
      host: 'north',
      hostId: 'north',
      outcome: 'health_failed',
    }],
  });
  assert.equal(reduceFleetReleaseSnapshot(receiptOnly, null).byHost.get('north')?.failed, 1);
  assert.throws(() => decodeFleetDrainStatus({ ...drain, safeToDrain: true }), /drain.safeToDrain/);
  assert.equal(reduceFleetReleaseSnapshot(null, null).envelope, 'unknown');
  const calls: { url: string; init: RequestInit }[] = [];
  let code = 201;
  const client = createFleetClient(async (url, init) => {
    calls.push({ url, init });
    assert.equal(init.credentials, 'same-origin');
    if (url.includes('release-status')) return Response.json(fleetStatus);
    if (url.endsWith('drain-status')) return Response.json({ message: 'offline' }, { status: 503 });
    return Response.json(
      code >= 400
        ? { error: 'gate_failed', message: 'denied' }
        : { ...written, idempotentReplay: code === 200 },
      { status: code },
    );
  }, { baseUrl: '' });
  await client.getReleaseStatus({ releaseId: 'r1', hostId: 'a b' });
  assert.equal(
    calls[0].url,
    '/api/fleet/release-status?includeServiceSpecs=true&includeReceipts=true&releaseId=r1&hostId=a+b',
  );
  assert.deepEqual(await client.getDrainStatus(), {
    safeToDrain: false,
    errorCode: 'SERVICE_UNAVAILABLE',
    message: 'offline',
  });
  assert.equal(
    (await client.createRelease({ mergedSha, idempotencyKey: 'abc' })).idempotentReplay,
    false,
  );
  assert.equal(new Headers(calls[2].init.headers).get('Idempotency-Key'), 'abc');
  assert.equal(calls[2].init.body, JSON.stringify({ mergedSha }));
  code = 200;
  assert.equal((await client.createRelease({ mergedSha })).idempotentReplay, true);
  await client.rollbackRelease('r1', {
    reason: 'broken',
    targetSha: desiredSha,
    idempotencyKey: 'back',
  });
  assert.equal(new Headers(calls[4].init.headers).get('Idempotency-Key'), 'back');
  code = 400;
  await assert.rejects(client.haltRelease('r1', { reason: '' }), { code: 'VALIDATION_FAILED' });
  code = 409;
  await assert.rejects(client.promoteRelease('r1', { approvedBy: 'ops' }), {
    code: 'GATE_FAILED',
    message: 'denied',
  });
  return {
    allPassed: true,
    logs: ['Fleet configuration, wire validation, reconciliation and mutation contracts passed'],
  };
}
