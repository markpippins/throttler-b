/**
 * Single entrypoint for this repo's script-style conformance suites.
 *
 * These are not vitest suites. Each file exports a runner that returns
 * `{ allPassed, logs }` (or throws) instead of registering `test()` blocks, so
 * `vitest run` reports "No test suite found in file". Before this file existed
 * most of them exported a runner that nothing imported and could never run.
 *
 * Suites are listed explicitly rather than globbed, because one group needs
 * something this repository does not contain:
 *   - `doctrineLookup.pg.test.ts` needs a live PostgreSQL.
 *
 * The replay-verifier corpus (`F0[1-7]_*.json`) is vendored at
 * `tests/fixtures/replay` (architect ruling `65c0b944`), so the two replay
 * suites run as a real gate instead of reporting SKIP. `REPLAY_FIXTURES_DIR`
 * may still override the directory — e.g. to point at the upstream corpus at
 * `python/governance-envelope/replay_fixtures` in the parent nexus repository.
 * If a corpus is genuinely absent, the suite reports SKIP rather than being
 * passed off as green or as a failure. If the directory exists but is missing
 * any of F01–F07, the replay suites FAIL: a partially vendored corpus would
 * otherwise run a subset and misreport it as complete coverage.
 *
 * `typescript/projection-core/src` and `widgets/surface-ui/src/core` are
 * byte-identical copies (reconciled 2026-12-03; projection-core is canonical),
 * and both are run deliberately so drift fails a suite instead of shipping
 * two vocabularies.
 */

