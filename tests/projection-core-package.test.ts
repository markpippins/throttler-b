/**
 * T1 package & persisted-envelope identity conformance.
 *
 * Proves:
 *  - @nexus/projection-core carries version 0.3.0 and packaged exports/build config;
 *  - compiler version and catalog/host manifest identities are exported and
 *    deterministically digestible through @nexus/solscript;
 *  - newly persisted builder and library bundles register the identity;
 *  - legacy bundles without identity still read as older records without rewrite;
 *  - newer package/manifest identity records fail with INCOMPATIBLE_NEWER_RECORD;
 *  - malformed identity fails as INVALID_VIEWSPEC.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { canonicalJson, sha256Hex } from '@nexus/solscript';
import {
  CANONICAL_WIDGET_CATALOG,
  PINNED_HOST_DEFINITIONS,
  PROJECTION_CORE_IDENTITY,
  PROJECTION_PACKAGE_NAME,
  PROJECTION_PACKAGE_VERSION,
  catalogManifestIdentity,
  hostManifestIdentity,
  projectionCoreIdentity,
} from '@nexus/projection-core';
import {
  SurfaceBuilderError,
  SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY,
  buildBuilderPalette,
  loadBuilderViewSpec,
  parseBuilderViewSpecBundle,
  placeRelic,
  readSurfaceEnvelopeIdentity,
  restoreBuilderViewSpec,
  saveBuilderViewSpec,
  seedBuilderSurface,
  type BuilderViewSpecStorage,
  type SavedBuilderViewSpec,
} from '../src/surface/core/surfaceBuilderModel';
import {
  SURFACE_LIBRARY_STORAGE_KEY,
  saveSurfaceToLibrary,
} from '../src/surface/core/surfaceLibrary';
import { registerRelicStubs } from '../src/surface/tests/relicStubs';
import { widgetAbsorptionService } from '../src/surface/widgetAbsorption';

const __dirname = dirname(fileURLToPath(import.meta.url));

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function throwsCode(fn: () => unknown, code: string, message: string): SurfaceBuilderError {
  try {
    fn();
  } catch (error) {
    ok(error instanceof SurfaceBuilderError, `${message}: expected SurfaceBuilderError, got ${String(error)}`);
    equal((error as SurfaceBuilderError).code, code, `${message}: error code`);
    return error as SurfaceBuilderError;
  }
  throw new Error(`${message}: expected a throw, but nothing was thrown`);
}

class MemoryStorage implements BuilderViewSpecStorage {
  constructor(readonly map: Map<string, string> = new Map()) {}
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

function modelWith(relicId: string) {
  const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
  return placeRelic(seedBuilderSurface(), relicId, 'main', palette);
}

function mutateIdentity(
  bundle: SavedBuilderViewSpec,
  mutate: (identity: NonNullable<SavedBuilderViewSpec['identity']>) => void,
): SavedBuilderViewSpec {
  const copy = JSON.parse(JSON.stringify(bundle)) as SavedBuilderViewSpec;
  if (!copy.identity) throw new Error('fixture bundle has no identity to mutate');
  mutate(copy.identity);
  return copy;
}

export function runProjectionCorePackageConformance(): { allPassed: boolean; logs: string[] } {
  const logs: string[] = [];
  const packageManifest = JSON.parse(
    readFileSync(join(__dirname, '..', 'typescript', 'projection-core', 'package.json'), 'utf8'),
  ) as Record<string, unknown>;
  equal(packageManifest.name, '@nexus/projection-core', 'package name');
  equal(packageManifest.version, '0.3.0', 'package version');
  equal(PROJECTION_PACKAGE_VERSION, '0.3.0', 'exported package version');
  equal(PROJECTION_CORE_IDENTITY.packageName, PROJECTION_PACKAGE_NAME, 'identity package name');
  equal(PROJECTION_CORE_IDENTITY.packageVersion, PROJECTION_PACKAGE_VERSION, 'identity package version');
  equal(PROJECTION_CORE_IDENTITY.compilerVersion, PROJECTION_PACKAGE_VERSION, 'compiler version');
  equal(packageManifest.main, './dist/index.js', 'package main');
  equal(packageManifest.types, './dist/index.d.ts', 'package types');
  const exportsField = packageManifest.exports as Record<string, Record<string, string>>;
  equal(exportsField['.']?.default, './dist/index.js', 'root export default');
  equal(exportsField['.']?.types, './dist/index.d.ts', 'root export types');
  ok(Array.isArray(packageManifest.files) && packageManifest.files.includes('dist'), 'files includes dist');
  ok(Array.isArray(packageManifest.files) && packageManifest.files.includes('example'), 'files includes example');
  logs.push('package: version 0.3.0 exports/main/types/build files present');

  const catalog = catalogManifestIdentity();
  const hosts = hostManifestIdentity();
  equal(catalog.id, 'nexus.projection-core/catalog', 'catalog manifest id');
  equal(catalog.version, '1', 'catalog manifest version');
  equal(hosts.id, 'nexus.projection-core/hosts', 'host manifest id');
  equal(hosts.version, '1', 'host manifest version');
  ok(/^sha256:[0-9a-f]{64}$/.test(catalog.digest), 'catalog digest shape');
  ok(/^sha256:[0-9a-f]{64}$/.test(hosts.digest), 'host digest shape');
  const expectedCatalogDigest = `sha256:${sha256Hex(
    canonicalJson({ id: catalog.id, version: catalog.version, entries: CANONICAL_WIDGET_CATALOG }),
  )}`;
  const expectedHostDigest = `sha256:${sha256Hex(
    canonicalJson({ id: hosts.id, version: hosts.version, entries: PINNED_HOST_DEFINITIONS }),
  )}`;
  equal(catalog.digest, expectedCatalogDigest, 'catalog digest recomputed through @nexus/solscript');
  equal(hosts.digest, expectedHostDigest, 'host digest recomputed through @nexus/solscript');
  equal(JSON.stringify(PROJECTION_CORE_IDENTITY.catalog), JSON.stringify(catalog), 'identity catalog');
  equal(JSON.stringify(PROJECTION_CORE_IDENTITY.hosts), JSON.stringify(hosts), 'identity hosts');
  const fresh = projectionCoreIdentity();
  ok(fresh !== PROJECTION_CORE_IDENTITY, 'fresh identity is a new object');
  ok(fresh.catalog !== PROJECTION_CORE_IDENTITY.catalog, 'fresh catalog is a new object');
  equal(JSON.stringify(fresh), JSON.stringify(PROJECTION_CORE_IDENTITY), 'fresh identity matches frozen identity');
  logs.push('identity: compiler 0.3.0 + catalog/host manifest digests verified through SOLScript');

  registerRelicStubs();
  ok(registerRelicStubs().length === 0, 'relic stubs registered once');

  const model = modelWith('relic-wr-reducer-board');
  const storage = new MemoryStorage();
  const saved = saveBuilderViewSpec(model, storage, '2026-12-20T00:00:00.000Z');
  equal(JSON.stringify(saved.identity), JSON.stringify(PROJECTION_CORE_IDENTITY), 'saved bundle registers identity');
  const rawSaved = storage.getItem(SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY);
  ok(rawSaved !== null, 'saved raw bundle exists');
  const parsedRaw = JSON.parse(rawSaved!) as SavedBuilderViewSpec;
  equal(JSON.stringify(parsedRaw.identity), JSON.stringify(PROJECTION_CORE_IDENTITY), 'raw envelope registers identity');
  const parsed = parseBuilderViewSpecBundle(rawSaved!);
  equal(JSON.stringify(parsed.identity), JSON.stringify(PROJECTION_CORE_IDENTITY), 'parsed bundle keeps identity');
  const restored = restoreBuilderViewSpec(parsed, model);
  equal(JSON.stringify(restored.bundle.viewSpec), JSON.stringify(saved.viewSpec), 'identity bundle restores compiled ViewSpec');
  equal(readSurfaceEnvelopeIdentity(parsedRaw).status, 'compatible', 'current envelope reads compatible');
  logs.push('persisted builder envelope: identity registered and restores');

  const libraryStorage = new MemoryStorage();
  const savedLibrary = saveSurfaceToLibrary(
    libraryStorage,
    'Identity Board',
    model,
    '2026-12-20T00:00:00.000Z',
  );
  equal(
    JSON.stringify(savedLibrary.entry.bundle.identity),
    JSON.stringify(PROJECTION_CORE_IDENTITY),
    'library save registers identity',
  );
  const libraryRaw = JSON.parse(libraryStorage.getItem(SURFACE_LIBRARY_STORAGE_KEY)!) as {
    entries: Array<{ bundle: SavedBuilderViewSpec }>;
  };
  equal(
    JSON.stringify(libraryRaw.entries[0]?.bundle.identity),
    JSON.stringify(PROJECTION_CORE_IDENTITY),
    'library persisted envelope registers identity',
  );
  logs.push('persisted library envelope: identity registered');

  const legacyLibrary = JSON.parse(JSON.stringify(libraryRaw)) as {
    kind: string;
    version: 1;
    activeId: string | null;
    entries: Array<{
      id: string;
      name: string;
      savedAt: string;
      bundle: SavedBuilderViewSpec;
    }>;
  };
  delete legacyLibrary.entries[0]!.bundle.identity;
  const legacyEntryBefore = JSON.stringify(legacyLibrary.entries[0]!.bundle);
  const legacyLibraryStorage = new MemoryStorage(
    new Map([[SURFACE_LIBRARY_STORAGE_KEY, JSON.stringify(legacyLibrary)]]),
  );
  saveSurfaceToLibrary(
    legacyLibraryStorage,
    'Second Board',
    modelWith('relic-gestalt-pressure-tables'),
    '2026-12-20T00:00:01.000Z',
  );
  const libraryAfter = JSON.parse(legacyLibraryStorage.getItem(SURFACE_LIBRARY_STORAGE_KEY)!) as {
    entries: Array<{ id: string; bundle: SavedBuilderViewSpec }>;
  };
  equal(libraryAfter.entries.length, 2, 'legacy library gains the new entry');
  equal(
    JSON.stringify(libraryAfter.entries[0]?.bundle),
    legacyEntryBefore,
    'saving a new library surface leaves the prior legacy payload unchanged',
  );
  equal(libraryAfter.entries[1]?.bundle.identity?.compilerVersion, PROJECTION_PACKAGE_VERSION, 'new library entry carries identity');
  logs.push('legacy library payload: not migrated or rewritten when a new surface is saved');

  const legacyBundle = JSON.parse(rawSaved!) as SavedBuilderViewSpec;
  delete legacyBundle.identity;
  const legacyRaw = JSON.stringify(legacyBundle);
  const legacyStorage = new MemoryStorage(new Map([[SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY, legacyRaw]]));
  const legacyRead = readSurfaceEnvelopeIdentity(legacyBundle);
  equal(legacyRead.status, 'legacy', 'legacy record reader status');
  ok(legacyRead.diagnostics.some((line) => line.includes('legacy')), 'legacy diagnostic present');
  const legacyLoaded = loadBuilderViewSpec(legacyStorage, model);
  equal(legacyLoaded.bundle.identity, undefined, 'legacy record has no identity');
  equal(legacyStorage.getItem(SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY), legacyRaw, 'legacy raw envelope is not rewritten');
  equal(
    JSON.stringify(legacyLoaded.bundle.viewSpec),
    JSON.stringify(saved.viewSpec),
    'legacy record still restores identical ViewSpec',
  );
  logs.push('legacy record: reads without identity and existing payload bytes stay untouched');

  const olderBundle = mutateIdentity(saved, (identity) => {
    identity.packageVersion = '0.2.0';
    identity.compilerVersion = '0.2.0';
  });
  const olderRead = readSurfaceEnvelopeIdentity(olderBundle);
  equal(olderRead.status, 'compatible', 'older identity reader status');
  ok(olderRead.diagnostics.some((line) => line.includes('older')), 'older identity diagnostic present');
  const olderRestored = restoreBuilderViewSpec(
    parseBuilderViewSpecBundle(JSON.stringify(olderBundle)),
    model,
  );
  equal(
    JSON.stringify(olderRestored.bundle.viewSpec),
    JSON.stringify(saved.viewSpec),
    'older identity record restores after drift check',
  );
  logs.push('older identity record: diagnosed as older and accepted subject to drift check');

  const newerCases: Array<[string, (identity: NonNullable<SavedBuilderViewSpec['identity']>) => void]> = [
    ['packageVersion', (identity) => (identity.packageVersion = '99.0.0')],
    ['compilerVersion', (identity) => (identity.compilerVersion = '99.0.0')],
    ['catalog.version', (identity) => (identity.catalog.version = '99')],
    ['hosts.version', (identity) => (identity.hosts.version = '99')],
  ];
  for (const [label, mutate] of newerCases) {
    const newer = mutateIdentity(saved, mutate);
    const newerRaw = JSON.stringify(newer);
    const newerRead = readSurfaceEnvelopeIdentity(newer);
    equal(newerRead.status, 'incompatible-newer', `${label}: reader status`);
    ok(newerRead.diagnostics.some((line) => line.includes('newer incompatible')), `${label}: diagnostic`);
    const parseError = throwsCode(
      () => parseBuilderViewSpecBundle(newerRaw),
      'INCOMPATIBLE_NEWER_RECORD',
      `${label}: parse refuses newer record`,
    );
    ok(parseError.message.includes('newer incompatible'), `${label}: parse diagnostic names newer incompatibility`);
    throwsCode(
      () => restoreBuilderViewSpec(newer, model),
      'INCOMPATIBLE_NEWER_RECORD',
      `${label}: restore refuses newer record`,
    );
    const newerStorage = new MemoryStorage(new Map([[SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY, newerRaw]]));
    throwsCode(
      () => loadBuilderViewSpec(newerStorage, model),
      'INCOMPATIBLE_NEWER_RECORD',
      `${label}: load refuses newer record`,
    );
  }
  logs.push('newer incompatible records: diagnosed and refused for package, compiler, catalog and host versions');

  const malformed = JSON.parse(JSON.stringify(saved)) as Record<string, unknown>;
  malformed.identity = { packageName: '@nexus/projection-core' };
  equal(readSurfaceEnvelopeIdentity(malformed).status, 'malformed', 'malformed identity reader status');
  throwsCode(
    () => parseBuilderViewSpecBundle(JSON.stringify(malformed)),
    'INVALID_VIEWSPEC',
    'malformed identity refused',
  );
  logs.push('malformed identity: refused as INVALID_VIEWSPEC');

  return { allPassed: true, logs };
}
