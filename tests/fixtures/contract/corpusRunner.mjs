import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Shared T0 contract corpus runner.
 *
 * Plain ESM with zero external dependencies so both the TypeScript suite
 * (`tests/contract-corpus.test.ts`) and the standalone built-dist consumer
 * (`scripts/verify-projection-core-package.ts`) execute the exact same oracle
 * logic without drift.
 */

function stable(value) {
  // Deterministic insertion order is preserved (objects are built with literal
  // key order and JSON.parse preserves it); compilation is deterministic, so
  // plain stringify is a stable normalized comparison.
  return JSON.stringify(value);
}

function equal(actual, expected, message) {
  const a = stable(actual);
  const b = stable(expected);
  if (a !== b) {
    throw new Error(`${message}:\nexpected:\n${b}\nactual:\n${a}`);
  }
}

export function normalizeGuardReport(report) {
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

/**
 * Runs every serialized fixture in `casesDir` through the supplied
 * `@nexus/projection-core` module namespace.
 *
 * @returns {{ corpusCases: string[], logs: string[] }}
 */
export function runContractCorpus(projectionCore, casesDir) {
  const catalog = projectionCore.registerPinnedHosts(new projectionCore.WidgetCatalog());
  const resolver = projectionCore.catalogDefinitionResolver(catalog);
  const files = readdirSync(casesDir).filter((f) => f.endsWith('.json')).sort();
  const corpusCases = [];
  const logs = [];

  for (const file of files) {
    const fixture = JSON.parse(readFileSync(join(casesDir, file), 'utf8'));
    const { caseId, title, kind, compile: entry, input, expected } = fixture;

    if (kind === 'equality') {
      let actual;
      if (entry === 'designIR') {
        actual = projectionCore.compileDesignIR(input);
      } else if (entry === 'surfaceSpec') {
        actual = projectionCore.compileSurfaceSpec(input.id, input);
      } else if (entry === 'guard') {
        const analysis = projectionCore.analyzeComposition(input.spec, resolver);
        const report = projectionCore.evaluateSlotGuards(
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
        throw new Error(`${caseId}: unknown compile entry "${String(entry)}"`);
      }
      equal(actual, expected, `${caseId} (${title})`);
      logs.push(`${caseId}: equality OK — ${title}`);
    } else if (kind === 'refusal') {
      for (const refusal of fixture.refusals) {
        let threw = false;
        try {
          if (entry === 'designIR') projectionCore.compileDesignIR(refusal.input);
          else projectionCore.compileSurfaceSpec(refusal.input.id, refusal.input);
        } catch (error) {
          threw = true;
          const message = error instanceof Error ? error.message : String(error);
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

    corpusCases.push(caseId);
  }

  return { corpusCases, logs };
}
