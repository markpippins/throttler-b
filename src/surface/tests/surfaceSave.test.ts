/**
 * Surface save (P5-R): save an edit on the resolved target, then publish.
 *
 * Proven here:
 *  - saving a library target replaces that entry's bundle and keeps its id and
 *    name; the edit is present after a reload and the input is untouched;
 *  - a target that disappeared after resolution refuses `LIBRARY_NOT_FOUND`,
 *    a corrupt library `LIBRARY_INVALID`, and a model from another surface
 *    `UNKNOWN_TARGET` — none of them writes;
 *  - two library entries that share a DesignIR surface id are never confused:
 *    a save into either refuses `AMBIGUOUS_TARGET` and writes nothing;
 *  - a duplicated surface mints its own DesignIR identity, so a unique source
 *    and its copy both save, and the guard still refuses any shared pair;
 *  - the one-time migration makes a pre-existing shared pair saveable;
 *  - a draft target creates a new entry, and a missing or duplicate name
 *    refuses with the library's existing codes;
 *  - publish is `skipped` when no service URL is configured, `sent` on 2xx,
 *    and maps 400/401/404/409/5xx and a network throw to coded failures
 *    without ever throwing from the save;
 *  - a library save publishes `PUT /api/surfaces/:id`, a draft save publishes
 *    `POST /api/surfaces`, and the bearer header appears only with a token.
 */

import { Window } from 'happy-dom';

import {
  buildBuilderPalette,
  placeRelic,
  seedBuilderSurface,
  type BuilderViewSpecStorage,
} from '../core/surfaceBuilderModel';
import {
  SURFACE_LIBRARY_STORAGE_KEY,
  deleteLibrarySurface,
  duplicateLibrarySurface,
  findLibrarySurface,
  readSurfaceLibrary,
  reidentifyDuplicateLibrarySurfaces,
  saveSurfaceToLibrary,
  writeSurfaceLibrary,
} from '../core/surfaceLibrary';
import {
  draftSurfaceTarget,
  librarySurfaceTarget,
  resolveSurfaceTarget,
} from '../core/surfaceTarget';
import {
  resolveSurfaceServiceConfig,
  saveSurfaceAtTarget,
  type SurfacePublishRequest,
  type SurfacePublishTransport,
} from '../core/surfaceSave';
import { widgetAbsorptionService } from '../widgetAbsorption';
import { registerRelicStubs } from './relicStubs';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

async function rejectsCode(
  fn: () => Promise<unknown>,
  code: string,
  message: string,
): Promise<void> {
  try {
    await fn();
  } catch (error) {
    const coded = error as { name?: string; code?: string };
    ok(coded?.name === 'SurfaceBuilderError', `${message}: expected SurfaceBuilderError, got ${String(error)}`);
    equal(coded.code, code, `${message}: error code`);
    return;
  }
  throw new Error(`${message}: expected a throw, but nothing was thrown`);
}

const DOM_GLOBALS = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLTextAreaElement',
  'Element',
  'Node',
  'Event',
  'MouseEvent',
  'MutationObserver',
  'SVGElement',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
] as const;

type GlobalBag = Record<string, unknown>;