import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { runApiServiceTests } from '../src/services/apiService.test.js';
import { runFleetClient } from '../src/surface/tests/fleetReleaseClient.test.js';
import { runFleetContext } from '../src/surface/tests/fleetReleaseContext.test.js';
import { runThemeAndGenerativeTests } from '../src/surface/tests/themeAndGenerative.test.js';
import { runRegistryConformance as pcRegistryConformance } from '../typescript/projection-core/src/runtime/doctrineLookup.registry.test.js';
import { runDoctrineLookupConformance as pcDoctrineLookup } from '../typescript/projection-core/src/runtime/doctrineLookup.test.js';
import { runLifecycleConformance as pcLifecycle } from '../typescript/projection-core/src/runtime/lifecycle.test.js';
import {
  runReplayConformance as pcReplay,
  type ReplayFixtureDocument,
} from '../typescript/projection-core/src/runtime/replayVerifier.test.js';
import { runWitnessedRunConformance as pcWitnessedRun } from '../typescript/projection-core/src/runtime/witnessedRun.test.js';
import { runContractCatalogConformance as pcContractCatalog } from '../typescript/projection-core/src/widget/contractCatalog.test.js';
import { runCompositionConformance as pcComposition } from '../typescript/projection-core/src/types/composition.test.js';
import { runCompositionEmissionConformance as pcCompositionEmission } from '../typescript/projection-core/src/compiler/synthesizeComposition.test.js';
import { runRendererHostConformance as pcRendererHost } from '../typescript/projection-core/src/runtime/rendererHost.test.js';
import { runWidgetRegistryConformance as pcWidgetRegistry } from '../typescript/projection-core/src/runtime/widgetRegistry.test.js';
import { runRegistryConformance as uiRegistryConformance } from '../widgets/surface-ui/src/core/runtime/doctrineLookup.registry.test.js';
import { runDoctrineLookupConformance as uiDoctrineLookup } from '../widgets/surface-ui/src/core/runtime/doctrineLookup.test.js';
import { runLifecycleConformance as uiLifecycle } from '../widgets/surface-ui/src/core/runtime/lifecycle.test.js';
import { runReplayConformance as uiReplay } from '../widgets/surface-ui/src/core/runtime/replayVerifier.test.js';
import { runWitnessedRunConformance as uiWitnessedRun } from '../widgets/surface-ui/src/core/runtime/witnessedRun.test.js';
import { runContractCatalogConformance as uiContractCatalog } from '../widgets/surface-ui/src/core/widget/contractCatalog.test.js';
import { runCompositionConformance as uiComposition } from '../widgets/surface-ui/src/core/types/composition.test.js';
import { runCompositionEmissionConformance as uiCompositionEmission } from '../widgets/surface-ui/src/core/compiler/synthesizeComposition.test.js';
import { runRendererHostConformance as uiRendererHost } from '../widgets/surface-ui/src/core/runtime/rendererHost.test.js';
import { runWidgetRegistryConformance as uiWidgetRegistry } from '../widgets/surface-ui/src/core/runtime/widgetRegistry.test.js';
import { runSlotCompositionConformance as uiSlotComposition } from '../src/surface/tests/slotComposition.test.js';
import { runCanvas2dAdapterConformance } from '../src/surface/tests/canvas2dAdapter.test.js';
import { runCanvas2dGuardSurfaceConformance } from '../src/surface/tests/canvas2dGuardSurface.test.js';
import { runSlotHostPropsDomConformance } from '../src/surface/tests/slotHostPropsDom.test.js';
import { runAggregatePlatformVisualizerConformance } from '../src/surface/tests/aggregatePlatformVisualizer.test.js';
import { runHierarchyNavigatorConformance } from '../src/surface/tests/hierarchyNavigator.test.js';
import { runScd4DocumentInspectorConformance } from '../src/surface/tests/scd4DocumentInspector.test.js';
import { runSurfaceRelicReachabilityConformance } from '../src/surface/tests/surfaceRelicReachability.test.js';
import { runWorkRequestReducerBoardConformance } from '../src/surface/tests/workRequestReducerBoard.test.js';
import { runGestaltPressureTablesConformance } from '../src/surface/tests/gestaltPressureTables.test.js';
import { runSurfaceShellDomConformance } from '../src/surface/tests/surfaceShellDom.test.js';
import { runSurfaceProvenanceConformance } from '../src/surface/tests/surfaceProvenance.test.js';
import { runDiagramSurfaceProvenanceConformance } from '../src/surface/tests/diagramSurfaceProvenance.test.js';
import { runSurfaceInspectorRecordsConformance } from '../src/surface/tests/surfaceInspectorRecords.test.js';
import { runRelicInteractionDomConformance } from '../src/surface/tests/relicInteractionDom.test.js';
import { runSurfaceLayoutModelConformance } from '../src/surface/tests/surfaceLayoutModel.test.js';
import { runSurfaceBuilderDomConformance } from '../src/surface/tests/surfaceBuilderDom.test.js';
import { runHostWidgetSeamConformance } from '../src/surface/tests/hostWidgetSeam.test.js';
import { runRelicWidgetConformance } from '../src/surface/tests/relicWidgets.test.js';
import { runSurfaceLibraryConformance } from '../src/surface/tests/surfaceLibrary.test.js';
import { runSurfaceEventWiringConformance } from '../src/surface/tests/surfaceEventWiring.test.js';
import { runWidgetTypePinConformance } from '../src/surface/tests/widgetTypePin.test.js';
import { runSurfaceLibraryPolishConformance } from '../src/surface/tests/surfaceLibraryPolish.test.js';
import { runHierarchyMoveConformance } from '../src/surface/tests/hierarchyMove.test.js';
import { runHierarchyEditConformance } from '../src/surface/tests/hierarchyEdit.test.js';
import { runSurfaceLibraryPreviewConformance } from '../src/surface/tests/surfaceLibraryPreview.test.js';
import { runSurfaceTargetConformance } from '../src/surface/tests/surfaceTarget.test.js';
import { runSurfaceSaveConformance } from '../src/surface/tests/surfaceSave.test.js';
import { runSurfaceOrganizeConformance } from '../src/surface/tests/surfaceOrganize.test.js';
import { runSurfaceSessionConformance } from '../src/surface/tests/surfaceSession.test.js';
import { runSurfaceFeedConformance } from '../src/surface/tests/surfaceFeed.test.js';
import { runSurfaceFeedMountConformance } from '../src/surface/tests/surfaceFeedMount.test.js';
import { runCatalogExportConformance } from '../src/surface/tests/catalogExport.test.js';
import { runSlotGuardConformance as pcSlotGuards } from '../typescript/projection-core/src/runtime/slotGuards.test.js';
import { runSlotGuardConformance as uiSlotGuards } from '../widgets/surface-ui/src/core/runtime/slotGuards.test.js';
import { runSlotGuardSurfaceConformance } from '../src/surface/tests/slotGuards.test.js';
import { runContractCorpusConformance } from '../tests/contract-corpus.test';
import { runProjectionCorePackageConformance } from '../tests/projection-core-package.test';

