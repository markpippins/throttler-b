/**
 * Throttler T0 contract corpus oracle.
 *
 * Runs every serialized contract case in `tests/fixtures/contract/cases` through
 * the public `@nexus/projection-core` entry and asserts normalized equality with
 * the committed expected output (ordered slots + widget.type identities).
 *
 * Refusal cases (missing type / unknown host) assert the compiler throws.
 *
 * The known parent divergence — base Throttler (81302e49, no widgetType pin)
 * compiles the five relic capabilities to DataTable/InspectorPanel/DataTable/
 * KanbanBoard/DataTable — is documented as expected-failure text in
 * case-01-relic-identity.json (Analyst record
 * 794c5182-682a-4f9b-a0a8-42cc261f1378) and is NOT asserted, so this suite
 * does not fail on it. At T2 cutover, equality replaces that divergence
 * assertion (see tests/fixtures/contract/README.md).
 *
 * Script-style suite: exported runner returns { allPassed, logs }, matching the
 * harness in scripts/run-tests.ts.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  analyzeComposition,
  catalogDefinitionResolver,
  compileDesignIR,
  compileSurfaceSpec,
  evaluateSlotGuards,
  registerPinnedHosts,
  WidgetCatalog,
} from '@nexus/projection-core';
import { registerRelicStubs } from '../src/surface/tests/relicStubs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CASES_DIR = join(__dirname, 'fixtures', 'contract', 'cases');

function stable(value: unknown): string {
  // Deterministic insertion order is preserved (objects are built with literal
  // key order and JSON.parse preserves it); compilation is deterministic, so
  // plain stringify is a stable normalized comparison.
  return JSON.stringify(value);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  const a = stable(actual);
  const b = stable(expected);
  if (a !== b) {
    throw new Error(`${message}:\nexpected:\n${b}\nactual:\n${a}`);
  }
}

function normalizeGuardReport(report: unknown): unknown {
  const slotsByHost = (report as any).slotsByHost as Map<string, any[]>;
  return {
    refusals: (report as any).refusals,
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
    readSetDigest: (report as any).readSetDigest,
  };
}

export function runContractCorpusConformance(): { allPassed: boolean; logs: string[] } {
  const logs: string[] = [];
  // Installs no-op host implementations for the five ruled relic ids so authored
  // output is mountable; mirrors surfaceBuilderDom.test.ts.
  registerRelicStubs();

  const catalog = registerPinnedHosts(new WidgetCatalog());
  const resolver = catalogDefinitionResolver(catalog);

  const files = readdirSync(CASES_DIR).filter((f) => f.endsWith('.json')).sort();

  for (const file of files) {
    const fixture = JSON.parse(readFileSync(join(CASES_DIR, file), 'utf8')) as any;
    const { caseId, title, kind, compile: entry, input, expected } = fixture;

    if (kind === 'equality') {
      let actual: unknown;
      if (entry === 'designIR') {
        actual = compileDesignIR(input);
      } else if (entry === 'surfaceSpec') {
        actual = compileSurfaceSpec(input.id, input);
      } else if (entry === 'guard') {
        const analysis = analyzeComposition(input.spec, resolver);
        const report = evaluateSlotGuards(
          analysis.slotsByHost,
          input.guardTable,
          input.readSet,
          {
            has: (id: string) => id === 'guard-systems',
            evaluate: () => ({
              passed: false,
              reason: 'policy denied',
              readSetDigest: input.readSet.digest,
            }),
          },
        );
        actual = normalizeGuardReport(report);
      } else {
        throw new Error(`${caseId}: unknown compile entry "${String(entry)}"`);
      }
      equal(actual, expected, `${caseId} (${title})`);
      logs.push(`${caseId}: equality OK — ${title}`);
    } else if (kind === 'refusal') {
      for (const refusal of fixture.refusals) {
        let threw = false;
        try {
          if (entry === 'designIR') compileDesignIR(refusal.input);
          else compileSurfaceSpec(refusal.input.id, refusal.input);
        } catch (error) {
          threw = true;
          const message = (error as Error).message;
          if (!message.includes(refusal.expectedError)) {
            throw new Error(
              `${caseId}: expected error to contain "${refusal.expectedError}", got "${message}"`,
            );
          }
        }
        if (!threw) {
          throw new Error(`${caseId}: expected a refusal, but compilation succeeded`);
        }
      }
      logs.push(`${caseId}: refusal OK — ${title}`);
    } else {
      throw new Error(`${caseId}: unknown kind "${String(kind)}"`);
    }
  }

  return { allPassed: true, logs };
}
