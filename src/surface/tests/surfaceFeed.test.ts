/**
 * Surface feeds (P5-T): the five clients for `GET /api/feed?kind=<relic-id>`.
 *
 * Proven here:
 *  - the base URL rules match the save path: same-origin when
 *    `VITE_SURFACE_SRV_URL` is unset, trailing slash stripped, no bearer header;
 *  - each of the five kinds maps to its client, decodes one whole item into
 *    that relic's props (hierarchy turns `expandedIds` into a Set), and an
 *    empty `items: []` is success with empty props, never a 404;
 *  - a kind outside the five refuses `UNKNOWN_FEED_KIND` before any request;
 *  - a response kind mismatch, a non-ISO `fetchedAt`, a non-array `items`, two
 *    items (the whole-payload cardinality rule) and a bad item path all refuse
 *    `INVALID_PAYLOAD`/`FEED_KIND_MISMATCH` with no partial props;
 *  - optional envelope `sourceServerId`/`runId`/`digest` decode on the result,
 *    absent/empty/whitespace become undefined, and non-strings refuse
 *    `INVALID_PAYLOAD` with their path;
 *  - HTTP 400 (plain and body-coded), 401, 404 and 5xx, a transport throw and
 *    an abort map to their coded results;
 *  - an older refresh cannot overwrite a newer one, polling replaces the
 *    payload, and `stop()` aborts the in-flight request;
 *  - the dev-only handler returns the five kinds, the empty inspector case and
 *    a 400 `UNKNOWN_FEED_KIND`, and the Vite plugin is `apply: 'serve'` only.
 *
 * The transport is injected everywhere, so no test touches the network.
 */

import {
  FEED_ENVELOPE_STATES,
  SURFACE_FEED_CLIENTS,
  SURFACE_FEED_KINDS,
  SURFACE_FEED_POLL_MS,
  SurfaceFeedClient,
  SurfaceFeedError,
  fetchSurfaceFeed,
  getSurfaceFeedClient,
  isIsoTimestamp,
  resolveSurfaceFeedConfig,
  surfaceFeedUrl,
  type SurfaceFeedKind,
  type SurfaceFeedRequest,
  type SurfaceFeedResponse,
  type SurfaceFeedResult,
  type SurfaceFeedTransport,
} from '../core/surfaceFeed';
import { handleSurfaceFeedRequest, surfaceFeedDevPlugin } from '../dev/surfaceFeedDev';
import { platformHierarchyFixture } from '../fixtures/relicMountFixtures';
import { sampleGestaltPressure } from '../relics/GestaltPressureTables';
import { sampleWorkRequests } from '../relics/WorkRequestReducerBoard';
import { samplePlatformDomains } from '../relics/data-views/types';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function throwsCode(fn: () => unknown, code: string, message: string): string {
  try {
    fn();
  } catch (error) {
    if (!(error instanceof SurfaceFeedError)) {
      throw new Error(`${message}: expected SurfaceFeedError, got ${String(error)}`);
    }
    equal(error.code, code, `${message}: error code`);
    return error.message;
  }
  throw new Error(`${message}: expected a throw, but nothing was thrown`);
}

async function rejectsCode(
  fn: () => Promise<unknown>,
  code: string,
  message: string,
): Promise<string> {
  try {
    await fn();
  } catch (error) {
    if (!(error instanceof SurfaceFeedError)) {
      throw new Error(`${message}: expected SurfaceFeedError, got ${String(error)}`);
    }
    equal(error.code, code, `${message}: error code`);
    return error.message;
  }
  throw new Error(`${message}: expected a throw, but nothing was thrown`);
}

async function rejectsAbort(fn: () => Promise<unknown>, message: string): Promise<void> {
  try {
    await fn();
  } catch (error) {
    equal((error as { name?: string }).name, 'AbortError', `${message}: expected an AbortError`);
    return;
  }
  throw new Error(`${message}: expected a throw, but nothing was thrown`);
}

const ISO = '2026-12-11T05:00:00.000Z';
const config = { baseUrl: 'http://feed.test' };

function envelopeFor(kind: string, items: unknown[]): unknown {
  return { kind, fetchedAt: ISO, items };
}

const hierarchyFixture = platformHierarchyFixture();

