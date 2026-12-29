/**
 * Throttler slice C2 — catalog export / dry-run import conformance.
 *
 * Covers: export determinism, dry-run counts on the ten seed ids, idempotent
 * reimport, malformed input (named CatalogError), and duplicate/conflict
 * handling. Pure functions only — no DOM, no storage, no network.
 */

import {
  CatalogError,
  CATALOG_STORAGE_KEY,
  dryRunImport,
  exportCatalog,
  exportCatalogFromStorage,
  isSeedId,
  KNOWN_SEED_IDS,
  parseCatalogEnvelope,
  widgetToEntry,
  type CatalogEntry,
  type CatalogStorage,
  type CatalogWidget,
} from '../catalogExport.js';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

function assertThrows(fn: () => void, expectedCode: string, message: string): void {
  try {
    fn();
  } catch (error) {
    ok(error instanceof CatalogError, `${message}: expected CatalogError, got ${String(error)}`);
    equal((error as CatalogError).code, expectedCode, `${message}: error code`);
    return;
  }
  throw new Error(`${message}: expected a throw, but nothing was thrown`);
}

function makeEndpoint(signature: string): CatalogWidget['endpoints'][number] {
  return { raw: `GET ${signature}`, method: 'GET', host: '', path: signature, signature };
}

function makeWidget(id: string, overrides: Partial<CatalogWidget> = {}): CatalogWidget {
  const signature = `/api/${id}`;
  const code = `export default function ${id}() { return null; }`;
  return {
    id,
    name: overrides.name ?? `Widget ${id}`,
    description: overrides.description ?? '',
    tags: overrides.tags ?? [id, 'catalog'],
    type: 'react-component',
    code: overrides.code ?? code,
    componentName: id,
    inputs: [],
    endpoints: [makeEndpoint(signature)],
    mocks: { [signature]: { schema: { type: 'object', properties: {} }, seed: { value: 1 } } },
    createdAt: 1,
    ...overrides,
  };
}