async function withDom(run: (window: Window) => Promise<void>): Promise<void> {
  const window = new Window({ url: 'http://localhost/' });
  const scope = globalThis as unknown as GlobalBag;
  const previousDescriptors = new Map<string, PropertyDescriptor | undefined>();
  for (const key of DOM_GLOBALS) {
    previousDescriptors.set(key, Object.getOwnPropertyDescriptor(scope, key));
    Object.defineProperty(scope, key, {
      value: (window as unknown as GlobalBag)[key] ?? window,
      configurable: true,
      writable: true,
    });
  }
  try {
    await run(window);
  } finally {
    for (let tick = 0; tick < 3; tick += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    for (const key of DOM_GLOBALS) {
      const descriptor = previousDescriptors.get(key);
      if (descriptor) Object.defineProperty(scope, key, descriptor);
      else delete scope[key];
    }
    window.close();
  }
}

function countingStorage(): BuilderViewSpecStorage & { writes: number; raw: () => string | null } {
  const cells = new Map<string, string>();
  let writes = 0;
  return {
    getItem: (key) => cells.get(key) ?? null,
    setItem: (key, value) => {
      writes += 1;
      cells.set(key, value);
    },
    get writes() {
      return writes;
    },
    raw: () => cells.get(SURFACE_LIBRARY_STORAGE_KEY) ?? null,
  };
}

function placementsOf(model: { regions: readonly { id: string; placements: readonly unknown[] }[] }): number {
  return model.regions.find((region) => region.id === 'main')?.placements.length ?? -1;
}

export async function runSurfaceSaveConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];
  registerRelicStubs();
  const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
  const draft = placeRelic(seedBuilderSurface('draft-alpha'), 'relic-wr-reducer-board', 'main', palette);
  const otherDraft = placeRelic(
    seedBuilderSurface('draft-beta'),
    'relic-hierarchy-navigator',
    'main',
    palette,
  );
  const service = { baseUrl: 'http://surface.test', token: 't0k' };
  const noService = null;

  // ── Library replace keeps the identity ───────────────────────────────────
  {
    const storage = countingStorage();
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', draft, '2026-12-10T01:00:00.000Z');
    const resolved = resolveSurfaceTarget(storage, draft, librarySurfaceTarget(alpha.entry.id));
    const edited = placeRelic(resolved.model, 'relic-hierarchy-navigator', 'main', palette);
    const writesBefore = storage.writes;

    const saved = await saveSurfaceAtTarget(storage, resolved, edited, {
      savedAt: '2026-12-10T03:00:00.000Z',
      service: noService,
    });
    equal(saved.entry.id, alpha.entry.id, 'a library save keeps the entry id');
    equal(saved.entry.name, 'Alpha', 'a library save keeps the name');
    equal(saved.entry.savedAt, '2026-12-10T03:00:00.000Z', 'a library save updates savedAt');
    equal(
      saved.entry.bundle.savedAt,
      '2026-12-10T03:00:00.000Z',
      'the stored bundle carries the same savedAt',
    );
    equal(saved.publish.status, 'skipped', 'no service URL skips publishing');
    equal(
      saved.publish.code,
      'SURFACE_SERVICE_NOT_CONFIGURED',
      'the skip carries a coded reason',
    );
    equal(storage.writes, writesBefore + 1, 'a library save performs exactly one write');

    const reloaded = findLibrarySurface(storage, alpha.entry.id);
    equal(placementsOf(reloaded.bundle.designIR.layoutTree), 2, 'the edit is in the stored bundle');
    equal(placementsOf(alpha.entry.bundle.designIR.layoutTree), 1, 'the original entry is untouched');
    equal(placementsOf(draft), 1, 'the draft input is untouched');
  }

  // ── Save refuses a target that moved or is unreadable ────────────────────
  {
    const storage = countingStorage();
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', draft, '2026-12-10T01:00:00.000Z');
    const resolved = resolveSurfaceTarget(storage, draft, librarySurfaceTarget(alpha.entry.id));
    deleteLibrarySurface(storage, alpha.entry.id);
    const bytesAfterDelete = storage.raw();
    await rejectsCode(
      () => saveSurfaceAtTarget(storage, resolved, resolved.model, { service: noService }),
      'LIBRARY_NOT_FOUND',
      'a target deleted after resolution',
    );
    equal(storage.raw(), bytesAfterDelete, 'a refused save leaves the library unchanged');

    const corrupt = countingStorage();
    const beta = saveSurfaceToLibrary(corrupt, 'Beta', otherDraft, '2026-12-10T01:00:00.000Z');
    const betaResolved = resolveSurfaceTarget(
      corrupt,
      otherDraft,
      librarySurfaceTarget(beta.entry.id),
    );
    corrupt.setItem(SURFACE_LIBRARY_STORAGE_KEY, '{not json');
    await rejectsCode(
      () => saveSurfaceAtTarget(corrupt, betaResolved, betaResolved.model, { service: noService }),
      'LIBRARY_INVALID',
      'a corrupt library after resolution',
    );
  }

  // ── Save refuses a model from another surface, before any write ──────────
  {
    const storage = countingStorage();
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', draft, '2026-12-10T01:00:00.000Z');
    const resolved = resolveSurfaceTarget(storage, draft, librarySurfaceTarget(alpha.entry.id));
    const writesBefore = storage.writes;
    await rejectsCode(
      () => saveSurfaceAtTarget(storage, resolved, otherDraft, { service: noService }),
      'UNKNOWN_TARGET',
      'a model that belongs to another surface',
    );
    equal(storage.writes, writesBefore, 'a wrong model writes nothing');
  }

  // ── Two new saves of one canvas get distinct identities and both save ────
  {
    const storage = countingStorage();
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', draft, '2026-12-10T01:00:00.000Z');
    const beta = saveSurfaceToLibrary(storage, 'Beta', draft, '2026-12-10T01:05:00.000Z');
    ok(
      alpha.entry.bundle.designIR.id !== beta.entry.bundle.designIR.id,
      'two saves from one canvas get distinct DesignIR surface ids',
    );
    equal(
      alpha.entry.bundle.designIR.id,
      alpha.entry.id,
      'the first save mints its DesignIR id from the entry id',
    );
    equal(
      beta.entry.bundle.designIR.id,
      beta.entry.id,
      'the second save mints its own DesignIR id',
    );
    equal(
      alpha.entry.bundle.designIR.layoutTree.surfaceId,
      alpha.entry.bundle.designIR.id,
      'the stored layout carries the minted surface id',
    );
    const resolvedAlpha = resolveSurfaceTarget(
      storage,
      draft,
      librarySurfaceTarget(alpha.entry.id),
    );
    const resolvedBeta = resolveSurfaceTarget(storage, draft, librarySurfaceTarget(beta.entry.id));
    ok(
      resolvedAlpha.model.surfaceId !== resolvedBeta.model.surfaceId,
      'the two entries restore models with different surface ids',
    );
    const savedAlpha = await saveSurfaceAtTarget(storage, resolvedAlpha, resolvedAlpha.model, {
      savedAt: '2026-12-10T02:00:00.000Z',
      service: noService,
    });
    const savedBeta = await saveSurfaceAtTarget(storage, resolvedBeta, resolvedBeta.model, {
      savedAt: '2026-12-10T02:05:00.000Z',
      service: noService,
    });
    equal(savedAlpha.entry.id, alpha.entry.id, 'the first new surface saves');
    equal(savedBeta.entry.id, beta.entry.id, 'the second new surface saves');
  }

  // ── A legacy shared pair is refused; a duplicate escapes; removing the
  //    pair makes the original saveable ────────────────────────────────────
  {
    const storage = countingStorage();
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', draft, '2026-12-10T01:00:00.000Z');
    const beta = saveSurfaceToLibrary(storage, 'Beta', draft, '2026-12-10T01:05:00.000Z');
    const seeded = readSurfaceLibrary(storage);
    const shared = seeded.entries.map((entry) =>
      entry.id === alpha.entry.id
        ? entry
        : { ...entry, bundle: { ...alpha.entry.bundle, savedAt: entry.savedAt } },
    );
    writeSurfaceLibrary(storage, { ...seeded, entries: shared });
    equal(
      findLibrarySurface(storage, beta.entry.id).bundle.designIR.id,
      alpha.entry.bundle.designIR.id,
      'the legacy fixture shares one DesignIR surface id',
    );
    const resolvedAlpha = resolveSurfaceTarget(
      storage,
      draft,
      librarySurfaceTarget(alpha.entry.id),
    );
    const resolvedBeta = resolveSurfaceTarget(storage, draft, librarySurfaceTarget(beta.entry.id));
    equal(
      resolvedBeta.model.surfaceId,
      resolvedAlpha.model.surfaceId,
      'both legacy entries restore models with the same surface id',
    );
    const editedAlpha = placeRelic(resolvedAlpha.model, 'relic-hierarchy-navigator', 'main', palette);
    equal(
      editedAlpha.surfaceId,
      resolvedAlpha.model.surfaceId,
      'the edited model still carries the shared surface id, so the surface id alone cannot tell the entries apart',
    );
    const writesBefore = storage.writes;

    await rejectsCode(
      () => saveSurfaceAtTarget(storage, resolvedAlpha, editedAlpha, { service: noService }),
      'AMBIGUOUS_TARGET',
      'a save into one of two entries that share a DesignIR surface id',
    );
    equal(storage.writes, writesBefore, 'an ambiguous save writes nothing');
    equal(
      placementsOf(findLibrarySurface(storage, alpha.entry.id).bundle.designIR.layoutTree),
      1,
      'the shared entry kept its stored bundle',
    );

    // The other entry of the pair is refused the same way: neither model can
    // be attributed, so no direction of the confusion is allowed.
    await rejectsCode(
      () => saveSurfaceAtTarget(storage, resolvedBeta, resolvedBeta.model, { service: noService }),
      'AMBIGUOUS_TARGET',
      'a save into the other entry of the pair',
    );
    equal(storage.writes, writesBefore, 'neither direction of the pair writes');

    // A duplicate now mints its own DesignIR identity, so it escapes the
    // guard and can be saved while the shared pair still exists.
    const copy = duplicateLibrarySurface(
      storage,
      alpha.entry.id,
      'Alpha copy',
      '2026-12-10T01:06:00.000Z',
    );
    ok(
      copy.entry.bundle.designIR.id !== alpha.entry.bundle.designIR.id,
      'the duplicate gets its own DesignIR surface id',
    );
    const resolvedCopy = resolveSurfaceTarget(storage, draft, librarySurfaceTarget(copy.entry.id));
    equal(
      resolvedCopy.model.surfaceId,
      copy.entry.bundle.designIR.id,
      'the duplicate resolves on its own id',
    );
    const editedCopy = placeRelic(resolvedCopy.model, 'relic-hierarchy-navigator', 'main', palette);
    const savedCopy = await saveSurfaceAtTarget(storage, resolvedCopy, editedCopy, {
      savedAt: '2026-12-10T06:00:00.000Z',
      service: noService,
    });
    equal(savedCopy.entry.id, copy.entry.id, 'the duplicate saves');
    equal(
      savedCopy.entry.bundle.designIR.id,
      copy.entry.bundle.designIR.id,
      'the save keeps the new identity',
    );
    equal(
      placementsOf(findLibrarySurface(storage, copy.entry.id).bundle.designIR.layoutTree),
      2,
      'the duplicate save stored the edit',
    );

    // The guard stays a safety net: the original pair still refuses.
    await rejectsCode(
      () => saveSurfaceAtTarget(storage, resolvedAlpha, resolvedAlpha.model, { service: noService }),
      'AMBIGUOUS_TARGET',
      'the shared pair still refuses while it shares an id',
    );

    // Removing the collision makes the original save again.
    deleteLibrarySurface(storage, beta.entry.id);
    const saved = await saveSurfaceAtTarget(storage, resolvedAlpha, resolvedAlpha.model, {
      savedAt: '2026-12-10T07:00:00.000Z',
      service: noService,
    });
    equal(saved.entry.id, alpha.entry.id, 'with the shared entry gone the original saves');
    equal(
      placementsOf(findLibrarySurface(storage, alpha.entry.id).bundle.designIR.layoutTree),
      1,
      'the unambiguous save stored the model',
    );
  }

  // ── A duplicate of a unique surface keeps both entries saveable ──────────
  {
    const storage = countingStorage();
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', draft, '2026-12-10T01:00:00.000Z');
    const copy = duplicateLibrarySurface(
      storage,
      alpha.entry.id,
      'Alpha copy',
      '2026-12-10T01:05:00.000Z',
    );
    const resolvedAlpha = resolveSurfaceTarget(
      storage,
      draft,
      librarySurfaceTarget(alpha.entry.id),
    );
    const resolvedCopy = resolveSurfaceTarget(storage, draft, librarySurfaceTarget(copy.entry.id));
    ok(
      resolvedCopy.model.surfaceId !== resolvedAlpha.model.surfaceId,
      'the copy resolves on a different surface id than its source',
    );

    const savedAlpha = await saveSurfaceAtTarget(storage, resolvedAlpha, resolvedAlpha.model, {
      savedAt: '2026-12-10T02:00:00.000Z',
      service: noService,
    });
    const savedCopy = await saveSurfaceAtTarget(storage, resolvedCopy, resolvedCopy.model, {
      savedAt: '2026-12-10T02:05:00.000Z',
      service: noService,
    });
    equal(savedAlpha.entry.id, alpha.entry.id, 'the source saves after duplicating');
    equal(savedCopy.entry.id, copy.entry.id, 'the duplicate saves');
    ok(
      savedAlpha.entry.bundle.designIR.id !== savedCopy.entry.bundle.designIR.id,
      'both stored bundles keep different DesignIR ids',
    );
    equal(readSurfaceLibrary(storage).entries.length, 2, 'both entries remain in the library');
  }

  // ── The one-time pass makes a pre-existing shared pair saveable ───────────
  {
    const storage = countingStorage();
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', draft, '2026-12-10T01:00:00.000Z');
    const beta = saveSurfaceToLibrary(storage, 'Beta', draft, '2026-12-10T01:05:00.000Z');
    const seeded = readSurfaceLibrary(storage);
    const shared = seeded.entries.map((entry) =>
      entry.id === alpha.entry.id
        ? entry
        : { ...entry, bundle: { ...alpha.entry.bundle, savedAt: entry.savedAt } },
    );
    writeSurfaceLibrary(storage, { ...seeded, entries: shared });
    const migrated = reidentifyDuplicateLibrarySurfaces(storage);
    equal(migrated.changed.length, 1, 'one legacy copy is re-identified');
    equal(migrated.changed[0]?.id, beta.entry.id, 'the later entry is the copy');
    const resolvedAlpha = resolveSurfaceTarget(
      storage,
      draft,
      librarySurfaceTarget(alpha.entry.id),
    );
    const resolvedBeta = resolveSurfaceTarget(storage, draft, librarySurfaceTarget(beta.entry.id));
    ok(
      resolvedAlpha.model.surfaceId !== resolvedBeta.model.surfaceId,
      'the pair now has two surface ids',
    );
    const savedAlpha = await saveSurfaceAtTarget(storage, resolvedAlpha, resolvedAlpha.model, {
      savedAt: '2026-12-10T06:00:00.000Z',
      service: noService,
    });
    const savedBeta = await saveSurfaceAtTarget(storage, resolvedBeta, resolvedBeta.model, {
      savedAt: '2026-12-10T06:05:00.000Z',
      service: noService,
    });
    equal(savedAlpha.entry.id, alpha.entry.id, 'the original saves after the pass');
    equal(savedBeta.entry.id, beta.entry.id, 'the migrated copy saves');
    ok(
      savedAlpha.entry.bundle.designIR.id !== savedBeta.entry.bundle.designIR.id,
      'the saved pair keeps two DesignIR ids',
    );
  }

  // ── Draft save creates an entry and refuses a bad name ───────────────────
  {
    const storage = countingStorage();
    saveSurfaceToLibrary(storage, 'Alpha', draft, '2026-12-10T01:00:00.000Z');
    const resolvedDraft = resolveSurfaceTarget(storage, draft, draftSurfaceTarget(draft.surfaceId));
    const saved = await saveSurfaceAtTarget(storage, resolvedDraft, draft, {
      name: 'Gamma',
      savedAt: '2026-12-10T04:00:00.000Z',
      service: noService,
    });
    equal(saved.entry.name, 'Gamma', 'a draft save uses the given name');
    equal(saved.entry.id, 'gamma', 'a draft save mints a library id');
    equal(readSurfaceLibrary(storage).activeId, 'gamma', 'a draft save makes the new entry active');

    await rejectsCode(
      () => saveSurfaceAtTarget(storage, resolvedDraft, draft, { name: '  ', service: noService }),
      'LIBRARY_EMPTY_NAME',
      'a draft save without a name',
    );
    await rejectsCode(
      () => saveSurfaceAtTarget(storage, resolvedDraft, draft, { name: 'Alpha', service: noService }),
      'LIBRARY_DUPLICATE_NAME',
      'a draft save with a name that is taken',
    );
  }

  // ── Publish: sent, skipped, and coded failures ───────────────────────────
  {
    const storage = countingStorage();
    const alpha = saveSurfaceToLibrary(storage, 'Alpha', draft, '2026-12-10T01:00:00.000Z');
    const resolved = resolveSurfaceTarget(storage, draft, librarySurfaceTarget(alpha.entry.id));
    const requests: SurfacePublishRequest[] = [];
    const transport: SurfacePublishTransport = async (request) => {
      requests.push(request);
      return { status: 200 };
    };
    const saved = await saveSurfaceAtTarget(storage, resolved, resolved.model, {
      service,
      transport,
      savedAt: '2026-12-10T05:00:00.000Z',
    });
    equal(saved.publish.status, 'sent', 'a 2xx publish is sent');
    equal(requests.length, 1, 'one publish request');
    equal(requests[0].method, 'PUT', 'a library save publishes as a replace');
    equal(
      requests[0].url,
      'http://surface.test/api/surfaces/alpha',
      'the replace names the entry id',
    );
    equal(
      requests[0].headers.Authorization,
      'Bearer t0k',
      'the bearer header is sent only with a token',
    );
    const body = JSON.parse(requests[0].body) as { name?: string; bundle?: { designIR?: unknown } };
    equal(body.name, 'Alpha', 'the publish body carries the name');
    ok(body.bundle?.designIR !== undefined, 'the publish body carries the bundle');

    const noToken = await saveSurfaceAtTarget(storage, resolved, resolved.model, {
      service: { baseUrl: service.baseUrl },
      transport,
    });
    equal(noToken.publish.status, 'sent', 'publishing without a token still runs');
    equal(
      requests[1].headers.Authorization,
      undefined,
      'no token means no Authorization header',
    );

    const cases: Array<[number, string]> = [
      [400, 'INVALID_PAYLOAD'],
      [401, 'AUTH_REQUIRED'],
      [404, 'LIBRARY_NOT_FOUND'],
      [409, 'SURFACE_EXISTS'],
      [503, 'SERVICE_UNAVAILABLE'],
      [418, 'SERVICE_UNAVAILABLE'],
    ];
    for (const [status, code] of cases) {
      const failed = await saveSurfaceAtTarget(storage, resolved, resolved.model, {
        service,
        transport: async () => ({ status }),
      });
      equal(failed.publish.status, 'failed', `HTTP ${status} is a failed publish`);
      equal(failed.publish.code, code, `HTTP ${status} maps to ${code}`);
    }
    const network = await saveSurfaceAtTarget(storage, resolved, resolved.model, {
      service,
      transport: async () => {
        throw new Error('offline');
      },
    });
    equal(network.publish.status, 'failed', 'a network throw is a failed publish');
    equal(network.publish.code, 'NETWORK_ERROR', 'a network throw maps to NETWORK_ERROR');
    equal(
      findLibrarySurface(storage, alpha.entry.id).id,
      alpha.entry.id,
      'a failed publish keeps the local save',
    );

    const draftResolved = resolveSurfaceTarget(storage, draft, draftSurfaceTarget(draft.surfaceId));
    const created = await saveSurfaceAtTarget(storage, draftResolved, draft, {
      name: 'Delta',
      service,
      transport,
    });
    equal(created.publish.status, 'sent', 'a draft save publishes');
    equal(requests[requests.length - 1].method, 'POST', 'a draft save publishes as a create');
    equal(requests[requests.length - 1].url, 'http://surface.test/api/surfaces', 'the create path');
  }

  // ── Configuration ────────────────────────────────────────────────────────
  {
    equal(resolveSurfaceServiceConfig({}), null, 'no URL means no service config');
    equal(
      resolveSurfaceServiceConfig({ VITE_SURFACE_SRV_URL: '  ' }),
      null,
      'a blank URL means no service config',
    );
    const config = resolveSurfaceServiceConfig({
      VITE_SURFACE_SRV_URL: 'http://surface.test/',
      VITE_SURFACE_SRV_AUTH_TOKEN: ' t0k ',
    });
    ok(config !== null, 'a URL makes a service config');
    equal(config?.baseUrl, 'http://surface.test', 'the trailing slash is stripped');
    equal(config?.token, 't0k', 'the token is trimmed');
    const noToken = resolveSurfaceServiceConfig({ VITE_SURFACE_SRV_URL: 'http://surface.test' });
    equal(noToken?.token, undefined, 'a missing token stays optional');
  }

  // ── DOM: the Save changes control replaces the active entry ──────────────
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const React = await import('react');
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    const { SurfaceBuilder } = await import('../components/SurfaceBuilder');

    const seeded = saveSurfaceToLibrary(
      window.localStorage,
      'Alpha Board',
      draft,
      '2026-12-10T01:00:00.000Z',
    );
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);
    flushSync(() => root.render(React.createElement(SurfaceBuilder, {})));
    await new Promise<void>((resolve) => setTimeout(resolve, 40));

    const button = container.querySelector('[data-library-save-edits]') as HTMLButtonElement | null;
    ok(button !== null, 'the library panel renders a Save changes control');
    equal(button!.disabled, false, 'Save changes is enabled when a surface is active');
    flushSync(() => button!.click());
    await new Promise<void>((resolve) => setTimeout(resolve, 60));

    const status = container.querySelector('[data-library-status]') as HTMLElement | null;
    ok(status !== null, 'the save reports a status');
    ok((status!.textContent ?? '').includes('Saved changes to'), 'the status names the save');
    ok(
      (status!.textContent ?? '').includes('publish skipped'),
      'the status reports the skipped publish',
    );
    const stored = findLibrarySurface(window.localStorage, seeded.entry.id);
    equal(stored.id, seeded.entry.id, 'the DOM save keeps the entry id');
    ok(
      stored.savedAt !== '2026-12-10T01:00:00.000Z',
      'the DOM save replaced the stored entry',
    );
    flushSync(() => root.unmount());
  });

  logs.push('surface/save: 10 groups passed');
  return { allPassed: true, logs };
}