function itemFor(
  kind: SurfaceFeedKind,
):
  | { systems: unknown; expandedIds: string[] }
  | {
      requests: unknown;
      selection: string | null;
      envelope: 'demo';
      title: string;
    }
  | {
      pressure: unknown;
      selection: null;
      expandedId: null;
      envelope: 'demo';
      title: string;
    }
  | {
      domains: unknown;
      selection: { kind: 'system'; id: string };
      envelope: 'live';
      title: string;
    }
  | { document: unknown; themeId: string } {
  switch (kind) {
    case 'relic-hierarchy-navigator':
      return { systems: hierarchyFixture.systems, expandedIds: [...hierarchyFixture.expandedIds] };
    case 'relic-wr-reducer-board':
      return {
        requests: sampleWorkRequests(),
        selection: null,
        envelope: 'demo',
        title: 'Board',
      };
    case 'relic-gestalt-pressure-tables':
      return {
        pressure: sampleGestaltPressure(),
        selection: null,
        expandedId: null,
        envelope: 'demo',
        title: 'Pressure',
      };
    case 'relic-aggregate-platform-visualizer':
      return {
        domains: samplePlatformDomains(),
        selection: { kind: 'system', id: 'sys-1' },
        envelope: 'live',
        title: 'Platform',
      };
    case 'relic-scd4-document-inspector':
      return { document: { system: { id: 'surface-ui', name: 'Surface UI' } }, themeId: 'theme-dark' };
  }
}

async function fetchWith<K extends SurfaceFeedKind>(
  kind: K,
  body: unknown,
  options: { status?: number } = {},
): Promise<{ result: SurfaceFeedResult<K>; calls: SurfaceFeedRequest[] }> {
  const calls: SurfaceFeedRequest[] = [];
  const transport: SurfaceFeedTransport = async (request) => {
    calls.push(request);
    return { status: options.status ?? 200, body: JSON.stringify(body) };
  };
  const result = await fetchSurfaceFeed(kind, { config, transport });
  return { result, calls };
}

function deferredTransport(): {
  transport: SurfaceFeedTransport;
  pending: Array<{
    request: SurfaceFeedRequest;
    resolve: (response: SurfaceFeedResponse) => void;
    reject: (error: unknown) => void;
  }>;
} {
  const pending: Array<{
    request: SurfaceFeedRequest;
    resolve: (response: SurfaceFeedResponse) => void;
    reject: (error: unknown) => void;
  }> = [];
  return {
    pending,
    transport: (request) =>
      new Promise<SurfaceFeedResponse>((resolve, reject) => {
        pending.push({ request, resolve, reject });
      }),
  };
}

const flush = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0));

