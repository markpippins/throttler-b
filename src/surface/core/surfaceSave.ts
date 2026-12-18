/**
 * SurfaceSave — save an edited surface on the target that was resolved for the
 * edit, then publish it best-effort.
 *
 * The decision (record attached to the live-feeds contract) fixes this model:
 *
 * - A `library` target replaces that entry's bundle. The id and the name stay
 *   the same, so an edit saves back to the surface it came from.
 * - A `draft:<designIrId>` target creates a new library entry. The draft has no
 *   stored identity yet, so the save mints one.
 * - The library write is the save. It is verified by read-back, exactly as
 *   `writeSurfaceLibrary` already does. Publishing is a second step and is
 *   best-effort: a failure leaves the local save in place and is reported in
 *   the result, never thrown.
 * - Publishing is attempted only when `VITE_SURFACE_SRV_URL` is set. With no
 *   URL it is `skipped`; the save still succeeds.
 * - The client never reads `VITE_SURFACE_SRV_AUTH_TOKEN` and sends no bearer
 *   header. Auth comes from same-origin session credentials or an external
 *   dev/server proxy.
 * - A server-returned `etag` becomes an in-memory revision for the session.
 *   The next library `PUT` sends `If-Match` and a `revision` body field; a
 *   legacy entry without a revision sends neither. `savedAt` stays metadata.
 * - Concurrency failures are best-effort publish failures: a library `PUT`
 *   maps 409 to `SAVE_CONFLICT` and 412 to `PRECONDITION_FAILED`; the local
 *   save is never rolled back and the failure is never thrown.
 *
 * The caller passes the `ResolvedSurfaceTarget` it already has. This module
 * never re-derives which surface is being edited, and it refuses a model that
 * does not belong to the resolved surface.
 *
 * A model is identified only by its `surfaceId`, which is the compiled
 * `designIR.id`. Every entry-creating write (save, duplicate, import) mints
 * its own DesignIR id, so new libraries keep at most one entry per `designIR`
 * id. A library written before that rule can still hold a legacy shared pair;
 * when the incoming model's id names another entry besides the target, the
 * save cannot attribute the model to one entry, so it refuses
 * `AMBIGUOUS_TARGET` before any write. The guard remains a safety net for those
 * legacy pairs; `reidentifyDuplicateLibrarySurfaces` repairs them at startup.
 */

import {
  SurfaceBuilderError,
  type BuilderViewSpecStorage,
} from './surfaceBuilderModel';
import {
  readSurfaceLibrary,
  replaceLibrarySurface,
  saveSurfaceToLibrary,
  type SurfaceLibraryEntry,
} from './surfaceLibrary';
import type { SurfaceLayoutModel } from './surfaceLayoutModel';
import type { ResolvedSurfaceTarget } from './surfaceTarget';
import type { WireEdge } from './surfaceEventWiring';

export type SurfacePublishStatus = 'sent' | 'skipped' | 'failed';

export interface SurfacePublishResult {
  status: SurfacePublishStatus;
  /** A coded reason for `skipped` or `failed`. Absent when `sent`. */
  code?: string;
  /** Server-returned ETag/revision on a successful publish. */
  revision?: string;
}

export interface SavedSurfaceResult {
  entry: SurfaceLibraryEntry;
  publish: SurfacePublishResult;
}

export interface SurfaceServiceConfig {
  /** Absolute base URL with no trailing slash. */
  baseUrl: string;
}

export interface SurfacePublishRequest {
  url: string;
  method: 'POST' | 'PUT';
  headers: Record<string, string>;
  body: string;
}

export interface SurfacePublishResponse {
  status: number;
  /** Server-returned ETag/revision on 2xx success. */
  etag?: string;
}

export type SurfacePublishTransport = (
  request: SurfacePublishRequest,
) => Promise<SurfacePublishResponse>;

/**
 * Reads the service settings. Returns null when no service URL is configured,
 * which makes publishing `skipped` instead of sending a request to nothing.
 * Auth never comes from a build-time env token; same-origin session cookies or
 * an external proxy handle credentials.
 */