type Runnable = () => unknown | Promise<unknown>;

const REPLAY_FIXTURES_DIR = process.env.REPLAY_FIXTURES_DIR ?? 'tests/fixtures/replay';
const replayCorpusAvailable = existsSync(REPLAY_FIXTURES_DIR);

/** The vendored corpus is all-or-nothing: a partially present corpus must fail, not pass. */
const EXPECTED_REPLAY_FIXTURES = ['F01', 'F02', 'F03', 'F04', 'F05', 'F06', 'F07'] as const;

async function loadReplayDocuments(): Promise<ReplayFixtureDocument[]> {
  const names = (await readdir(REPLAY_FIXTURES_DIR))
    .filter((name) => /^F0[1-7]_.*\.json$/.test(name))
    .sort();
  const missing = EXPECTED_REPLAY_FIXTURES.filter(
    (id) => !names.some((name) => name.startsWith(`${id}_`)),
  );
  if (missing.length > 0) {
    throw new Error(
      `incomplete replay corpus at ${REPLAY_FIXTURES_DIR}: missing ${missing.join(', ')} ` +
        `(${names.length}/${EXPECTED_REPLAY_FIXTURES.length} present)`,
    );
  }
  return Promise.all(
    names.map(async (name) =>
      JSON.parse(await readFile(join(REPLAY_FIXTURES_DIR, name), 'utf8')) as ReplayFixtureDocument,
    ),
  );
}

const SUITES: ReadonlyArray<{ name: string; run: Runnable }> = [
  { name: 'fleet-release-client', run: runFleetClient },
  { name: 'fleet-release-context', run: runFleetContext },
  { name: 'theme-and-generative (B-4/Phase-3)', run: runThemeAndGenerativeTests },
  { name: 'api-service', run: runApiServiceTests },
  { name: 'projection-core/registry', run: pcRegistryConformance },
  { name: 'projection-core/doctrine-lookup', run: pcDoctrineLookup },
  { name: 'projection-core/lifecycle', run: pcLifecycle },
  { name: 'projection-core/witnessed-run', run: pcWitnessedRun },
  { name: 'projection-core/contract-catalog', run: pcContractCatalog },
  { name: 'projection-core/composition', run: pcComposition },
  { name: 'projection-core/composition-emission', run: pcCompositionEmission },
  { name: 'projection-core/renderer-host', run: pcRendererHost },
  { name: 'projection-core/widget-registry', run: pcWidgetRegistry },
  { name: 'projection-core/package-identity (T1)', run: runProjectionCorePackageConformance },
  { name: 'contract-corpus (T0 oracle)', run: runContractCorpusConformance },
  { name: 'surface/slot-composition', run: uiSlotComposition },
  { name: 'surface/canvas2d-adapter', run: runCanvas2dAdapterConformance },
  { name: 'surface/canvas2d-guard-surface', run: runCanvas2dGuardSurfaceConformance },
  { name: 'surface/slot-host-props-dom', run: runSlotHostPropsDomConformance },
  { name: 'surface/aggregate-platform-visualizer', run: runAggregatePlatformVisualizerConformance },
  { name: 'surface/hierarchy-navigator', run: runHierarchyNavigatorConformance },
  { name: 'surface/scd4-document-inspector', run: runScd4DocumentInspectorConformance },
  { name: 'surface/wr-reducer-board', run: runWorkRequestReducerBoardConformance },
  { name: 'surface/gestalt-pressure-tables', run: runGestaltPressureTablesConformance },
  { name: 'surface/relic-reachability', run: runSurfaceRelicReachabilityConformance },
  { name: 'surface/shell-dom', run: runSurfaceShellDomConformance },
  { name: 'surface/provenance', run: runSurfaceProvenanceConformance },
  { name: 'surface/diagram-surface-provenance', run: runDiagramSurfaceProvenanceConformance },
  { name: 'surface/inspector-records', run: runSurfaceInspectorRecordsConformance },
  { name: 'surface/relic-interaction-dom', run: runRelicInteractionDomConformance },
  { name: 'surface/layout-model', run: runSurfaceLayoutModelConformance },
  { name: 'surface/builder-dom', run: runSurfaceBuilderDomConformance },
  { name: 'surface/host-widget-seam', run: runHostWidgetSeamConformance },
  { name: 'surface/relic-widgets', run: runRelicWidgetConformance },
  { name: 'surface/library', run: runSurfaceLibraryConformance },
  { name: 'surface/event-wiring', run: runSurfaceEventWiringConformance },
  { name: 'surface/widget-type', run: runWidgetTypePinConformance },
  { name: 'surface/library-polish', run: runSurfaceLibraryPolishConformance },
  { name: 'surface/hierarchy-move', run: runHierarchyMoveConformance },
  { name: 'surface/hierarchy-edit', run: runHierarchyEditConformance },
  { name: 'surface/library-preview', run: runSurfaceLibraryPreviewConformance },
  { name: 'surface/target', run: runSurfaceTargetConformance },
  { name: 'surface/save', run: runSurfaceSaveConformance },
  { name: 'surface/organize', run: runSurfaceOrganizeConformance },
  { name: 'surface/session', run: runSurfaceSessionConformance },
  { name: 'surface/feed', run: runSurfaceFeedConformance },
  { name: 'surface/feed-mount', run: runSurfaceFeedMountConformance },
  { name: 'surface/catalog-export', run: runCatalogExportConformance },
  { name: 'surface/slot-guards', run: runSlotGuardSurfaceConformance },
  { name: 'projection-core/slot-guards', run: pcSlotGuards },
  { name: 'surface-ui/slot-guards', run: uiSlotGuards },
  { name: 'surface-ui/registry', run: uiRegistryConformance },
  { name: 'surface-ui/doctrine-lookup', run: uiDoctrineLookup },
  { name: 'surface-ui/lifecycle', run: uiLifecycle },
  { name: 'surface-ui/witnessed-run', run: uiWitnessedRun },
  { name: 'surface-ui/contract-catalog', run: uiContractCatalog },
  { name: 'surface-ui/composition', run: uiComposition },
  { name: 'surface-ui/composition-emission', run: uiCompositionEmission },
  { name: 'surface-ui/renderer-host', run: uiRendererHost },
  { name: 'surface-ui/widget-registry', run: uiWidgetRegistry },
];

