/**
 * Mount fixtures for the two props-only relics wired into the shipped surface
 * (follow-up #1 after PR #19, record `853550e1`).
 *
 * Neither relic has a live feed in this build, and neither is given a fake
 * endpoint to stand in for one:
 *
 *  - `HierarchyNavigator` expects System → Subsystem → Feature. The app holds
 *    no hierarchy feed, so the tree is projected from the existing synthetic
 *    platform fixture (`samplePlatformDomains`) along that fixture's own
 *    `systemId` relation: services become subsystems, and features stay empty
 *    because the fixture holds no feature records.
 *  - `Scd4DocumentInspector` expects system documentation (disk/API tabs plus
 *    harvest context). No documentation endpoint exists in this build, so only
 *    a fixture Readme is supplied; the other document tabs are genuinely empty
 *    and the harvest tab renders its own absent state.
 *
 * The shell marks a selected non-ruled relic with `data-relic-binding="fixture"`;
 * inventory cards and host-mounted relics also carry `data-relic-binding="fixture"`
 * and `data-relic-preview="true"` so previews stay distinct from the live ruled detail.
 */

import type { HierarchySystem } from '../relics/HierarchyNavigator';
import type { Scd4SystemDocument } from '../relics/Scd4DocumentInspector';
import { samplePlatformDomains } from '../relics/data-views/types';

export interface PlatformHierarchyFixture {
  systems: HierarchySystem[];
  /** Every system id, so a mounted navigator opens with its children visible. */
  expandedIds: ReadonlySet<string>;
}

/**
 * Projects the platform fixture onto the navigator's three levels. Deterministic:
 * `samplePlatformDomains()` is sorted by id and services keep fixture order.
 */
export function platformHierarchyFixture(): PlatformHierarchyFixture {
  const { systems, services } = samplePlatformDomains();

  const projected: HierarchySystem[] = systems.map((system) => ({
    id: system.id,
    name: system.name,
    description: system.description,
    status: system.status,
    subsystems: services
      .filter((service) => service.systemId === system.id)
      .map((service) => ({
        id: service.id,
        name: service.name,
        description: `${service.type} · ${service.environment} · ${service.version}`,
        systemId: system.id,
        status: service.status,
        // The fixture carries no feature records; an empty list is the truth.
        features: [],
      })),
  }));

  return {
    systems: projected,
    expandedIds: new Set(projected.map((system) => system.id)),
  };
}

export const SURFACE_SYSTEM_DOCUMENT_ID = 'surface-ui';

const SURFACE_README = [
  '# Surface UI',
  '',
  'Recomposed Throttler toolspace built from the harvested relic catalog.',
  '',
  '- **Relic Inventory** — live previews of every absorbed relic.',
  '- **Surface Builder** — palette/placement authoring, fixture preview mount, and named surface library.',
  '- **Governance & SolScript** — admission receipts and doctrine checks.',
  '- **VFS Projection** — filesystem nodes projected onto entity schemas.',
  '- **Subfolder Registry** — scanned widget manifests and projection bindings.',
  '',
  '> Mount fixture: the disk/API documentation and harvest-context tabs have no',
  '> source in this build, so they stay empty instead of being fabricated.',
].join('\n');

/**
 * A document for the surface the shell itself renders. Only the Readme tab is
 * populated; `artifacts` is empty because none are recorded for this system.
 */
export function surfaceSystemDocumentFixture(): Scd4SystemDocument {
  return {
    system: {
      id: SURFACE_SYSTEM_DOCUMENT_ID,
      name: 'Surface UI',
      description:
        'Projection-core recomposed surface: harvested relics, ViewSpec switchboard and governance workbench.',
    },
    tabs: [{ id: 'readme', content: SURFACE_README, source: 'default' }],
    artifacts: [],
  };
}
