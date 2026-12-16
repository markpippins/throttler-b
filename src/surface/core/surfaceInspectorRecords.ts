/**
 * SurfaceInspectorRecords — browser-local saved records for inspector
 * selections (follow-up 0684ec47, architect ruling 95283cbc).
 *
 * Storage model (one atomic JSON document):
 *
 *   { kind: 'nexus.inspector/records', version: 1, records: SavedInspectorRecord[] }
 *
 * Invariants:
 * - Reads always go through storage; there is no in-memory fallback.
 * - Every write is read back and compared byte-for-byte. A storage that drops
 *   the write throws `InspectorStorageError` with `STORAGE_WRITE_FAILED`.
 * - A missing key is an empty record list (first use); a malformed document is
 *   refused with a typed error and never silently discarded.
 * - Records are append-only: each save mints a new unique slug id and never
 *   overwrites an existing record.
 * - Demo records carry `envelope: 'demo'` and no provenance fields. Live
 *   records carry only the provenance fields that are actually present.
 */

import {
  SURFACE_FEED_KINDS,
  type SurfaceFeedKind,
  type SurfaceFeedProvenance,
} from './surfaceFeed';

export const INSPECTOR_RECORDS_STORAGE_KEY = 'nexus.inspector.records.v1';

export const INSPECTOR_RECORDS_KIND = 'nexus.inspector/records' as const;

export type InspectorRecordEnvelope = 'live' | 'demo';

export interface InspectorRecordStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export type InspectorStorageErrorCode =
  | 'INVALID_RECORDS'
  | 'INVALID_RECORD'
  | 'STORAGE_WRITE_FAILED';

export class InspectorStorageError extends Error {
  readonly code: InspectorStorageErrorCode;

  constructor(code: InspectorStorageErrorCode, message: string) {
    super(message);
    this.name = 'InspectorStorageError';
    this.code = code;
  }
}

export interface SavedInspectorRecord {
  id: string;
  name: string;
  type: string;
  envelope: InspectorRecordEnvelope;
  properties: Record<string, unknown>;
  provenance: SurfaceFeedProvenance;
  lineageDigest?: string;
  savedAt: string;
  version: 1;
  feedKind?: SurfaceFeedKind | null;
}

export type InspectorRecordInput = Omit<SavedInspectorRecord, 'id' | 'savedAt' | 'version'>;

export interface InspectorRecordDocument {
  kind: typeof INSPECTOR_RECORDS_KIND;
  version: 1;
  records: SavedInspectorRecord[];
}

const PROVENANCE_KEYS = ['sourceServerId', 'runId', 'digest'] as const;

