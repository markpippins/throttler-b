import assert from 'node:assert/strict';
import { act, createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  type FleetReleaseController,
  FleetReleaseProvider,
  useFleetReleaseContext,
} from '../core/fleetReleaseContext';
import type { FleetScheduler, FleetTransport } from '../core/fleetReleaseClient';
import { FleetReleaseContextMount } from '../components/FleetReleaseContextMount';
import { fleetStatus, written } from './fleetReleaseClient.test';
import { withDom } from './relicInteractionDom.test';

export async function runFleetContext() {
  let context!: FleetReleaseController;
  function Probe() {
    context = useFleetReleaseContext();
    return h(FleetReleaseContextMount);
  }
  let tick: (() => void) | undefined;
  const scheduler: FleetScheduler = (run, delay) => {
    assert.equal(delay, 15000);
    tick = run;
    return () => {
      tick = undefined;
    };
  };
  let reads = 0, posts = 0, drains = 0;
  let fatal = false;
  let conflict = false;
  let resolveFirst!: (response: Response) => void;
  const first = new Promise<Response>((resolve) => {
    resolveFirst = resolve;
  });
  const signals: AbortSignal[] = [];
  const transport: FleetTransport = async (url, init) => {
    if (init.method === 'POST') {
      posts++;
      return conflict
        ? Response.json({ error: 'conflict', message: 'release locked' }, { status: 409 })
        : Response.json(written, { status: 201 });
    }
    if (url.endsWith('drain-status')) {
      drains++;
      return Response.json({ message: 'leases offline' }, { status: 503 });
    }
    signals.push(init.signal!);
    reads++;
    if (reads === 1) return first;
    return fatal
      ? Response.json({ message: 'refused' }, { status: 403 })
      : Response.json(fleetStatus);
  };
  const tree = (hostId?: string) =>
    h(FleetReleaseProvider, { transport, scheduler, hostId, children: h(Probe) });
  const html = renderToStaticMarkup(tree());
  assert.match(html, /UNKNOWN/);
  assert.match(html, /Loading/);
  assert.equal(reads + drains, 0);
  await withDom(async (window) => {
    const { createRoot } = await import('react-dom/client');
    const document = window.document as unknown as Document;
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    const scope = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };
    const previous = scope.IS_REACT_ACT_ENVIRONMENT;
    scope.IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => root.render(tree()));
      assert.equal(drains, 1);
      await act(async () => context.refresh());
      assert.ok(signals[0].aborted);
      await act(async () => resolveFirst(Response.json({ ...fleetStatus, release: null })));
      assert.equal(context.snapshot.status?.release?.id, 'r1');
      assert.equal(context.drainError?.code, 'SERVICE_UNAVAILABLE');
      assert.equal(context.snapshot.envelope, 'degraded');
      for (const text of ['DEGRADED', 'Wave 1', 'east', '#1 pass', 'leases offline', 'ccccccc']) {
        assert.ok(container.textContent?.includes(text), text);
      }
      const button = (name: string) =>
        Array.from(container.querySelectorAll('button')).find((b) => b.textContent === name)!;
      await act(async () => container.querySelector<HTMLButtonElement>('td button')!.click());
      assert.equal(
        container.querySelector('[data-testid="inspector-envelope"]')?.textContent?.trim(),
        'degraded',
      );
      assert.ok(button('Rollback').disabled);
      await act(async () => button('Promote').click());
      assert.ok(container.querySelector('input[name=approvedBy]'));
      assert.equal(posts, 0);
      await act(async () => {
        tick?.();
      });
      assert.equal(reads, 3);
      await act(async () => {
        assert.equal(await context.rollbackRelease({ reason: 'bad' }), false);
      });
      assert.equal(posts, 0);
      await act(async () => {
        const a = context.createRelease({ mergedSha: 'aaaaaaa' });
        assert.equal(await context.haltRelease({ reason: 'wait' }), false);
        assert.ok(await a);
      });
      assert.equal(posts, 1);
      assert.equal(reads, 4);
      conflict = true;
      await act(async () => {
        await context.promoteRelease({ approvedBy: 'ops' });
      });
      assert.equal(context.actionError?.message, 'release locked');
      assert.equal(reads, 4);
      await act(async () => context.clearActionError());
      assert.equal(context.actionError, null);
      fatal = true;
      await act(async () => {
        tick?.();
      });
      assert.equal(context.error?.code, 'AUTH_REQUIRED');
      assert.equal(tick, undefined);
      assert.equal(context.snapshot.envelope, 'unknown');
      fatal = false;
      await act(async () => root.render(tree('west')));
      assert.ok(tick);
      await act(async () => root.render(tree('east')));
      assert.ok(signals.at(-2)?.aborted);
    } finally {
      await act(async () => root.unmount());
      scope.IS_REACT_ACT_ENVIRONMENT = previous;
    }
    assert.ok(signals.at(-1)?.aborted);
    assert.equal(tick, undefined);
  });
  return {
    allPassed: true,
    logs: ['Fleet SSR, polling lifecycle, action guards and board DOM passed'],
  };
}