export function resolveSurfaceServiceConfig(
  env: Record<string, string | undefined> = readEnv(),
): SurfaceServiceConfig | null {
  const raw = env.VITE_SURFACE_SRV_URL;
  const baseUrl = typeof raw === 'string' ? raw.trim().replace(/\/+$/, '') : '';
  if (baseUrl.length === 0) return null;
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

/** The browser transport. Injected so tests never need a network. */
export function createFetchTransport(fetchImpl: typeof fetch = fetch): SurfacePublishTransport {
  return async (request) => {
    const response = await fetchImpl(request.url, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      credentials: 'same-origin',
    });
    const rawEtag = response.headers?.get?.('etag');
    const etag = typeof rawEtag === 'string' && rawEtag.trim().length > 0 ? rawEtag.trim() : undefined;
    return { status: response.status, ...(etag !== undefined ? { etag } : {}) };
  };
}

function publishCodeForStatus(status: number, method: 'POST' | 'PUT'): string {
  if (status === 400) return 'INVALID_PAYLOAD';
  if (status === 401) return 'AUTH_REQUIRED';
  if (status === 404) return 'LIBRARY_NOT_FOUND';
  if (status === 409) return method === 'PUT' ? 'SAVE_CONFLICT' : 'SURFACE_EXISTS';
  if (status === 412) return method === 'PUT' ? 'PRECONDITION_FAILED' : 'SERVICE_UNAVAILABLE';
  return 'SERVICE_UNAVAILABLE';
}

function revisionValue(value: string | undefined): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

/**
 * Session-only revisions keyed by the library storage object. The library
 * document in localStorage is not rewritten with a revision in this slice;
 * reloading starts without a precondition while the same session reuses the
 * ETag echoed by its last successful publish.
 */
const sessionRevisions = new WeakMap<
  BuilderViewSpecStorage,
  Map<string, string>
>();

function sessionRevisionFor(
  storage: BuilderViewSpecStorage,
  entryId: string,
): string | undefined {
  return sessionRevisions.get(storage)?.get(entryId);
}

function rememberSessionRevision(
  storage: BuilderViewSpecStorage,
  entryId: string,
  revision: string,
): void {
  let byEntry = sessionRevisions.get(storage);
  if (byEntry === undefined) {
    byEntry = new Map<string, string>();
    sessionRevisions.set(storage, byEntry);
  }
  byEntry.set(entryId, revision);
}

/**
 * Publishes a saved entry. `draft` publishes as a create (`POST`); a library
 * surface publishes as a replace (`PUT /api/surfaces/:id`). Never throws for a
 * service failure: the result carries the code.
 */
export async function publishSurface(
  entry: SurfaceLibraryEntry,
  target: 'library' | 'draft',
  config: SurfaceServiceConfig,
  transport: SurfacePublishTransport,
): Promise<SurfacePublishResult> {
  const method = target === 'library' ? 'PUT' : 'POST';
  const url =
    target === 'library'
      ? `${config.baseUrl}/api/surfaces/${encodeURIComponent(entry.id)}`
      : `${config.baseUrl}/api/surfaces`;
  const revision = method === 'PUT' ? revisionValue(entry.revision) : undefined;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (revision !== undefined) headers['If-Match'] = revision;

  try {
    const response = await transport({
      url,
      method,
      headers,
      body: JSON.stringify({
        name: entry.name,
        bundle: entry.bundle,
        ...(revision !== undefined ? { revision } : {}),
      }),
    });
    if (response.status >= 200 && response.status < 300) {
      const echoed = revisionValue(response.etag);
      return echoed !== undefined ? { status: 'sent', revision: echoed } : { status: 'sent' };
    }
    return { status: 'failed', code: publishCodeForStatus(response.status, method) };
  } catch {
    return { status: 'failed', code: 'NETWORK_ERROR' };
  }
}