export async function runSurfaceFeedConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];
  // No test may reach the network: every transport is injected. Replacing the
  // global fetch makes an accidental real call fail loudly.
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    throw new Error('the feed suite must not touch the network');
  }) as typeof fetch;

  // ── Config, URL and kind guard ───────────────────────────────────────────
  {
    equal(resolveSurfaceFeedConfig({}).baseUrl, '', 'no URL means same-origin');
    equal(resolveSurfaceFeedConfig({ VITE_SURFACE_SRV_URL: '   ' }).baseUrl, '', 'a blank URL means same-origin');
    const trimmed = resolveSurfaceFeedConfig({
      VITE_SURFACE_SRV_URL: ' http://feed.test/ ',
      VITE_SURFACE_SRV_AUTH_TOKEN: ' t0k ',
    });
    equal(trimmed.baseUrl, 'http://feed.test', 'the trailing slash is stripped');
    equal(
      Object.prototype.hasOwnProperty.call(trimmed, 'token'),
      false,
      'the feed config has no build-time token field',
    );
    equal(
      surfaceFeedUrl({ baseUrl: '' }, 'relic-wr-reducer-board'),
      '/api/feed?kind=relic-wr-reducer-board',
      'the same-origin URL is relative',
    );
    equal(
      surfaceFeedUrl({ baseUrl: 'http://feed.test' }, 'relic-scd4-document-inspector'),
      'http://feed.test/api/feed?kind=relic-scd4-document-inspector',
      'an absolute base URL is honoured',
    );
    equal(SURFACE_FEED_KINDS.length, 5, 'exactly five feed kinds');
    equal(Object.keys(SURFACE_FEED_CLIENTS).length, 5, 'exactly five clients');
    for (const kind of SURFACE_FEED_KINDS) {
      equal(getSurfaceFeedClient(kind).kind, kind, `the ${kind} client is registered`);
    }
    throwsCode(
      () => getSurfaceFeedClient('relic-nope'),
      'UNKNOWN_FEED_KIND',
      'an unknown kind has no client',
    );

    const calls: SurfaceFeedRequest[] = [];
    const transport: SurfaceFeedTransport = async (request) => {
      calls.push(request);
      return { status: 200, body: JSON.stringify(envelopeFor('relic-nope', [])) };
    };
    await rejectsCode(
      () => fetchSurfaceFeed('relic-nope' as SurfaceFeedKind, { transport }),
      'UNKNOWN_FEED_KIND',
      'a kind outside the five is refused',
    );
    equal(calls.length, 0, 'a kind outside the five makes no request');

    const envCalls: SurfaceFeedRequest[] = [];
    const envTransport: SurfaceFeedTransport = async (request) => {
      envCalls.push(request);
      return { status: 200, body: JSON.stringify(envelopeFor('relic-wr-reducer-board', [])) };
    };
    const envConfig = resolveSurfaceFeedConfig({
      VITE_SURFACE_SRV_URL: 'http://feed.test',
      VITE_SURFACE_SRV_AUTH_TOKEN: 't0k',
    });
    await fetchSurfaceFeed('relic-wr-reducer-board', { config: envConfig, transport: envTransport });
    equal(
      envCalls[0]?.headers.Authorization,
      undefined,
      'no Authorization header is sent even when a build-time token env is present',
    );
    const plain = await fetchWith('relic-wr-reducer-board', envelopeFor('relic-wr-reducer-board', []));
    equal(plain.calls[0]?.headers.Authorization, undefined, 'no Authorization header is sent');
    equal(plain.calls[0]?.method, 'GET', 'the feed is a GET');
  }

  // ── Each client decodes one item and an empty result ─────────────────────
  {
    const hierarchy = await fetchWith(
      'relic-hierarchy-navigator',
      envelopeFor('relic-hierarchy-navigator', [itemFor('relic-hierarchy-navigator')]),
    );
    equal(
      hierarchy.result.props.systems.length,
      hierarchyFixture.systems.length,
      'the hierarchy client decodes its systems',
    );
    ok(hierarchy.result.props.expandedIds instanceof Set, 'expandedIds is decoded into a Set');
    equal(
      hierarchy.result.props.expandedIds.has([...hierarchyFixture.expandedIds][0] as string),
      true,
      'the expanded ids survive the wire form',
    );
    equal(
      hierarchy.calls[0]?.url,
      'http://feed.test/api/feed?kind=relic-hierarchy-navigator',
      'the hierarchy client targets its kind',
    );
    const hierarchyItemEnvelope = await fetchWith(
      'relic-hierarchy-navigator',
      envelopeFor('relic-hierarchy-navigator', [
        { ...itemFor('relic-hierarchy-navigator'), envelope: 'live' },
      ]),
    );
    equal(
      hierarchyItemEnvelope.result.props.envelope,
      'live',
      'a hierarchy item envelope is carried through',
    );
    const hierarchyResponseEnvelope = await fetchWith('relic-hierarchy-navigator', {
      ...(envelopeFor('relic-hierarchy-navigator', [
        itemFor('relic-hierarchy-navigator'),
      ]) as Record<string, unknown>),
      envelope: 'demo',
    });
    equal(
      hierarchyResponseEnvelope.result.props.envelope,
      'demo',
      'a response envelope flows into hierarchy props',
    );
    const hierarchyEmpty = await fetchWith(
      'relic-hierarchy-navigator',
      envelopeFor('relic-hierarchy-navigator', []),
    );
    equal(hierarchyEmpty.result.props.systems.length, 0, 'an empty hierarchy result has no systems');
    equal(hierarchyEmpty.result.props.expandedIds.size, 0, 'an empty hierarchy result has an empty Set');
    equal(hierarchyEmpty.result.props.envelope, undefined, 'an empty hierarchy result without an envelope stays unknown');

    const wr = await fetchWith(
      'relic-wr-reducer-board',
      envelopeFor('relic-wr-reducer-board', [itemFor('relic-wr-reducer-board')]),
    );
    equal(
      wr.result.props.requests.length,
      sampleWorkRequests().length,
      'the board client decodes its requests',
    );
    equal(wr.result.props.envelope, 'demo', 'the board envelope is carried through');
    equal(wr.result.props.selection, null, 'the board selection is carried through');
    const wrEmpty = await fetchWith('relic-wr-reducer-board', envelopeFor('relic-wr-reducer-board', []));
    equal(wrEmpty.result.props.requests.length, 0, 'an empty board result has no requests');
    equal(wrEmpty.result.props.envelope, undefined, 'an empty board without an envelope stays unknown');

    const gestalt = await fetchWith(
      'relic-gestalt-pressure-tables',
      envelopeFor('relic-gestalt-pressure-tables', [itemFor('relic-gestalt-pressure-tables')]),
    );
    equal(
      gestalt.result.props.pressure.services.length,
      sampleGestaltPressure().services.length,
      'the pressure client decodes its services',
    );
    equal(gestalt.result.props.expandedId, null, 'the pressure expansion is carried through');
    const gestaltEmpty = await fetchWith(
      'relic-gestalt-pressure-tables',
      envelopeFor('relic-gestalt-pressure-tables', []),
    );
    equal(gestaltEmpty.result.props.pressure.packages.length, 0, 'an empty pressure result has no packages');
    equal(gestaltEmpty.result.props.envelope, undefined, 'an empty pressure result without an envelope stays unknown');
    equal(gestaltEmpty.result.props.pressure.jobs.length, 0, 'an empty pressure result has no jobs');

    const aggregate = await fetchWith(
      'relic-aggregate-platform-visualizer',
      envelopeFor('relic-aggregate-platform-visualizer', [itemFor('relic-aggregate-platform-visualizer')]),
    );
    equal(
      aggregate.result.props.domains.systems.length,
      samplePlatformDomains().systems.length,
      'the aggregate client decodes its domains',
    );
    equal(aggregate.result.props.selection?.kind, 'system', 'the aggregate selection is carried through');
    const aggregateEmpty = await fetchWith(
      'relic-aggregate-platform-visualizer',
      envelopeFor('relic-aggregate-platform-visualizer', []),
    );
    equal(aggregateEmpty.result.props.domains.services.length, 0, 'an empty aggregate result has no services');
    equal(aggregateEmpty.result.props.domains.deployments.length, 0, 'an empty aggregate result has no deployments');
    equal(aggregateEmpty.result.props.envelope, undefined, 'an empty aggregate result without an envelope stays unknown');

    const scd4 = await fetchWith(
      'relic-scd4-document-inspector',
      envelopeFor('relic-scd4-document-inspector', [itemFor('relic-scd4-document-inspector')]),
    );
    equal(scd4.result.props.document?.system.id, 'surface-ui', 'the inspector client decodes its document');
    equal(scd4.result.props.themeId, 'theme-dark', 'the inspector theme is carried through');
    const scd4ItemEnvelope = await fetchWith(
      'relic-scd4-document-inspector',
      envelopeFor('relic-scd4-document-inspector', [
        { ...itemFor('relic-scd4-document-inspector'), envelope: 'live' },
      ]),
    );
    equal(
      scd4ItemEnvelope.result.props.envelope,
      'live',
      'an inspector item envelope is carried through',
    );
    const scd4Empty = await fetchWith(
      'relic-scd4-document-inspector',
      envelopeFor('relic-scd4-document-inspector', []),
    );
    equal(scd4Empty.result.props.document, undefined, 'an empty inspector result has no document');
    equal(scd4Empty.result.props.envelope, undefined, 'an empty inspector result without an envelope stays unknown');

    logs.push('clients: five kinds decode one item into props; empty is success with empty props');
  }

  // ── Feed envelope provenance ─────────────────────────────────────────────
  {
    const kind = 'relic-wr-reducer-board' as const;
    const withProvenance = await fetchWith(kind, {
      kind,
      fetchedAt: ISO,
      sourceServerId: 'feed-source-srv',
      runId: 'feed-run-1',
      digest: 'sha256:feeddigest',
      items: [],
    });
    equal(withProvenance.result.sourceServerId, 'feed-source-srv', 'envelope sourceServerId decodes');
    equal(withProvenance.result.runId, 'feed-run-1', 'envelope runId decodes');
    equal(withProvenance.result.digest, 'sha256:feeddigest', 'envelope digest decodes');

    const absent = await fetchWith(kind, envelopeFor(kind, []));
    equal(absent.result.sourceServerId, undefined, 'absent sourceServerId stays undefined');
    equal(absent.result.runId, undefined, 'absent runId stays undefined');
    equal(absent.result.digest, undefined, 'absent digest stays undefined');

    const empty = await fetchWith(kind, {
      kind,
      fetchedAt: ISO,
      sourceServerId: '',
      runId: '   ',
      digest: null,
      items: [],
    });
    equal(empty.result.sourceServerId, undefined, 'empty sourceServerId is absent');
    equal(empty.result.runId, undefined, 'whitespace-only runId is absent');
    equal(empty.result.digest, undefined, 'null digest is absent');

    const badSource = await rejectsCode(
      () =>
        fetchWith(kind, { kind, fetchedAt: ISO, sourceServerId: 7, items: [] }).then((r) => r.result),
      'INVALID_PAYLOAD',
      'a non-string sourceServerId',
    );
    ok(badSource.includes('response.sourceServerId'), 'the source refusal names its path');
    const badRun = await rejectsCode(
      () =>
        fetchWith(kind, { kind, fetchedAt: ISO, runId: true, items: [] }).then((r) => r.result),
      'INVALID_PAYLOAD',
      'a non-string runId',
    );
    ok(badRun.includes('response.runId'), 'the run refusal names its path');
    const badDigest = await rejectsCode(
      () =>
        fetchWith(kind, { kind, fetchedAt: ISO, digest: {}, items: [] }).then((r) => r.result),
      'INVALID_PAYLOAD',
      'a non-string digest',
    );
    ok(badDigest.includes('response.digest'), 'the digest refusal names its path');
    logs.push('provenance: envelope source/run/digest decode, empty is absent, non-strings refuse');
  }

  // ── Envelope and item refusals ───────────────────────────────────────────
  {
    const kind = 'relic-wr-reducer-board' as const;
    const item = itemFor(kind);

    const mismatch = await rejectsCode(
      () => fetchWith(kind, envelopeFor('relic-aggregate-platform-visualizer', [item])).then((r) => r.result),
      'FEED_KIND_MISMATCH',
      'a response for another kind',
    );
    ok(mismatch.includes('does not match'), 'the mismatch message names the drift');

    const badTimestamp = await rejectsCode(
      () => fetchWith(kind, { kind, fetchedAt: 'yesterday', items: [] }).then((r) => r.result),
      'INVALID_PAYLOAD',
      'a non-ISO fetchedAt',
    );
    ok(badTimestamp.includes('response.fetchedAt'), 'the timestamp refusal names its path');

    const badItems = await rejectsCode(
      () => fetchWith(kind, { kind, fetchedAt: ISO, items: {} }).then((r) => r.result),
      'INVALID_PAYLOAD',
      'a non-array items field',
    );
    ok(badItems.includes('response.items'), 'the items refusal names its path');

    const tooMany = await rejectsCode(
      () => fetchWith(kind, envelopeFor(kind, [item, item])).then((r) => r.result),
      'INVALID_PAYLOAD',
      'two whole payloads',
    );
    ok(tooMany.includes('items[1]'), 'the cardinality refusal names items[1]');

    const badItem = JSON.parse(JSON.stringify(item)) as { requests: Array<{ status: string }> };
    badItem.requests[0]!.status = 'not-a-status';
    const badStatus = await rejectsCode(
      () => fetchWith(kind, envelopeFor(kind, [badItem])).then((r) => r.result),
      'INVALID_PAYLOAD',
      'a bad item field',
    );
    ok(
      badStatus.includes('items[0].requests[0].status'),
      'the item refusal names the index and field path',
    );

    const badJson = await rejectsCode(
      () =>
        fetchSurfaceFeed(kind, {
          config,
          transport: async () => ({ status: 200, body: '{not json' }),
        }),
      'INVALID_PAYLOAD',
      'a non-JSON body',
    );
    ok(badJson.includes('response'), 'the JSON refusal names the response');
  }

  // ── HTTP, network and abort mapping ──────────────────────────────────────
  {
    const kind = 'relic-wr-reducer-board' as const;
    const bodyCoded = await rejectsCode(
      () =>
        fetchSurfaceFeed(kind, {
          config,
          transport: async () => ({
            status: 400,
            body: JSON.stringify({ code: 'UNKNOWN_FEED_KIND', message: 'no such kind' }),
          }),
        }),
      'UNKNOWN_FEED_KIND',
      'a 400 that names an unknown kind',
    );
    ok(bodyCoded.includes('400'), 'the coded 400 keeps its status');

    await rejectsCode(
      () =>
        fetchSurfaceFeed(kind, {
          config,
          transport: async () => ({ status: 400, body: 'bad request' }),
        }),
      'INVALID_PAYLOAD',
      'a plain 400',
    );
    await rejectsCode(
      () =>
        fetchSurfaceFeed(kind, {
          config,
          transport: async () => ({ status: 401, body: 'nope' }),
        }),
      'AUTH_REQUIRED',
      'a 401',
    );
    await rejectsCode(
      () =>
        fetchSurfaceFeed(kind, {
          config,
          transport: async () => ({ status: 404, body: 'missing' }),
        }),
      'FEED_NOT_FOUND',
      'a 404',
    );
    await rejectsCode(
      () =>
        fetchSurfaceFeed(kind, {
          config,
          transport: async () => ({ status: 503, body: 'down' }),
        }),
      'SERVICE_UNAVAILABLE',
      'a 503',
    );
    await rejectsCode(
      () =>
        fetchSurfaceFeed(kind, {
          config,
          transport: async () => {
            throw new Error('offline');
          },
        }),
      'NETWORK_ERROR',
      'a transport throw',
    );

    const controller = new AbortController();
    controller.abort();
    await rejectsAbort(
      () =>
        fetchSurfaceFeed(kind, {
          config,
          signal: controller.signal,
          transport: async () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            throw error;
          },
        }),
      'an abort is rethrown',
    );
  }

  // ── Refresh sequence and polling ─────────────────────────────────────────
  {
    const kind = 'relic-wr-reducer-board' as const;
    const { transport, pending } = deferredTransport();
    const client = new SurfaceFeedClient(kind, { config, transport });

    const first = client.refresh();
    const second = client.refresh();
    equal(pending.length, 2, 'two refreshes are in flight');
    const firstItem = itemFor(kind) as { requests: unknown; selection: string | null; envelope: 'demo'; title: string };
    const secondItem = { ...firstItem, selection: 'wr-2' };

    pending[0]!.resolve({
      status: 200,
      body: JSON.stringify(envelopeFor(kind, [firstItem])),
    });
    const stale = await first;
    equal(stale, null, 'an older response cannot overwrite a newer one');

    pending[1]!.resolve({
      status: 200,
      body: JSON.stringify(envelopeFor(kind, [secondItem])),
    });
    const fresh = await second;
    ok(fresh !== null, 'the newer response applies');
    equal(fresh?.props.selection, 'wr-2', 'the newer payload wins');

    // Polling: immediate tick, replace per tick, and stop aborts in flight.
    const scheduled: Array<() => void> = [];
    const cleared: unknown[] = [];
    const scheduler = {
      set(callback: () => void, _ms: number) {
        scheduled.push(callback);
        return scheduled.length;
      },
      clear(handle: unknown) {
        cleared.push(handle);
      },
    };
    const { transport: pollTransport, pending: pollPending } = deferredTransport();
    const pollClient = new SurfaceFeedClient(kind, { config, transport: pollTransport });
    const seen: string[] = [];
    const errors: string[] = [];
    const stop = pollClient.startPolling(
      (result) => seen.push(result.fetchedAt),
      (error) => errors.push(error.code),
      { intervalMs: SURFACE_FEED_POLL_MS, scheduler },
    );

    equal(pollPending.length, 1, 'polling starts immediately');
    pollPending[0]!.resolve({
      status: 200,
      body: JSON.stringify(envelopeFor(kind, [firstItem])),
    });
    await flush();
    equal(seen.length, 1, 'the first tick reports a result');
    equal(scheduled.length, 1, 'the next tick is scheduled');

    scheduled[0]!();
    await flush();
    equal(pollPending.length, 2, 'the next tick requests again');
    pollPending[1]!.resolve({
      status: 200,
      body: JSON.stringify(envelopeFor(kind, [secondItem])),
    });
    await flush();
    equal(seen.length, 2, 'the second tick replaces the payload');

    // A refused payload must not replace the last good result.
    scheduled[1]!();
    await flush();
    pollPending[2]!.resolve({
      status: 200,
      body: JSON.stringify(envelopeFor(kind, [firstItem, secondItem])),
    });
    await flush();
    equal(errors[0], 'INVALID_PAYLOAD', 'a two-item payload reports INVALID_PAYLOAD');
    equal(seen.length, 2, 'a refused payload leaves the last good result in place');

    stop();
    equal(cleared.length > 0, true, 'stop clears the scheduled tick');
    equal(errors.length, 1, 'only the refused payload was reported');

    const { transport: abortTransport, pending: abortPending } = deferredTransport();
    const abortClient = new SurfaceFeedClient(kind, { config, transport: abortTransport });
    const abortedSeen: string[] = [];
    const stopAbort = abortClient.startPolling(
      (result) => abortedSeen.push(result.fetchedAt),
      () => undefined,
      { scheduler },
    );
    equal(abortPending.length, 1, 'the abort test has one request in flight');
    stopAbort();
    equal(abortPending[0]!.request.signal?.aborted, true, 'stop aborts the in-flight request');
    const abortError = new Error('aborted');
    abortError.name = 'AbortError';
    abortPending[0]!.reject(abortError);
    await flush();
    equal(abortedSeen.length, 0, 'an aborted tick reports nothing');

    logs.push('refresh: an older response is stale, the newer one wins; polling replaces; stop aborts');
  }

  // ── Dev handler and production exclusion ─────────────────────────────────
  {
    for (const kind of SURFACE_FEED_KINDS) {
      const handled = handleSurfaceFeedRequest(kind);
      equal(handled.status, 200, `the dev handler answers ${kind}`);
      const body = handled.body as { kind?: string; fetchedAt?: string; items?: unknown[] };
      equal(body.kind, kind, 'the dev envelope names the kind');
      equal(isIsoTimestamp(body.fetchedAt ?? ''), true, 'the dev envelope has an ISO fetchedAt');
      const rawBody = body as Record<string, unknown>;
      ok(
        !('sourceServerId' in rawBody) && !('runId' in rawBody) && !('digest' in rawBody),
        'the dev envelope emits no provenance fields',
      );
      if (kind === 'relic-scd4-document-inspector') {
        equal(body.items?.length, 0, 'the inspector kind is the empty case');
      } else {
        equal(body.items?.length, 1, 'the other kinds carry one payload');
      }
      equal((body as Record<string, unknown>).envelope, 'demo', 'the dev envelope declares demo');
      const fetched = await fetchSurfaceFeed(kind, {
        config,
        transport: async () => ({ status: 200, body: JSON.stringify(handled.body) }),
      });
      equal(fetched.kind, kind, `the ${kind} client accepts the dev payload`);
      equal(
        (fetched.props as { envelope?: unknown }).envelope,
        'demo',
        `the ${kind} client decodes the dev demo envelope`,
      );
    }

    const unknown = handleSurfaceFeedRequest('relic-nope');
    equal(unknown.status, 400, 'an unknown kind is a 400');
    equal((unknown.body as { code?: string }).code, 'UNKNOWN_FEED_KIND', 'the 400 carries the code');
    const missing = handleSurfaceFeedRequest(null);
    equal(missing.status, 400, 'a missing kind is a 400');

    equal(surfaceFeedDevPlugin().apply, 'serve', 'the dev feed plugin is serve-only');
    equal(FEED_ENVELOPE_STATES.includes('demo'), true, 'the demo envelope is part of the contract');
  }

  globalThis.fetch = originalFetch;
  logs.push('surface/feed: 6 groups passed');
  return { allPassed: true, logs };
}
