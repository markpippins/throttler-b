/**
 * T1 projection-core package verification.
 *
 * 1. Checks source-alias imports (`@nexus/projection-core` -> T/src) and the
 *    exported package identity/digests.
 * 2. Copies projection-core and solscript into a clean temp tree and builds
 *    both independently with tsc (no T root tsconfig paths or node_modules).
 * 3. Creates a temp consumer with node_modules symlinks and imports the built
 *    distribution through the package specifier, verifies SOLScript resolves
 *    to its built dist, checks single-instance behavior, and runs every T0
 *    contract corpus case through the built dist as the oracle.
 */

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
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
} from '@nexus/projection-core';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function fail(message: string): never {
  throw new Error(`[verify-projection-core-package] ${message}`);
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) fail(message);
}

function assertEqual(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    fail(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function copyPackage(source: string, destination: string): void {
  cpSync(source, destination, {
    recursive: true,
    filter: (file) => {
      const name = basename(file);
      if (name === 'dist' || name === 'node_modules' || name === 'tsconfig.tsbuildinfo') return false;
      if (file.endsWith('.test.ts')) return false;
      return true;
    },
  });
}

const consumerSource = `
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const pc = await import('@nexus/projection-core');
const sol = await import('@nexus/solscript');
const direct = await import(
  new URL('./node_modules/@nexus/projection-core/dist/index.js', import.meta.url).href
);
const again = await import('@nexus/projection-core');

assert.equal(
  pc.PROJECTION_CORE_IDENTITY,
  direct.PROJECTION_CORE_IDENTITY,
  'package specifier and direct dist import must share one module instance',
);
assert.equal(
  pc.PROJECTION_CORE_IDENTITY,
  again.PROJECTION_CORE_IDENTITY,
  'repeated package import must return one module instance',
);
assert.equal(pc.PROJECTION_CORE_IDENTITY.packageVersion, '0.3.0');

const catalog = pc.catalogManifestIdentity();
const catalogDigest = 'sha256:' + sol.sha256Hex(
  sol.canonicalJson({ id: catalog.id, version: catalog.version, entries: pc.CANONICAL_WIDGET_CATALOG }),
);
assert.equal(catalog.digest, catalogDigest, 'catalog digest must resolve one @nexus/solscript');
assert.equal(
  pc.PROJECTION_CORE_IDENTITY.catalog.digest,
  catalogDigest,
  'identity catalog digest must match SOLScript recomputation',
);
const hosts = pc.hostManifestIdentity();
const hostDigest = 'sha256:' + sol.sha256Hex(
  sol.canonicalJson({ id: hosts.id, version: hosts.version, entries: pc.PINNED_HOST_DEFINITIONS }),
);
assert.equal(hosts.digest, hostDigest, 'host digest must resolve one @nexus/solscript');
assert.equal(pc.PROJECTION_CORE_IDENTITY.hosts.digest, hostDigest, 'identity host digest');

const pcUrl = import.meta.resolve('@nexus/projection-core');
const solUrl = import.meta.resolve('@nexus/solscript');
assert.ok(pcUrl.endsWith('/dist/index.js') && !pcUrl.includes('/src/'), 'package resolves to built dist: ' + pcUrl);
assert.ok(solUrl.endsWith('/dist/index.js') && !solUrl.includes('/src/'), 'SOLScript resolves to built dist: ' + solUrl);

const pcDir = realpathSync(join(here, 'node_modules', '@nexus', 'projection-core'));
const solDir = realpathSync(join(here, 'node_modules', '@nexus', 'solscript'));
assert.ok(
  !existsSync(join(pcDir, 'node_modules', '@nexus', 'projection-core')),
  'no nested projection-core duplicate under projection-core',
);
assert.ok(
  !existsSync(join(solDir, 'node_modules', '@nexus', 'solscript')),
  'no nested SOLScript duplicate under SOLScript',
);
const nestedSol = join(pcDir, 'node_modules', '@nexus', 'solscript');
if (existsSync(nestedSol)) {
  assert.equal(
    realpathSync(nestedSol),
    solDir,
    'projection-core dependency and consumer SOLScript resolve one SOLScript instance',
  );
}
const topLevelPackages = readdirSync(join(here, 'node_modules', '@nexus')).sort();
assert.deepEqual(topLevelPackages, ['projection-core', 'solscript'], 'one resolution target per package');

function stable(value) {
  return JSON.stringify(value);
}
function equal(actual, expected, message) {
  const a = stable(actual);
  const b = stable(expected);
  if (a !== b) throw new Error(message + ':\\nexpected:\\n' + b + '\\nactual:\\n' + a);
}
function normalizeGuardReport(report) {
  const slotsByHost = report.slotsByHost;
  return {
    refusals: report.refusals,
    slotsByHost: Object.fromEntries(
      [...slotsByHost.entries()].map(([hostId, slots]) => [
        hostId,
        slots.map((s) => ({
          slotId: s.slotId,
          status: s.status,
          refusal: s.refusal,
          refusalGuardId: s.refusalGuardId,
          refusalReason: s.refusalReason,
        })),
      ]),
    ),
    readSetDigest: report.readSetDigest,
  };
}

const casesDir = process.argv[2];
const catalogResolver = pc.registerPinnedHosts(new pc.WidgetCatalog());
const resolver = pc.catalogDefinitionResolver(catalogResolver);
const files = readdirSync(casesDir).filter((f) => f.endsWith('.json')).sort();
const passed = [];
for (const file of files) {
  const fixture = JSON.parse(readFileSync(join(casesDir, file), 'utf8'));
  const { caseId, title, kind, compile: entry, input, expected } = fixture;
  if (kind === 'equality') {
    let actual;
    if (entry === 'designIR') {
      actual = pc.compileDesignIR(input);
    } else if (entry === 'surfaceSpec') {
      actual = pc.compileSurfaceSpec(input.id, input);
    } else if (entry === 'guard') {
      const analysis = pc.analyzeComposition(input.spec, resolver);
      const report = pc.evaluateSlotGuards(
        analysis.slotsByHost,
        input.guardTable,
        input.readSet,
        {
          has: (id) => id === 'guard-systems',
          evaluate: () => ({
            passed: false,
            reason: 'policy denied',
            readSetDigest: input.readSet.digest,
          }),
        },
      );
      actual = normalizeGuardReport(report);
    } else {
      throw new Error(caseId + ': unknown compile entry ' + String(entry));
    }
    equal(actual, expected, caseId + ' (' + title + ')');
  } else if (kind === 'refusal') {
    for (const refusal of fixture.refusals) {
      let threw = false;
      try {
        if (entry === 'designIR') pc.compileDesignIR(refusal.input);
        else pc.compileSurfaceSpec(refusal.input.id, refusal.input);
      } catch (error) {
        threw = true;
        const message = error instanceof Error ? error.message : String(error);
        if (!message.includes(refusal.expectedError)) {
          throw new Error(caseId + ': expected error containing ' + refusal.expectedError + ', got ' + message);
        }
      }
      if (!threw) throw new Error(caseId + ': expected refusal but compilation succeeded');
    }
  } else {
    throw new Error(caseId + ': unknown kind ' + String(kind));
  }
  passed.push(caseId);
}

console.log(JSON.stringify({
  ok: true,
  packageVersion: pc.PROJECTION_CORE_IDENTITY.packageVersion,
  packageUrl: pcUrl,
  solscriptUrl: solUrl,
  corpusCases: passed,
}));
`;

function main(): void {
  assertEqual(PROJECTION_PACKAGE_NAME, '@nexus/projection-core', 'source alias package name');
  assertEqual(PROJECTION_PACKAGE_VERSION, '0.3.0', 'source alias package version');
  assertEqual(PROJECTION_CORE_IDENTITY.packageVersion, PROJECTION_PACKAGE_VERSION, 'source identity version');

  const manifest = JSON.parse(
    readFileSync(join(ROOT, 'typescript', 'projection-core', 'package.json'), 'utf8'),
  ) as Record<string, unknown>;
  assertEqual(manifest.version, PROJECTION_PACKAGE_VERSION, 'package.json version');
  assertEqual(manifest.main, './dist/index.js', 'package.json main');
  assertEqual(manifest.types, './dist/index.d.ts', 'package.json types');
  const exportsField = manifest.exports as Record<string, Record<string, string>>;
  assertEqual(exportsField['.']?.default, './dist/index.js', 'package.json root default export');
  assertEqual(exportsField['.']?.types, './dist/index.d.ts', 'package.json root types export');
  assert(
    existsSync(join(ROOT, 'typescript', 'projection-core', 'tsconfig.build.json')),
    'package build config exists',
  );

  const sourceCatalog = catalogManifestIdentity();
  const sourceHosts = hostManifestIdentity();
  const recomputedCatalog = `sha256:${sha256Hex(
    canonicalJson({
      id: sourceCatalog.id,
      version: sourceCatalog.version,
      entries: CANONICAL_WIDGET_CATALOG,
    }),
  )}`;
  const recomputedHosts = `sha256:${sha256Hex(
    canonicalJson({
      id: sourceHosts.id,
      version: sourceHosts.version,
      entries: PINNED_HOST_DEFINITIONS,
    }),
  )}`;
  assertEqual(sourceCatalog.digest, recomputedCatalog, 'source catalog digest through SOLScript');
  assertEqual(sourceHosts.digest, recomputedHosts, 'source host digest through SOLScript');

  const tempRoot = mkdtempSync(join(tmpdir(), 'projection-core-package-'));
  try {
    const tempProjection = join(tempRoot, 'projection-core');
    const tempSolscript = join(tempRoot, 'solscript');
    const tempConsumer = join(tempRoot, 'consumer');
    copyPackage(join(ROOT, 'typescript', 'projection-core'), tempProjection);
    copyPackage(join(ROOT, 'typescript', 'solscript'), tempSolscript);

    mkdirSync(join(tempRoot, 'node_modules', '@types'), { recursive: true });
    symlinkSync(
      join(ROOT, 'node_modules', '@types', 'node'),
      join(tempRoot, 'node_modules', '@types', 'node'),
      'dir',
    );
    const tsc = join(ROOT, 'node_modules', '.bin', 'tsc');
    const runTsc = (cwd: string, args: string[]): void => {
      try {
        execFileSync(tsc, args, { cwd, stdio: 'pipe' });
      } catch (error) {
        const stdout = String((error as { stdout?: Buffer }).stdout ?? '');
        const stderr = String((error as { stderr?: Buffer }).stderr ?? '');
        fail(`tsc ${args.join(' ')} failed in ${cwd}:\n${stdout}${stderr}`);
      }
    };
    runTsc(tempSolscript, ['-p', 'tsconfig.build.json']);
    mkdirSync(join(tempProjection, 'node_modules', '@nexus'), { recursive: true });
    symlinkSync(tempSolscript, join(tempProjection, 'node_modules', '@nexus', 'solscript'), 'dir');
    runTsc(tempProjection, ['-p', 'tsconfig.build.json']);
    runTsc(tempProjection, ['-p', 'tsconfig.json', '--noEmit']);

    assert(existsSync(join(tempProjection, 'dist', 'index.js')), 'built dist/index.js exists');
    assert(existsSync(join(tempProjection, 'dist', 'index.d.ts')), 'built dist/index.d.ts exists');
    const distEntries = readFileSync(
      join(tempProjection, 'dist', 'index.js'),
      'utf8',
    );
    assert(
      distEntries.includes('identity.js'),
      'built dist/index.js exports the identity module with explicit extension',
    );

    mkdirSync(join(tempConsumer, 'node_modules', '@nexus'), { recursive: true });
    symlinkSync(
      tempProjection,
      join(tempConsumer, 'node_modules', '@nexus', 'projection-core'),
      'dir',
    );
    symlinkSync(tempSolscript, join(tempConsumer, 'node_modules', '@nexus', 'solscript'), 'dir');
    writeFileSync(join(tempConsumer, 'consumer.mjs'), consumerSource);

    const output = execFileSync(
      process.execPath,
      ['consumer.mjs', join(ROOT, 'tests', 'fixtures', 'contract', 'cases')],
      { cwd: tempConsumer, encoding: 'utf8' },
    ).trim();
    const summary = JSON.parse(output.split('\n').at(-1) ?? '{}') as {
      ok?: boolean;
      packageVersion?: string;
      packageUrl?: string;
      solscriptUrl?: string;
      corpusCases?: string[];
    };
    assert(summary.ok === true, 'consumer verification returned ok');
    assertEqual(summary.packageVersion, PROJECTION_PACKAGE_VERSION, 'built package version');
    assert(
      Array.isArray(summary.corpusCases) && summary.corpusCases.length > 0,
      'built dist ran the T0 corpus',
    );
    console.log('[verify-projection-core-package] source alias: OK');
    console.log(
      `[verify-projection-core-package] independent temp build: OK (${PROJECTION_PACKAGE_NAME}@${PROJECTION_PACKAGE_VERSION})`,
    );
    console.log(`[verify-projection-core-package] consumer package URL: ${summary.packageUrl}`);
    console.log(`[verify-projection-core-package] consumer SOLScript URL: ${summary.solscriptUrl}`);
    console.log(
      `[verify-projection-core-package] duplicate instance checks: OK (single package + single SOLScript instance)`,
    );
    console.log(
      `[verify-projection-core-package] T0 corpus through built dist: OK (${summary.corpusCases?.join(', ')})`,
    );
  } finally {
    rmSync(tempRoot, { recursive: true, force: true });
  }
}

main();