/**
 * Refuses a library target when the incoming model's DesignIR surface id also
 * names another entry. New writes mint an id per entry, so this is a safety net
 * for a legacy library that still holds a shared pair; the model then cannot be
 * attributed to the resolved entry. A missing target is left to
 * `replaceLibrarySurface`, which refuses `LIBRARY_NOT_FOUND`.
 */
function assertLibraryTargetUnambiguous(
  storage: BuilderViewSpecStorage,
  libraryId: string,
  designSurfaceId: string,
): void {
  const library = readSurfaceLibrary(storage);
  if (!library.entries.some((entry) => entry.id === libraryId)) return;
  const sharing = library.entries.filter(
    (entry) => entry.id !== libraryId && entry.bundle.designIR.id === designSurfaceId,
  );
  if (sharing.length === 0) return;
  throw new SurfaceBuilderError(
    'AMBIGUOUS_TARGET',
    `[SurfaceSave] library surface "${libraryId}" shares DesignIR surface id "${designSurfaceId}" with ${sharing
      .map((entry) => `"${entry.id}"`)
      .join(', ')}; the model cannot be attributed to one entry`,
  );
}

export interface SaveSurfaceOptions {
  /** Required when the target is a draft; ignored for a library replace. */
  name?: string;
  savedAt?: string;
  /** Active wiring edges for the surface being saved; defaults to none. */
  edges?: readonly WireEdge[];
  /** Null means the service is not configured; publishing is skipped. */
  service?: SurfaceServiceConfig | null;
  /** Defaults to the fetch transport. Injected in tests. */
  transport?: SurfacePublishTransport;
}

/**
 * Saves an edited surface on its resolved target, then publishes it
 * best-effort. Refuses a model that does not belong to the resolved surface
 * (`UNKNOWN_TARGET`), and a target that disappeared (`LIBRARY_NOT_FOUND`).
 */
export async function saveSurfaceAtTarget(
  storage: BuilderViewSpecStorage,
  resolved: ResolvedSurfaceTarget,
  model: SurfaceLayoutModel,
  options: SaveSurfaceOptions = {},
): Promise<SavedSurfaceResult> {
  if (model.surfaceId !== resolved.model.surfaceId) {
    throw new SurfaceBuilderError(
      'UNKNOWN_TARGET',
      `[SurfaceSave] model "${model.surfaceId}" does not belong to the resolved surface "${resolved.model.surfaceId}"`,
    );
  }

  const savedAt = options.savedAt ?? new Date().toISOString();
  let entry: SurfaceLibraryEntry;
  let publishTarget: 'library' | 'draft';
  if (resolved.libraryId !== undefined) {
    assertLibraryTargetUnambiguous(storage, resolved.libraryId, model.surfaceId);
    entry = replaceLibrarySurface(storage, resolved.libraryId, model, savedAt, options.edges).entry;
    publishTarget = 'library';
  } else {
    const name = options.name?.trim() ?? '';
    if (name.length === 0) {
      throw new SurfaceBuilderError(
        'LIBRARY_EMPTY_NAME',
        '[SurfaceSave] a draft surface needs a name before it can be saved to the library',
      );
    }
    entry = saveSurfaceToLibrary(storage, name, model, savedAt, options.edges).entry;
    publishTarget = 'draft';
  }

  const service = options.service ?? null;
  if (service === null) {
    return { entry, publish: { status: 'skipped', code: 'SURFACE_SERVICE_NOT_CONFIGURED' } };
  }
  const transport = options.transport ?? createFetchTransport();
  const currentRevision = sessionRevisionFor(storage, entry.id) ?? revisionValue(entry.revision);
  const entryForPublish =
    currentRevision !== undefined ? { ...entry, revision: currentRevision } : entry;
  const publish = await publishSurface(entryForPublish, publishTarget, service, transport);
  if (publish.status === 'sent' && publish.revision !== undefined) {
    rememberSessionRevision(storage, entry.id, publish.revision);
    return { entry: { ...entry, revision: publish.revision }, publish };
  }
  return { entry: entryForPublish, publish };
}
