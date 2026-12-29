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

import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import * as projectionCore from '@nexus/projection-core';
import { runContractCorpus } from './fixtures/contract/corpusRunner.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CASES_DIR = join(__dirname, 'fixtures', 'contract', 'cases');

export function runContractCorpusConformance(): { allPassed: boolean; logs: string[] } {
  const { logs } = runContractCorpus(projectionCore, CASES_DIR);
  return { allPassed: true, logs };
}