function invalid(message: string): never {
  throw new InspectorStorageError(
    'INVALID_RECORDS',
    `[InspectorRecords] ${message}`,
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isProvenance(value: unknown): value is SurfaceFeedProvenance {
  if (!isPlainObject(value)) return false;
  for (const key of PROVENANCE_KEYS) {
    const field = value[key];
    if (field === undefined) continue;
    if (typeof field !== 'string' || field.trim() === '') return false;
  }
  return true;
}

function hasProvenanceValue(provenance: SurfaceFeedProvenance): boolean {
  return PROVENANCE_KEYS.some((key) => provenance[key] !== undefined);
}

function isFeedKindOrNull(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return (
    typeof value === 'string' &&
    (SURFACE_FEED_KINDS as readonly string[]).includes(value)
  );
}

function isSavedRecord(value: unknown): value is SavedInspectorRecord {
  if (!isPlainObject(value)) return false;
  if (typeof value.id !== 'string' || value.id.trim() === '') return false;
  if (typeof value.name !== 'string' || value.name.trim() === '') return false;
  if (typeof value.type !== 'string' || value.type.trim() === '') return false;
  if (value.envelope !== 'live' && value.envelope !== 'demo') return false;
  if (!isPlainObject(value.properties)) return false;
  if (!isProvenance(value.provenance)) return false;
  if (value.envelope === 'demo' && hasProvenanceValue(value.provenance)) return false;
  if (
    value.lineageDigest !== undefined &&
    (typeof value.lineageDigest !== 'string' || value.lineageDigest.trim() === '')
  ) {
    return false;
  }
  if (typeof value.savedAt !== 'string' || value.savedAt.trim() === '') return false;
  if (value.version !== 1) return false;
  if (!isFeedKindOrNull(value.feedKind)) return false;
  return true;
}

function emptyDocument(): InspectorRecordDocument {
  return {
    kind: INSPECTOR_RECORDS_KIND,
    version: 1,
    records: [],
  };
}

/**
 * Reads the saved inspector records. A missing key is an empty document; a
 * malformed document is refused with `INVALID_RECORDS`.
 */
export function readInspectorRecords(
  storage: InspectorRecordStorage,
): InspectorRecordDocument {
  const raw = storage.getItem(INSPECTOR_RECORDS_STORAGE_KEY);
  if (raw === null) return emptyDocument();

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return invalid(`records at "${INSPECTOR_RECORDS_STORAGE_KEY}" are not JSON`);
  }
  if (!isPlainObject(parsed)) {
    return invalid('records document must be an object');
  }
  if (parsed.kind !== INSPECTOR_RECORDS_KIND || parsed.version !== 1) {
    return invalid('records document has an unknown kind or version');
  }
  if (!Array.isArray(parsed.records) || !parsed.records.every(isSavedRecord)) {
    return invalid('saved records are malformed');
  }
  const ids = new Set((parsed.records as SavedInspectorRecord[]).map((record) => record.id));
  if (ids.size !== parsed.records.length) {
    return invalid('saved records share an id');
  }
  return {
    kind: INSPECTOR_RECORDS_KIND,
    version: 1,
    records: parsed.records as SavedInspectorRecord[],
  };
}

function recordIdFor(name: string, records: SavedInspectorRecord[]): string {
  const base =
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'record';
  const used = new Set(records.map((record) => record.id));
  if (!used.has(base)) return base;
  let suffix = 2;
  while (used.has(`${base}-${suffix}`)) suffix += 1;
  return `${base}-${suffix}`;
}

function normalizedProvenance(
  envelope: InspectorRecordEnvelope,
  provenance: SurfaceFeedProvenance | undefined,
): SurfaceFeedProvenance {
  if (envelope !== 'live' || !provenance) return {};
  const next: SurfaceFeedProvenance = {};
  for (const key of PROVENANCE_KEYS) {
    const value = provenance[key];
    if (typeof value === 'string' && value.trim() !== '') next[key] = value;
  }
  return next;
}

/**
 * Appends a new saved record and verifies the write by reading it back.
 * Existing records are never overwritten or modified. A storage that drops
 * the write throws `InspectorStorageError` with `STORAGE_WRITE_FAILED`.
 */
export function saveInspectorRecord(
  storage: InspectorRecordStorage,
  input: InspectorRecordInput,
  savedAt: string = new Date().toISOString(),
): SavedInspectorRecord {
  if (typeof input.name !== 'string' || input.name.trim() === '') {
    throw new InspectorStorageError(
      'INVALID_RECORD',
      '[InspectorRecords] a saved inspector record needs a non-empty name',
    );
  }
  if (typeof input.type !== 'string' || input.type.trim() === '') {
    throw new InspectorStorageError(
      'INVALID_RECORD',
      '[InspectorRecords] a saved inspector record needs a non-empty type',
    );
  }
  if (!isPlainObject(input.properties)) {
    throw new InspectorStorageError(
      'INVALID_RECORD',
      '[InspectorRecords] saved record properties must be an object',
    );
  }
  if (input.envelope !== 'live' && input.envelope !== 'demo') {
    throw new InspectorStorageError(
      'INVALID_RECORD',
      '[InspectorRecords] saved record envelope must be live or demo',
    );
  }
  if (savedAt.trim() === '') {
    throw new InspectorStorageError(
      'INVALID_RECORD',
      '[InspectorRecords] savedAt must be a non-empty timestamp',
    );
  }

  const document = readInspectorRecords(storage);
  const envelope: InspectorRecordEnvelope = input.envelope;
  const provenance = normalizedProvenance(envelope, input.provenance);
  const record: SavedInspectorRecord = {
    id: recordIdFor(input.name, document.records),
    name: input.name,
    type: input.type,
    envelope,
    properties: { ...input.properties },
    provenance,
    ...(typeof input.lineageDigest === 'string' && input.lineageDigest.trim() !== ''
      ? { lineageDigest: input.lineageDigest }
      : {}),
    savedAt,
    version: 1,
    feedKind: envelope === 'live' ? input.feedKind ?? null : null,
  };

  const next: InspectorRecordDocument = {
    kind: INSPECTOR_RECORDS_KIND,
    version: 1,
    records: [...document.records, record],
  };
  const raw = JSON.stringify(next);
  let echoed: string | null;
  try {
    storage.setItem(INSPECTOR_RECORDS_STORAGE_KEY, raw);
    echoed = storage.getItem(INSPECTOR_RECORDS_STORAGE_KEY);
  } catch (caught) {
    throw new InspectorStorageError(
      'STORAGE_WRITE_FAILED',
      `[InspectorRecords] browser storage rejected the record at "${INSPECTOR_RECORDS_STORAGE_KEY}": ${
        caught instanceof Error ? caught.message : String(caught)
      }`,
    );
  }
  if (echoed !== raw) {
    throw new InspectorStorageError(
      'STORAGE_WRITE_FAILED',
      `[InspectorRecords] browser storage did not persist the record at "${INSPECTOR_RECORDS_STORAGE_KEY}"`,
    );
  }
  return record;
}
