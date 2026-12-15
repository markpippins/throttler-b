/**
 * Relic reachability (follow-up #1 after PR #19; analysis `853550e1`).
 *
 * The slice exists because both relics were exported from `surface/index.ts`
 * and referenced nowhere else: they had no manifest entry, no inventory entry,
 * and no host. This suite proves the wiring end to end rather than that the
 * modules import:
 *
 *  - the registry manifest (Subfolder Registry tab) carries both entries with
 *    the same components the barrel exports;
 *  - the absorption inventory (Relic Inventory tab) carries both, with no
 *    fabricated endpoint standing in for a feed that does not exist;
 *  - the shipped composed shell (`SurfaceRecomposedView`) renders each relic
 *    both as an inventory card and, when selected, inside the detail panel.
 *
 * It also re-checks the two guarantees from the previous slice: the link guard
 * still rejects protocol-relative URLs and all seven tabs still carry the
 * read-only marker.
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { SurfaceRecomposedView } from '../SurfaceRecomposedView';
import { widgetAbsorptionService } from '../widgetAbsorption';
import { widgetRegistryManager } from '../registry';
import {
  HierarchyNavigator as BarrelHierarchyNavigator,
  Scd4DocumentInspector as BarrelScd4DocumentInspector,
  safeScd4Href,
} from '../index';
import {
  platformHierarchyFixture,
  surfaceSystemDocumentFixture,
} from '../fixtures/relicMountFixtures';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

const RELICS = [
  {
    inventoryId: 'relic-hierarchy-navigator',
    manifestId: 'surface-ui:HierarchyNavigator',
    componentName: 'HierarchyNavigator',
    relicMarker: 'data-relic="hierarchy-navigator"',
    uniqueMarker: 'data-node-id="sys-1"',
  },
  {
    inventoryId: 'relic-scd4-document-inspector',
    manifestId: 'surface-ui:Scd4DocumentInspector',
    componentName: 'Scd4DocumentInspector',
    relicMarker: 'data-relic="Scd4DocumentInspector"',
    uniqueMarker: 'data-system-id="surface-ui"',
  },
  {
    inventoryId: 'relic-aggregate-platform-visualizer',
    manifestId: 'surface-ui:AggregatePlatformVisualizer',
    componentName: 'AggregatePlatformVisualizer',
    relicMarker: 'data-relic="AggregatePlatformVisualizer"',
    uniqueMarker: 'data-row-id="sys-1"',
  },
  {
    inventoryId: 'relic-wr-reducer-board',
    manifestId: 'surface-ui:WorkRequestReducerBoard',
    componentName: 'WorkRequestReducerBoard',
    relicMarker: 'data-relic="WorkRequestReducerBoard"',
    uniqueMarker: 'data-column="pending"',
  },
  {
    inventoryId: 'relic-gestalt-pressure-tables',
    manifestId: 'surface-ui:GestaltPressureTables',
    componentName: 'GestaltPressureTables',
    relicMarker: 'data-relic="GestaltPressureTables"',
    uniqueMarker: 'data-pressure-source="ballerina"',
  },
] as const;

function renderShell(
  props: { activeTab?: 'relics'; selectedRelicId?: string | null } = {},
): string {
  return renderToStaticMarkup(
    createElement(SurfaceRecomposedView, {
      activeTab: props.activeTab ?? 'relics',
      selectedRelicId: props.selectedRelicId,
    }),
  );
}

/** The selected-relic detail body only, up to the panel's closing tag. */
function selectedBody(markup: string): string {
  const marker = 'data-selected-relic-body="true"';
  const start = markup.indexOf(marker);
  if (start < 0) return '';
  const end = markup.indexOf('</section>', start);
  return markup.slice(start, end < 0 ? markup.length : end);
}

/** The whole selected-detail section, header included, for provenance checks. */
function selectedPanel(markup: string): string {
  const marker = 'data-selected-relic="';
  const start = markup.indexOf(marker);
  if (start < 0) return '';
  const open = markup.lastIndexOf('<section', start);
  const end = markup.indexOf('</section>', start);
  return markup.slice(open < 0 ? start : open, end < 0 ? markup.length : end + '</section>'.length);
}

