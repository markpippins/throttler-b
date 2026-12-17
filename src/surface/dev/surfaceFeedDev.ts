/**
 * Dev-only feed fixtures for the five ruled relics.
 *
 * No surface feed server exists in this repository. The production clients
 * target `VITE_SURFACE_SRV_URL` (same-origin when unset); this module gives the
 * Vite dev server a same-origin `/api/feed?kind=<relic-id>` so the live
 * checkout can be exercised end to end. It is wired through
 * `surfaceFeedDevPlugin().apply === 'serve'`, so it is absent from the
 * production build, and it is never imported by application code.
 *
 * The payloads reuse the existing deterministic fixtures. They are labelled
 * `envelope: 'demo'` rather than pretending to be live. The inspector kind is
 * deliberately empty (`items: []`): it is the decision's empty case, and an
 * empty result must be a 200 success, not a 404.
 */

import type { Plugin } from 'vite';

import { platformHierarchyFixture } from '../fixtures/relicMountFixtures';
import { sampleWorkRequests } from '../relics/WorkRequestReducerBoard';
import { sampleGestaltPressure } from '../relics/GestaltPressureTables';
import { samplePlatformDomains } from '../relics/data-views/types';
import {
  SURFACE_FEED_KINDS,
  isSurfaceFeedKind,
  type SurfaceFeedKind,
} from '../core/surfaceFeed';

export interface SurfaceFeedDevResponse {
  status: number;
  body: unknown;
}

function envelope(kind: SurfaceFeedKind, items: unknown[]): unknown {
  return { kind, fetchedAt: new Date().toISOString(), items, envelope: 'demo' };
}

/**
 * Pure dev response builder. Exported so the conformance suite can prove the
 * five kinds, the empty inspector case and the unknown-kind 400 without a live
 * server.
 */
export function handleSurfaceFeedRequest(kind: string | null): SurfaceFeedDevResponse {
  if (kind === null || !isSurfaceFeedKind(kind)) {
    return {
      status: 400,
      body: {
        code: 'UNKNOWN_FEED_KIND',
        message: `unknown feed kind ${JSON.stringify(kind)} (expected one of ${SURFACE_FEED_KINDS.join(', ')})`,
      },
    };
  }

  switch (kind) {
    case 'relic-hierarchy-navigator': {
      const fixture = platformHierarchyFixture();
      return {
        status: 200,
        body: envelope(kind, [
          { systems: fixture.systems, expandedIds: [...fixture.expandedIds] },
        ]),
      };
    }
    case 'relic-wr-reducer-board':
      return {
        status: 200,
        body: envelope(kind, [
          {
            requests: sampleWorkRequests(),
            selection: null,
            envelope: 'demo',
            title: 'WorkRequest Reducer Board (dev fixture)',
          },
        ]),
      };
    case 'relic-gestalt-pressure-tables':
      return {
        status: 200,
        body: envelope(kind, [
          {
            pressure: sampleGestaltPressure(),
            selection: null,
            expandedId: null,
            envelope: 'demo',
            title: 'Gestalt Pressure Tables (dev fixture)',
          },
        ]),
      };
    case 'relic-aggregate-platform-visualizer':
      return {
        status: 200,
        body: envelope(kind, [
          {
            domains: samplePlatformDomains(),
            selection: null,
            envelope: 'demo',
            title: 'Aggregate Platform (dev fixture)',
          },
        ]),
      };
    case 'relic-scd4-document-inspector':
      return { status: 200, body: envelope(kind, []) };
  }
}

/**
 * Vite plugin for the dev feed. `apply: 'serve'` keeps it out of the production
 * build; the middleware answers only `/api/feed` and passes every other path
 * through.
 */
export function surfaceFeedDevPlugin(): Plugin {
  return {
    name: 'nexus-surface-feed-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const requestUrl = request.url;
        if (requestUrl === undefined || !requestUrl.startsWith('/api/feed')) {
          next();
          return;
        }
        const url = new URL(requestUrl, 'http://localhost');
        const result = handleSurfaceFeedRequest(url.searchParams.get('kind'));
        response.statusCode = result.status;
        response.setHeader('Content-Type', 'application/json; charset=utf-8');
        response.setHeader('Cache-Control', 'no-store');
        response.end(JSON.stringify(result.body));
      });
    },
  };
}