export async function runCatalogExportConformance(): Promise<{ allPassed: boolean; logs: string[] }> {
  const logs: string[] = [];

  const SEED_IDS = [...KNOWN_SEED_IDS];
  ok(SEED_IDS.length === 10, 'the C2 seed set must be exactly ten ids');
  ok(new Set(SEED_IDS).size === 10, 'seed ids must be unique');
  for (const id of SEED_IDS) ok(isSeedId(id), `isSeedId(${id}) must be true`);
  ok(!isSeedId('not-a-seed-id'), 'isSeedId must reject unknown ids');

  const widgets = SEED_IDS.map((id) => makeWidget(id));
  const fixedOptions = { exportedAt: '2026-01-01T00:00:00.000Z', sourceVersion: 'test-1' };
  const envelopeText = exportCatalog(widgets, fixedOptions);
  const envelope = parseCatalogEnvelope(envelopeText);
  const currentEntries = widgets.map((widget) => widgetToEntry(widget));

  // --- 1. Export determinism ---
  {
    const again = exportCatalog(widgets, fixedOptions);
    equal(again, envelopeText, 'export must be byte-identical across repeated calls with fixed options');

    const parsed = JSON.parse(envelopeText);
    equal(parsed.schemaVersion, 1, 'envelope schemaVersion');
    equal(parsed.sourceVersion, 'test-1', 'envelope sourceVersion');
    equal(parsed.exportedAt, '2026-01-01T00:00:00.000Z', 'envelope exportedAt');
    equal(parsed.entries.length, 10, 'envelope entry count');

    const ids = parsed.entries.map((entry: Record<string, unknown>) => entry.legacyId);
    equal(ids, [...ids].sort(), 'entries sorted by legacyId');

    // Fixed key order within each entry.
    const first = parsed.entries[0] as Record<string, unknown>;
    equal(
      Object.keys(first),
      ['legacyId', 'name', 'code', 'tags', 'endpointSignatures', 'schemas', 'seeds'],
      'deterministic entry key order',
    );

    // Tags and endpoint signatures are sorted inside each entry.
    for (const entry of parsed.entries as Record<string, unknown>[]) {
      equal(entry.tags, [...(entry.tags as string[])].sort(), 'tags sorted');
      equal(
        entry.endpointSignatures,
        [...(entry.endpointSignatures as string[])].sort(),
        'endpoint signatures sorted',
      );
    }

    // Source payload is untouched and recoverable (export is a pure projection).
    equal(widgets[0].id, 'nebula-plan-kanban', 'original widget id untouched');
    equal(
      widgets[0].code,
      `export default function ${widgets[0].id}() { return null; }`,
      'original widget code untouched',
    );
    logs.push('export: deterministic, fixed key order, sorted tags/signatures, original payload untouched');
  }

  // --- 2. Dry-run counts on the ten seed ids (empty catalog => all additions) ---
  {
    const report = dryRunImport(envelope, []);
    equal(report.total, 10, 'dry-run total');
    equal(report.additions, 10, 'all ten seeds are additions into an empty catalog');
    equal(report.seeds, 0, 'no seeds into an empty catalog');
    equal(report.changedSeeds, 0, 'no changed seeds');
    equal(report.duplicates, 0, 'no duplicates');
    equal(report.conflicts, 0, 'no conflicts');
    equal(report.rejected, 0, 'no rejected');
    ok(report.entries.every((entry) => entry.category === 'additions'), 'every entry is an addition');
    logs.push('dry-run: ten seed ids into empty catalog => additions=10');
  }

  // --- 3. Dry-run seeds: same payload already present => all seeds ---
  {
    const report = dryRunImport(envelope, currentEntries);
    equal(report.seeds, 10, 'all ten seeds already present and intact');
    equal(report.additions, 0, 'no additions when everything is present');
    equal(report.changedSeeds, 0, 'no changed seeds');
    equal(report.duplicates, 0, 'no duplicates');
    equal(report.conflicts, 0, 'no conflicts');
    equal(report.rejected, 0, 'no rejected');
    logs.push('dry-run: identical payload already present => seeds=10');
  }

  // --- 4. Idempotent reimport: same file, same catalog => identical report ---
  {
    const first = dryRunImport(envelope, []);
    const second = dryRunImport(envelope, []);
    equal(JSON.stringify(second), JSON.stringify(first), 'reimporting the same file yields an identical report');
    logs.push('dry-run: idempotent on reimport of the same file');
  }

  // --- 5. Changed seeds: one seed entry payload differs ---
  {
    const mutatedEntries = envelope.entries.map((entry, index) =>
      index === 0 ? { ...entry, code: 'CHANGED CODE' } : entry,
    );
    const mutated = { ...envelope, entries: mutatedEntries };
    const report = dryRunImport(mutated, currentEntries);
    equal(report.changedSeeds, 1, 'one changed seed');
    equal(report.seeds, 9, 'nine intact seeds');
    equal(report.additions, 0, 'no additions');
    logs.push('dry-run: changed seed detected (changedSeeds=1, seeds=9)');
  }

  // --- 6. Duplicates: same legacyId twice in one envelope ---
  {
    const duplicated = [...envelope.entries, { ...envelope.entries[0] }] as CatalogEntry[];
    const dupEnvelope = { ...envelope, entries: duplicated };
    const report = dryRunImport(dupEnvelope, []);
    equal(report.total, 11, 'duplicate envelope has 11 entries');
    equal(report.additions, 10, 'ten unique ids are additions');
    equal(report.duplicates, 1, 'the repeated legacyId is a duplicate');
    equal(report.seeds, 0, 'no seeds');
    logs.push('dry-run: duplicate legacyId => duplicates=1, additions=10');
  }

  // --- 7. Conflicts: non-seed id present in catalog with different payload ---
  {
    const customId = 'custom-widget-1';
    const customEntry: CatalogEntry = {
      legacyId: customId,
      name: 'Custom',
      code: 'v1',
      tags: [],
      endpointSignatures: [],
      schemas: {},
      seeds: {},
    };
    const currentWithCustom = [...currentEntries, customEntry];
    const conflictEntry: CatalogEntry = { ...customEntry, code: 'v2' };
    const conflictEnvelope = { ...envelope, entries: [...envelope.entries, conflictEntry] };
    const report = dryRunImport(conflictEnvelope, currentWithCustom);
    equal(report.conflicts, 1, 'overwriting unrelated non-seed data is a conflict');
    equal(report.seeds, 10, 'ten intact seeds');
    equal(report.additions, 0, 'no additions');
    equal(report.changedSeeds, 0, 'no changed seeds');
    logs.push('dry-run: non-seed id with different payload => conflicts=1');
  }

  // --- 8. Rejected: structurally invalid entry is rejected, not thrown ---
  {
    const badEnvelope: Record<string, unknown> = {
      schemaVersion: 1,
      exportedAt: '2026-01-01T00:00:00.000Z',
      sourceVersion: 'test-1',
      entries: [ { legacyId: 'nebula-plan-kanban', name: 'x' } ],
    };
    const report = dryRunImport(badEnvelope as unknown as never, []);
    equal(report.rejected, 1, 'invalid entry is rejected');
    equal(report.total, 1, 'total counts the rejected entry');
    equal(report.entries[0].category, 'rejected', 'rejected category');
    logs.push('dry-run: invalid entry => rejected=1');
  }

  // --- 9. Malformed input fails with a named CatalogError ---
  {
    assertThrows(() => parseCatalogEnvelope(''), 'EMPTY_INPUT', 'empty string');
    assertThrows(() => parseCatalogEnvelope('   '), 'EMPTY_INPUT', 'whitespace-only string');
    assertThrows(() => parseCatalogEnvelope('not json at all'), 'INVALID_JSON', 'invalid JSON');
    assertThrows(
      () => parseCatalogEnvelope('{}'),
      'ENTRIES_MUST_BE_ARRAY',
      'object without entries array',
    );
    assertThrows(
      () =>
        parseCatalogEnvelope(
          JSON.stringify({ schemaVersion: 99, exportedAt: 'x', sourceVersion: 'y', entries: [] }),
        ),
      'UNSUPPORTED_SCHEMA',
      'unsupported schemaVersion',
    );
    assertThrows(
      () =>
        parseCatalogEnvelope(
          JSON.stringify({ schemaVersion: 1, exportedAt: '', sourceVersion: 'y', entries: [] }),
        ),
      'MISSING_EXPORTED_AT',
      'missing exportedAt',
    );
    assertThrows(
      () =>
        parseCatalogEnvelope(
          JSON.stringify({ schemaVersion: 1, exportedAt: 'x', sourceVersion: '', entries: [] }),
        ),
      'MISSING_SOURCE_VERSION',
      'missing sourceVersion',
    );
    assertThrows(
      () =>
        parseCatalogEnvelope(
          JSON.stringify({ schemaVersion: 1, exportedAt: 'x', sourceVersion: 'y', entries: [{ legacyId: 'a' }] }),
        ),
      'ENTRY_MISSING_FIELD',
      'entry missing required field',
    );
    logs.push('malformed input: named CatalogError with stable codes');
  }

  // --- 10. Empty test profile: no seed data assumed ---
  {
    const emptyStorage: CatalogStorage = {
      getItem: () => null,
      setItem: () => undefined,
    };
    const emptyEnv = exportCatalogFromStorage(emptyStorage, fixedOptions);
    equal(JSON.parse(emptyEnv).entries.length, 0, 'missing storage key yields zero entries');
    // Reading an existing key that holds the catalog round-trips. Storage holds
    // a raw widget array (the origin localStorage shape), not an export
    // envelope, so serialize the widgets themselves.
    const roundTrip: CatalogStorage = {
      getItem: () => JSON.stringify(widgets),
      setItem: () => undefined,
    };
    equal(JSON.parse(exportCatalogFromStorage(roundTrip, fixedOptions)).entries.length, 10, 'storage catalog round-trips');
    ok(CATALOG_STORAGE_KEY === 'widget-bench.catalog.v2', 'storage key matches the origin key');
    logs.push('empty profile: no seed assumption, origin key preserved, no writes');
  }

  // --- 11. Duplicate legacyId in currentCatalog fails loudly & prototype keys are own-property checked ---
  {
    assertThrows(
      () => dryRunImport(envelope, [currentEntries[0], { ...currentEntries[0] }]),
      'DUPLICATE_CURRENT_ID',
      'duplicate legacyId in currentCatalog',
    );
    const protoEntry: CatalogEntry = {
      legacyId: 'proto-check',
      name: 'Proto Check',
      code: 'export default () => null;',
      tags: [],
      endpointSignatures: [],
      schemas: JSON.parse('{"toString":"own"}') as Record<string, unknown>,
      seeds: {},
    };
    const otherProtoEntry: CatalogEntry = {
      ...protoEntry,
      schemas: JSON.parse('{"other":"own"}') as Record<string, unknown>,
    };
    const protoEnvelope = { ...envelope, entries: [protoEntry] };
    const report = dryRunImport(protoEnvelope, [otherProtoEntry]);
    equal(report.conflicts, 1, 'prototype key name mismatch is detected as a conflict');
    logs.push('edge cases: duplicate currentCatalog rejected, prototype keys checked as own properties');
  }

  return { allPassed: true, logs };
}