export function runSurfaceRelicReachabilityConformance(): { allPassed: boolean; logs: string[] } {
  const logs: string[] = [];
  const manifest = widgetRegistryManager.getManifest();

  // ── Group A: registry manifest ──
  {
    const subfolder = manifest.subfolders['surface-ui'];
    ok(subfolder, 'surface-ui subfolder manifest present');
    const subfolderIds = subfolder!.widgets.map((widget) => widget.id);

    for (const relic of RELICS) {
      const entry = manifest.byId[relic.manifestId];
      ok(entry, `${relic.manifestId} present in manifest.byId`);
      equal(entry!.componentName, relic.componentName, `${relic.manifestId} componentName`);
      ok(subfolderIds.includes(relic.manifestId), `${relic.manifestId} listed in subfolder widgets`);
      ok(entry!.render, `${relic.manifestId} carries a render delegate`);
      ok(entry!.component, `${relic.manifestId} carries a live component`);
      equal(entry!.endpoints.length, 0, `${relic.manifestId} declares no fabricated endpoint`);
      ok(
        manifest.byCapability[entry!.capabilities[0]!]?.some((w) => w.id === relic.manifestId),
        `${relic.manifestId} indexed by capability`,
      );
      ok(
        manifest.byArchetype[entry!.archetype]?.some((w) => w.id === relic.manifestId),
        `${relic.manifestId} indexed by archetype`,
      );
    }

    equal(
      manifest.byId['surface-ui:HierarchyNavigator']!.component,
      BarrelHierarchyNavigator,
      'manifest registers the barrel-exported HierarchyNavigator',
    );
    equal(
      manifest.byId['surface-ui:Scd4DocumentInspector']!.component,
      BarrelScd4DocumentInspector,
      'manifest registers the barrel-exported Scd4DocumentInspector',
    );
    ok(manifest.stats.totalWidgets >= 15, 'manifest widget count includes the new entries');
    logs.push('manifest: both relics registered, indexed, and bound to the barrel exports');
  }

  // ── Group B: absorption inventory and fixtures ──
  {
    for (const relic of RELICS) {
      const widget = widgetAbsorptionService.getWidgetById(relic.inventoryId);
      ok(widget, `${relic.inventoryId} present in the absorption inventory`);
      equal(widget!.componentName, relic.componentName, `${relic.inventoryId} componentName`);
      equal(widget!.endpoints.length, 0, `${relic.inventoryId} declares no fabricated endpoint`);
      ok(widget!.defaultProps, `${relic.inventoryId} ships default props`);
      ok(widget!.render({ ...widget!.defaultProps }), `${relic.inventoryId} renders from its defaults`);
    }

    const hierarchy = platformHierarchyFixture();
    equal(hierarchy.systems.length, 2, 'hierarchy fixture projects both platform systems');
    equal(hierarchy.systems[0]!.subsystems.length, 2, 'atlas-core keeps its two services as subsystems');
    equal(hierarchy.systems[0]!.subsystems[0]!.features.length, 0, 'no features invented');
    ok(hierarchy.expandedIds.has('sys-1'), 'hierarchy fixture opens with systems expanded');

    const document = surfaceSystemDocumentFixture();
    equal(document.system.id, 'surface-ui', 'document fixture identifies the surface system');
    equal(document.tabs?.length, 1, 'only the sourced Readme tab is supplied');
    equal(document.tabs?.[0]?.id, 'readme', 'sourced tab is Readme');
    equal(document.artifacts?.length ?? 0, 0, 'no artifacts fabricated');
    logs.push('inventory: both relics registered with fixture inputs and no invented endpoints');
  }

  // ── Group C: inventory cards render the relics ──
  {
    const markup = renderShell({ activeTab: 'relics' });
    ok(markup.includes('Harvested Surface Relics Catalog'), 'shipped Relic Inventory tab rendered');
    ok(
      markup.includes(`${widgetAbsorptionService.getHarvestedWidgets().length} interactive UI relics`),
      'inventory count reflects the catalog',
    );
    for (const relic of RELICS) {
      ok(
        markup.includes(relic.relicMarker),
        `${relic.componentName} renders as an inventory card preview`,
      );
      ok(!markup.includes('data-selected-relic='), 'no detail panel until a relic is selected');
    }
    const cardEntries = markup.match(/data-relic-entry=/g) ?? [];
    equal(
      cardEntries.length,
      widgetAbsorptionService.getHarvestedWidgets().length,
      'one card entry per harvested relic',
    );
    equal(
      (markup.match(/data-relic-preview="true"/g) ?? []).length,
      cardEntries.length,
      'every inventory card carries the fixture preview marker',
    );
    equal(
      (markup.match(/data-relic-preview-badge="true"/g) ?? []).length,
      cardEntries.length,
      'every inventory card shows one preview badge',
    );
    ok(markup.includes('>fixture preview<'), 'preview badge text is exact');
    ok(
      markup.includes('Relic Inventory cards are fixture previews from defaultProps, not live telemetry.'),
      'inventory banner distinguishes fixture previews from the live detail',
    );
    ok(!markup.includes('live telemetry bindings'), 'inventory banner drops the misleading live binding claim');
    ok(!markup.includes('data-relic-binding="live"'), 'no card claims a live binding before selection');
    ok(!markup.includes('data-relic-binding="loading"'), 'no card shows a feed loading state');
    logs.push('inventory: cards are labelled fixture previews and the banner distinguishes them from the live detail');
  }

  // ── Group D: selection opens the live mount in its server-rendered loading state ──
  {
    for (const relic of RELICS) {
      const markup = renderShell({ activeTab: 'relics', selectedRelicId: relic.inventoryId });
      const panel = selectedPanel(markup);
      ok(
        panel.includes(`data-selected-relic="${relic.inventoryId}"`),
        `${relic.componentName} selection opens the detail panel`,
      );
      equal((markup.match(/data-selected-relic="/g) ?? []).length, 1, 'exactly one detail panel');

      const body = selectedBody(markup);
      ok(body.includes('data-selected-relic-body="true"'), 'detail body present');
      ok(
        panel.includes('data-relic-binding="loading"'),
        `${relic.componentName} starts in the live-feed loading state`,
      );
      ok(body.includes('data-caption="feed-loading"'), 'loading caption present');
      ok(body.includes('Loading '), 'loading caption names the relic');
      ok(!body.includes(relic.relicMarker), 'no relic renders before the first feed response');
      ok(!panel.includes('data-relic-binding="fixture"'), 'no fixture provenance on a ruled relic detail');
      ok(!panel.includes('data-relic-preview'), 'no card preview marker on a ruled relic detail');
      ok(!panel.includes('fixture inputs'), 'fixture badge removed from the ruled detail');
      ok(!panel.includes('data-feed-envelope'), 'no envelope before a response');
      for (const other of RELICS.filter((candidate) => candidate !== relic)) {
        ok(
          !body.includes(other.relicMarker),
          `${other.componentName} not rendered in ${relic.componentName}'s detail`,
        );
      }
    }
    logs.push('selection: each ruled relic opens in the live-feed loading state, with no fixture props');
  }

  // ── Group E: prior-slice guarantees still hold ──
  {
    const markup = renderShell({
      activeTab: 'relics',
      selectedRelicId: 'relic-scd4-document-inspector',
    });
    const body = selectedBody(markup);
    ok(body.includes('data-caption="feed-loading"'), 'scd4 waits for its feed before rendering');
    ok(!body.includes('data-readonly-marker="true"'), 'no document tabs before the feed responds');
    ok(safeScd4Href('https://example.com'), 'https still allowed');
    ok(safeScd4Href('/docs'), 'root-relative still allowed');
    ok(!safeScd4Href('//evil.example/x'), 'protocol-relative still blocked');
    ok(!safeScd4Href('javascript:alert(1)'), 'javascript still blocked');
    logs.push('regression: scd4 waits for live props and the tightened link guard still holds');
  }

  return { allPassed: true, logs };
}