const REPLAY_SUITES: ReadonlyArray<{ name: string; run: Runnable }> = replayCorpusAvailable
  ? [
      {
        name: 'projection-core/replay-verifier',
        run: async () => pcReplay(await loadReplayDocuments()),
      },
      { name: 'surface-ui/replay-verifier', run: async () => uiReplay(await loadReplayDocuments()) },
    ]
  : [];

function readResult(value: unknown): { passed: boolean; logs: string[] } {
  if (value && typeof value === 'object' && 'allPassed' in value) {
    const r = value as { allPassed?: unknown; logs?: unknown };
    const logs = Array.isArray(r.logs) ? r.logs.map(String) : [];
    return { passed: r.allPassed === true, logs };
  }
  // Runners that return void signal failure by throwing.
  return { passed: true, logs: [] };
}

async function main(): Promise<void> {
  let failed = 0;
  let skipped = 0;

  for (const suite of [...SUITES, ...REPLAY_SUITES]) {
    try {
      const { passed, logs } = readResult(await suite.run());
      for (const line of logs) console.log(`    ${line}`);
      if (passed) {
        console.log(`  PASS  ${suite.name}`);
      } else {
        failed += 1;
        console.error(`  FAIL  ${suite.name}`);
      }
    } catch (error) {
      failed += 1;
      console.error(
        `  FAIL  ${suite.name}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  if (!replayCorpusAvailable) {
    skipped = 2;
    console.log(
      `  SKIP  projection-core/replay-verifier, surface-ui/replay-verifier — ` +
        `no fixture corpus at ${REPLAY_FIXTURES_DIR} (vendored F0[1-7]_*.json missing; set REPLAY_FIXTURES_DIR to override)`,
    );
  }

  const ran = SUITES.length + REPLAY_SUITES.length;
  console.log(
    `\n${ran - failed}/${ran} suites passed` + (skipped ? `, ${skipped} skipped` : ''),
  );
  process.exit(failed === 0 ? 0 : 1);
}

void main();
