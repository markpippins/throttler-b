import React from 'react';
import type { CapabilityId } from '@nexus/projection-core';
import type { RelicArchetype } from '../types';
import type {
  WidgetManifestEntry,
  WidgetFunctionalCategory,
  SubfolderCatalogManifest,
  MasterWidgetManifest,
  ScannerOptions,
  RelicInputDescriptor,
  RelicEndpointDescriptor,
} from './manifest';
import {
  SparklineRelic,
  GaugeRelic,
  InventoryTableRelic,
  ExecutionStateConsoleRelic,
  CpfReadinessDialRelic,
  EntityCountsMatrixRelic,
  ConduitPlanKanbanRelic,
  AgentRecordTelemetryRelic,
  CrossReferenceLatticeRelic,
  OpenQuestionDeliberationRelic,
  AggregatePlatformVisualizerRelic,
} from '../relics/HarvestedRelics';
import type { AggregatePlatformVisualizerRelicProps } from '../relics/HarvestedRelics';
import { samplePlatformDomains } from '../relics/data-views/types';
import { HierarchyNavigator, type HierarchyNavigatorProps } from '../relics/HierarchyNavigator';
import { WorkRequestReducerBoardRelic, type WorkRequestReducerBoardRelicProps } from '../relics/HarvestedRelics';
import { GestaltPressureTablesRelic, type GestaltPressureTablesRelicProps } from '../relics/HarvestedRelics';
import { sampleGestaltPressure } from '../relics/GestaltPressureTables';
import { sampleWorkRequests } from '../relics/WorkRequestReducerBoard';
import { Scd4DocumentInspector, type Scd4DocumentInspectorProps } from '../relics/Scd4DocumentInspector';
import {
  platformHierarchyFixture,
  surfaceSystemDocumentFixture,
} from '../fixtures/relicMountFixtures';

/**
 * Known subfolders under widgets/ along with their configuration and default metadata.
 */
export interface WidgetSubfolderConfig {
  subfolder: string;
  path: string;
  displayName: string;
  description: string;
  version: string;
}

/** Backward compatibility alias */
export type AngularSubfolderConfig = WidgetSubfolderConfig;

const REGISTERED_WIDGET_SUBFOLDERS: Map<string, WidgetSubfolderConfig> = new Map([
  [
    'surface-ui',
    {
      subfolder: 'surface-ui',
      path: 'widgets/surface-ui',
      displayName: 'Surface UI Relics & Runtime',
      description: 'Canonical interactive widgets, execution consoles, telemetry monitors, and contract adapters.',
      version: '1.0.0',
    },
  ],
]);

/**
 * Register a new widgets/ subfolder to be scanned as more are added.
 */
export function registerWidgetSubfolder(config: WidgetSubfolderConfig): void {
  REGISTERED_WIDGET_SUBFOLDERS.set(config.subfolder, config);
}

/** Backward compatibility alias */
export const registerAngularSubfolder = registerWidgetSubfolder;

/**
 * Discover all registered and configured widgets/ subfolders.
 */
export function discoverWidgetSubfolders(): WidgetSubfolderConfig[] {
  return Array.from(REGISTERED_WIDGET_SUBFOLDERS.values());
}

/** Backward compatibility alias */
export const discoverAngularSubfolders = discoverWidgetSubfolders;

/**
 * Deduce or validate functional category (UI, Data, Utility) for a widget.
 */
export function inferFunctionalCategory(params: {
  componentName?: string;
  archetype?: RelicArchetype;
  capabilities?: CapabilityId[];
  tags?: string[];
  category?: WidgetFunctionalCategory;
}): WidgetFunctionalCategory {
  if (params.category) return params.category;
  const name = params.componentName || '';
  const tags = params.tags || [];
  const caps = params.capabilities || [];
  const combined = `${name} ${tags.join(' ')}`.toLowerCase();

  if (
    params.archetype === 'data-vis' ||
    caps.includes('MetricSeries' as CapabilityId) ||
    caps.includes('KeyMetricMatrix' as CapabilityId) ||
    /(?:sparkline|gauge|chart|metric|series|telemetry|matrix|stats|graph|counter|measure|timeseries)/i.test(combined)
  ) {
    return 'Data';
  }

  if (
    /(?:console|dial|readiness|guard|switchboard|audit|stream|policy|security|copilot|operator|workbench|governance|terminal|validator|tool)/i.test(combined)
  ) {
    return 'Utility';
  }

  return 'UI';
}

/**
 * Heuristic parser to extract component metadata from source code or TSX files.
 */
export function parseComponentMetadataFromSource(
  sourceText: string,
  filePath: string,
  subfolder: string
): Partial<WidgetManifestEntry> {
  // Extract export function / const Name
  const exportMatch = sourceText.match(/export\s+(?:default\s+)?(?:function|const)\s+([A-Za-z0-9_]+)/);
  const componentName = exportMatch ? exportMatch[1] : filePath.split('/').pop()?.replace(/\.[^/.]+$/, '') || 'UnknownWidget';

  // Extract API endpoint comments e.g. // API: GET /api/metrics/sparkline
  const apiMatches = Array.from(sourceText.matchAll(/\/\/\s*API:\s*([A-Z]+)\s+([^\n\r]+)/g));
  const endpoints: RelicEndpointDescriptor[] = apiMatches.map((m) => ({
    raw: m[0].replace('// API: ', '').trim(),
    method: m[1],
    signature: m[2].trim(),
  }));

  // Infer archetype from component name and code content
  let archetype: RelicArchetype = 'react-component';
  if (/(?:Sparkline|Gauge|Chart|Metric|Series|Graph)/i.test(componentName)) {
    archetype = 'data-vis';
  } else if (/(?:Console|Switchboard|Dial|Control|Panel|Director)/i.test(componentName)) {
    archetype = 'control-surface';
  } else if (/(?:Kanban|Board|Lattice|Deliberation|Tool|Editor|Sandbox)/i.test(componentName)) {
    archetype = 'interactive-tool';
  } else if (/(?:Canvas|Overlay|Stage)/i.test(componentName)) {
    archetype = 'canvas-element';
  }

  // Infer capability based on name keywords
  const capabilities: CapabilityId[] = [];
  if (/(?:Sparkline|Metric|Series|Velocity|Trend)/i.test(componentName)) {
    capabilities.push('MetricSeries' as CapabilityId);
  } else if (/(?:Gauge|Dial|Utilization|KPI|Matrix)/i.test(componentName)) {
    capabilities.push('KeyMetricMatrix' as CapabilityId);
  } else if (/(?:Inventory|Table|List|Entity|Collection)/i.test(componentName)) {
    capabilities.push('EntityCollection' as CapabilityId);
  } else if (/(?:Kanban|Pipeline|Plan|Status)/i.test(componentName)) {
    capabilities.push('StatusBoard' as CapabilityId);
  } else if (/(?:Lattice|Inspector|CrossReference)/i.test(componentName)) {
    capabilities.push('InspectorPanel' as CapabilityId);
  } else if (/(?:Telemetry|Stream|Audit|Console)/i.test(componentName)) {
    capabilities.push('AuditStream' as CapabilityId);
  } else if (/(?:Deliberation|Question|Consensus)/i.test(componentName)) {
    capabilities.push('ConsensusMatrix' as CapabilityId);
  } else {
    capabilities.push('EntityCollection' as CapabilityId);
  }

  // Extract props if destructuring syntax is present
  const propsMatch = sourceText.match(/(?:function|const)\s+[A-Za-z0-9_]+\s*(?:=\s*)?\(\s*\{([^}]+)\}/);
  const inputs: RelicInputDescriptor[] = [];
  if (propsMatch && propsMatch[1]) {
    const rawProps = propsMatch[1].split(',');
    for (const propStr of rawProps) {
      const trimmed = propStr.trim();
      if (!trimmed) continue;
      const [nameAndDefault] = trimmed.split(':');
      const [name, defaultVal] = nameAndDefault.split('=').map((s) => s.trim());
      if (name) {
        inputs.push({
          name,
          type: 'any',
          required: defaultVal === undefined,
          defaultValue: defaultVal,
        });
      }
    }
  }

  return {
    id: `${subfolder}:${componentName}`,
    name: componentName.replace(/([A-Z])/g, ' $1').trim(),
    componentName,
    exportName: sourceText.includes('export default') ? 'default' : componentName,
    subfolder,
    sourcePath: filePath,
    archetype,
    category: inferFunctionalCategory({ componentName, archetype, capabilities, tags: [subfolder, archetype, componentName.toLowerCase()] }),
    description: `Discovered component export ${componentName} located in ${filePath}`,
    capabilities,
    inputs,
    endpoints,
    tags: [subfolder, archetype, componentName.toLowerCase()],
    code: sourceText,
    projectionConfig: {
      defaultDensity: archetype === 'data-vis' ? 'compact' : 'normal',
      defaultLayout: archetype === 'control-surface' ? 'header' : archetype === 'interactive-tool' ? 'main' : 'sidebar',
      capabilities,
      variants: ['default'],
      events: ['click', 'select'],
    },
  };
}

/**
 * Catalog of canonical widgets in widgets/surface-ui.
 */
function scanSurfaceUiWidgets(): WidgetManifestEntry[] {
  const hierarchy = platformHierarchyFixture();
  const widgets: WidgetManifestEntry[] = [
    // 1. Sparkline
    {
      id: 'surface-ui:Sparkline',
      name: 'Sparkline Metric Monitor',
      componentName: 'Sparkline',
      exportName: 'default',
      subfolder: 'surface-ui',
      sourcePath: 'widgets/surface-ui/src/lib/seed.ts',
      archetype: 'data-vis',
      category: 'Data',
      description: 'Compact time-series monitor charting live telemetry and velocity trends.',
      capabilities: ['MetricSeries' as CapabilityId],
      tags: ['telemetry', 'chart', 'metrics', 'sparkline', 'timeseries'],
      inputs: [
        { name: 'data', type: 'number[]', required: false, defaultValue: [12, 19, 8, 15, 22, 28, 35], description: 'Array of sequential data points' },
        { name: 'color', type: 'string', required: false, defaultValue: '#3b82f6', description: 'Hex stroke color for sparkline' },
        { name: 'height', type: 'number', required: false, defaultValue: 48, description: 'Component pixel height' },
        { name: 'fill', type: 'boolean', required: false, defaultValue: true, description: 'Whether to render area gradient' },
      ],
      endpoints: [
        { raw: 'GET /api/telemetry/timeseries', method: 'GET', signature: '/api/telemetry/timeseries', description: 'Stream of real-time telemetry metrics' },
      ],
      projectionConfig: {
        defaultDensity: 'compact',
        defaultLayout: 'header',
        capabilities: ['MetricSeries' as CapabilityId],
        variants: ['line', 'area'],
        events: ['hover', 'click', 'inspect'],
      },
      code: `export default function Sparkline({ data, color = "#3b82f6" }) { ... }`,
      component: SparklineRelic,
      render: (props) => React.createElement(SparklineRelic, props),
      defaultProps: {
        data: [14, 21, 19, 27, 33, 29, 42, 38, 45],
        color: '#3b82f6',
        height: 48,
        fill: true,
      },
      mockData: { points: [14, 21, 19, 27, 33, 29, 42, 38, 45] },
    },

    // 2. Gauge
    {
      id: 'surface-ui:Gauge',
      name: 'Circular Utilization Gauge',
      componentName: 'Gauge',
      exportName: 'default',
      subfolder: 'surface-ui',
      sourcePath: 'widgets/surface-ui/src/lib/seed.ts',
      archetype: 'control-surface',
      category: 'Data',
      description: 'Radial meter indicating capacity, quota consumption, and system load metrics.',
      capabilities: ['KeyMetricMatrix' as CapabilityId],
      tags: ['gauge', 'quota', 'capacity', 'performance', 'radial'],
      inputs: [
        { name: 'value', type: 'number', required: true, defaultValue: 74, description: 'Current metric gauge value' },
        { name: 'max', type: 'number', required: false, defaultValue: 100, description: 'Maximum gauge scale ceiling' },
        { name: 'label', type: 'string', required: false, defaultValue: 'utilization', description: 'Sub-label displayed beneath meter' },
        { name: 'color', type: 'string', required: false, defaultValue: '#10b981', description: 'Primary meter progress stroke' },
      ],
      endpoints: [
        { raw: 'GET /api/system/utilization', method: 'GET', signature: '/api/system/utilization', description: 'System memory, inode, and quota utilization' },
      ],
      projectionConfig: {
        defaultDensity: 'compact',
        defaultLayout: 'header',
        capabilities: ['KeyMetricMatrix' as CapabilityId],
        variants: ['radial', 'half-dial'],
        events: ['change', 'click'],
      },
      code: `export default function Gauge({ value, max = 100, label = "utilization" }) { ... }`,
      component: GaugeRelic,
      render: (props) => React.createElement(GaugeRelic, props),
      defaultProps: {
        value: 78,
        max: 100,
        label: 'VFS Cache Usage',
        color: '#10b981',
      },
      mockData: { value: 78, max: 100, label: 'Capacity' },
    },

    // 3. Inventory Table
    {
      id: 'surface-ui:InventoryTable',
      name: 'Inventory & Stock Table',
      componentName: 'InventoryTable',
      exportName: 'default',
      subfolder: 'surface-ui',
      sourcePath: 'widgets/surface-ui/src/lib/seed.ts',
      archetype: 'react-component',
      category: 'UI',
      description: 'High-density entity table displaying inventory, stock balances, and allocation levels.',
      capabilities: ['EntityCollection' as CapabilityId],
      tags: ['table', 'inventory', 'entities', 'catalog', 'stock'],
      inputs: [
        { name: 'items', type: 'InventoryItem[]', required: false, description: 'Array of inventory items with stock counts and status' },
      ],
      endpoints: [
        { raw: 'GET /api/inventory/items', method: 'GET', signature: '/api/inventory/items', description: 'Retrieve paginated inventory entity items' },
      ],
      projectionConfig: {
        defaultDensity: 'normal',
        defaultLayout: 'main',
        capabilities: ['EntityCollection' as CapabilityId],
        variants: ['compact', 'detailed'],
        events: ['select', 'sort', 'filter'],
      },
      code: `export default function InventoryTable({ items = [] }) { ... }`,
      component: InventoryTableRelic,
      render: (props) => React.createElement(InventoryTableRelic, props),
      defaultProps: {},
    },

    // 4. Execution State Console
    {
      id: 'surface-ui:ExecutionStateConsole',
      name: 'Nebula Execution Switchboard',
      componentName: 'ExecutionStateConsole',
      exportName: 'default',
      subfolder: 'surface-ui',
      sourcePath: 'widgets/surface-ui/src/lib/seed.ts',
      archetype: 'control-surface',
      category: 'Utility',
      description: 'Telemetry switchboard displaying execution requests, leases, and attempt states.',
      capabilities: ['KeyMetricMatrix' as CapabilityId, 'AuditStream' as CapabilityId],
      tags: ['execution', 'switchboard', 'leases', 'pipeline', 'console'],
      inputs: [
        { name: 'title', type: 'string', required: false, defaultValue: 'Nebula Execution Switchboard' },
        { name: 'requests', type: 'Record<string, number>', required: false },
        { name: 'leases', type: 'Record<string, number>', required: false },
        { name: 'attempts', type: 'Record<string, number>', required: false },
        { name: 'totalRequests', type: 'number', required: false, defaultValue: 11 },
        { name: 'activeLeases', type: 'number', required: false, defaultValue: 1 },
      ],
      endpoints: [
        { raw: 'GET /api/nebula/execution/state', method: 'GET', signature: '/api/nebula/execution/state', description: 'Pipeline execution states and active leases' },
      ],
      projectionConfig: {
        defaultDensity: 'highSalience',
        defaultLayout: 'header',
        capabilities: ['KeyMetricMatrix' as CapabilityId, 'AuditStream' as CapabilityId],
        variants: ['default', 'dense'],
        events: ['refresh', 'inspect'],
      },
      code: `export default function ExecutionStateConsole({ title, requests, leases, attempts }) { ... }`,
      component: ExecutionStateConsoleRelic,
      render: (props) => React.createElement(ExecutionStateConsoleRelic, props),
      defaultProps: {},
    },

    // 5. CPF Readiness Dial
    {
      id: 'surface-ui:CpfReadinessDial',
      name: 'CPF Readiness & Guard Dial',
      componentName: 'CpfReadinessDial',
      exportName: 'default',
      subfolder: 'surface-ui',
      sourcePath: 'widgets/surface-ui/src/lib/seed.ts',
      archetype: 'control-surface',
      category: 'Utility',
      description: 'Audit readiness dial evaluating contract enforcement and policy compliance scores.',
      capabilities: ['KeyMetricMatrix' as CapabilityId],
      tags: ['readiness', 'cpf', 'compliance', 'security', 'dial'],
      inputs: [
        { name: 'score', type: 'number', required: false, defaultValue: 94 },
        { name: 'status', type: 'string', required: false, defaultValue: 'ADMITTED' },
        { name: 'violations', type: 'number', required: false, defaultValue: 0 },
      ],
      endpoints: [
        { raw: 'GET /api/cpf/readiness', method: 'GET', signature: '/api/cpf/readiness', description: 'Audit verification score and invariant violations' },
      ],
      projectionConfig: {
        defaultDensity: 'compact',
        defaultLayout: 'header',
        capabilities: ['KeyMetricMatrix' as CapabilityId],
        variants: ['standard', 'badge'],
        events: ['audit', 'click'],
      },
      code: `export default function CpfReadinessDial({ score = 94, status = "ADMITTED" }) { ... }`,
      component: CpfReadinessDialRelic,
      render: (props) => React.createElement(CpfReadinessDialRelic, props),
      defaultProps: {},
    },

    // 6. Entity Counts Matrix
    {
      id: 'surface-ui:EntityCountsMatrix',
      name: '13-Entity Schema Matrix',
      componentName: 'EntityCountsMatrix',
      exportName: 'default',
      subfolder: 'surface-ui',
      sourcePath: 'widgets/surface-ui/src/lib/seed.ts',
      archetype: 'data-vis',
      category: 'Data',
      description: 'Comprehensive grid detailing entity tallies across the 13 canonical ontology schemas.',
      capabilities: ['EntityCollection' as CapabilityId, 'KeyMetricMatrix' as CapabilityId],
      tags: ['ontology', 'matrix', 'entities', 'schema', 'counts'],
      inputs: [
        { name: 'counts', type: 'Record<string, number>', required: false },
        { name: 'onSelectEntity', type: '(entity: string) => void', required: false },
      ],
      endpoints: [
        { raw: 'GET /api/ontology/entity-counts', method: 'GET', signature: '/api/ontology/entity-counts', description: 'Tallies of entities per ontology domain' },
      ],
      projectionConfig: {
        defaultDensity: 'normal',
        defaultLayout: 'main',
        capabilities: ['EntityCollection' as CapabilityId, 'KeyMetricMatrix' as CapabilityId],
        variants: ['grid', 'list'],
        events: ['select_entity', 'filter'],
      },
      code: `export default function EntityCountsMatrix({ counts, onSelectEntity }) { ... }`,
      component: EntityCountsMatrixRelic,
      render: (props) => React.createElement(EntityCountsMatrixRelic, props),
      defaultProps: {},
    },

    // 7. Conduit Plan Kanban
    {
      id: 'surface-ui:ConduitPlanKanban',
      name: 'Conduit Implementation Kanban',
      componentName: 'ConduitPlanKanban',
      exportName: 'default',
      subfolder: 'surface-ui',
      sourcePath: 'widgets/surface-ui/src/lib/seed.ts',
      archetype: 'interactive-tool',
      category: 'UI',
      description: 'Interactive kanban board tracking execution plans across stages.',
      capabilities: ['StatusBoard' as CapabilityId],
      tags: ['kanban', 'plans', 'conduit', 'tasks', 'workflow'],
      inputs: [
        { name: 'plans', type: 'ConduitPlan[]', required: false },
        { name: 'onMovePlan', type: '(planId: string, targetStage: string) => void', required: false },
      ],
      endpoints: [
        { raw: 'GET /api/conduit/plans', method: 'GET', signature: '/api/conduit/plans', description: 'Plans organized by state columns' },
      ],
      projectionConfig: {
        defaultDensity: 'spacious',
        defaultLayout: 'main',
        capabilities: ['StatusBoard' as CapabilityId],
        variants: ['columns', 'cards'],
        events: ['move_plan', 'select_plan', 'drop'],
      },
      code: `export default function ConduitPlanKanban({ plans, onMovePlan }) { ... }`,
      component: ConduitPlanKanbanRelic,
      render: (props) => React.createElement(ConduitPlanKanbanRelic, props),
      defaultProps: {},
    },

    // 8. Agent Record Telemetry
    {
      id: 'surface-ui:AgentRecordTelemetry',
      name: 'Multi-Agent Telemetry Stream',
      componentName: 'AgentRecordTelemetry',
      exportName: 'default',
      subfolder: 'surface-ui',
      sourcePath: 'widgets/surface-ui/src/lib/seed.ts',
      archetype: 'data-vis',
      category: 'Data',
      description: 'Continuous audit log streaming multi-agent records, tool calls, and state transitions.',
      capabilities: ['AuditStream' as CapabilityId],
      tags: ['agents', 'telemetry', 'stream', 'audit', 'logs'],
      inputs: [
        { name: 'records', type: 'AgentRecord[]', required: false },
        { name: 'filterAgent', type: 'string', required: false },
      ],
      endpoints: [
        { raw: 'GET /api/agents/telemetry/stream', method: 'GET', signature: '/api/agents/telemetry/stream', description: 'Streaming agent activity logs' },
      ],
      projectionConfig: {
        defaultDensity: 'compact',
        defaultLayout: 'footer',
        capabilities: ['AuditStream' as CapabilityId],
        variants: ['timeline', 'raw'],
        events: ['filter_agent', 'inspect_record'],
      },
      code: `export default function AgentRecordTelemetry({ records, filterAgent }) { ... }`,
      component: AgentRecordTelemetryRelic,
      render: (props) => React.createElement(AgentRecordTelemetryRelic, props),
      defaultProps: {},
    },

    // 9. Cross-Reference Lattice
    {
      id: 'surface-ui:CrossReferenceLattice',
      name: 'Ontological Dependency Lattice',
      componentName: 'CrossReferenceLattice',
      exportName: 'default',
      subfolder: 'surface-ui',
      sourcePath: 'widgets/surface-ui/src/lib/seed.ts',
      archetype: 'interactive-tool',
      category: 'UI',
      description: 'Node-edge graph visualizer showing relationships between ontology concepts and VFS nodes.',
      capabilities: ['InspectorPanel' as CapabilityId],
      tags: ['graph', 'lattice', 'dependencies', 'ontology', 'inspector'],
      inputs: [
        { name: 'nodes', type: 'LatticeNode[]', required: false },
        { name: 'edges', type: 'LatticeEdge[]', required: false },
        { name: 'onSelectNode', type: '(id: string) => void', required: false },
      ],
      endpoints: [
        { raw: 'GET /api/ontology/lattice', method: 'GET', signature: '/api/ontology/lattice', description: 'Cross-reference lattice graph topology' },
      ],
      projectionConfig: {
        defaultDensity: 'normal',
        defaultLayout: 'sidebar',
        capabilities: ['InspectorPanel' as CapabilityId],
        variants: ['graph', 'list'],
        events: ['select_node', 'expand_cluster'],
      },
      code: `export default function CrossReferenceLattice({ nodes, edges, onSelectNode }) { ... }`,
      component: CrossReferenceLatticeRelic,
      render: (props) => React.createElement(CrossReferenceLatticeRelic, props),
      defaultProps: {},
    },

    // 10. Open Question Deliberation
    {
      id: 'surface-ui:OpenQuestionDeliberation',
      name: 'Deliberation & Consensus Matrix',
      componentName: 'OpenQuestionDeliberation',
      exportName: 'default',
      subfolder: 'surface-ui',
      sourcePath: 'widgets/surface-ui/src/lib/seed.ts',
      archetype: 'interactive-tool',
      category: 'UI',
      description: 'Collaborative consensus tool resolving unresolved questions, proposals, and governance votes.',
      capabilities: ['ConsensusMatrix' as CapabilityId],
      tags: ['deliberation', 'consensus', 'questions', 'governance', 'votes'],
      inputs: [
        { name: 'questions', type: 'OpenQuestion[]', required: false },
        { name: 'onVote', type: '(questionId: string, option: string) => void', required: false },
      ],
      endpoints: [
        { raw: 'GET /api/governance/questions', method: 'GET', signature: '/api/governance/questions', description: 'Pending deliberation and consensus queries' },
      ],
      projectionConfig: {
        defaultDensity: 'normal',
        defaultLayout: 'main',
        capabilities: ['ConsensusMatrix' as CapabilityId],
        variants: ['cards', 'table'],
        events: ['submit_vote', 'resolve_question'],
      },
      code: `export default function OpenQuestionDeliberation({ questions, onVote }) { ... }`,
      component: OpenQuestionDeliberationRelic,
      render: (props) => React.createElement(OpenQuestionDeliberationRelic, props),
      defaultProps: {},
    },

    // 11. Systems Hierarchy Navigator — reachability slice (follow-up #1, record 853550e1).
    // Registered over the platform fixture; no API is named because none is wired.
    {
      id: 'surface-ui:HierarchyNavigator',
      name: 'Systems Hierarchy Navigator',
      componentName: 'HierarchyNavigator',
      exportName: 'HierarchyNavigator',
      subfolder: 'surface-ui',
      sourcePath: 'src/surface/relics/HierarchyNavigator.tsx',
      archetype: 'interactive-tool',
      category: 'UI',
      description:
        'Read-only System → Subsystem navigation over the platform fixture, with status badges, counts and controlled selection.',
      capabilities: ['EntityCollection' as CapabilityId],
      tags: ['hierarchy', 'navigator', 'systems', 'subsystems', 'tree'],
      inputs: [
        { name: 'systems', type: 'HierarchySystem[]', required: false, description: 'Systems tree in caller order' },
        { name: 'expandedIds', type: 'ReadonlySet<string>', required: false, description: 'Controlled expansion set' },
      ],
      endpoints: [],
      projectionConfig: {
        defaultDensity: 'normal',
        defaultLayout: 'sidebar',
        capabilities: ['EntityCollection' as CapabilityId],
        variants: ['collapsed', 'expanded'],
        events: ['select', 'toggle'],
      },
      code: `export default function HierarchyNavigator({ systems, expandedIds }) { /* system → subsystem → feature tree */ }`,
      component: HierarchyNavigator,
      render: (props) =>
        React.createElement(HierarchyNavigator, props as HierarchyNavigatorProps),
      defaultProps: { systems: hierarchy.systems, expandedIds: hierarchy.expandedIds },
    },

    // 12. System Document Inspector — reachability slice (follow-up #1, record 853550e1).
    // Only the Readme tab has a source (labelled mount fixture); disk/API document
    // tabs and harvest context have none, so no endpoint is declared.
    {
      id: 'surface-ui:Scd4DocumentInspector',
      name: 'System Document Inspector',
      componentName: 'Scd4DocumentInspector',
      exportName: 'Scd4DocumentInspector',
      subfolder: 'surface-ui',
      sourcePath: 'src/surface/relics/Scd4DocumentInspector.tsx',
      archetype: 'react-component',
      category: 'UI',
      description:
        'Read-only seven-tab system documentation inspector: artifacts table, deterministic markdown, source badges and uniform read-only markers.',
      capabilities: ['InspectorPanel' as CapabilityId],
      tags: ['documentation', 'inspector', 'tabs', 'markdown', 'read-only'],
      inputs: [
        { name: 'document', type: 'Scd4SystemDocument', required: false, description: 'System summary, tabs and artifacts' },
        { name: 'themeId', type: 'ThemeId', required: false, defaultValue: 'theme-dark' },
      ],
      endpoints: [],
      projectionConfig: {
        defaultDensity: 'normal',
        defaultLayout: 'main',
        capabilities: ['InspectorPanel' as CapabilityId],
        variants: ['full', 'compact'],
        events: ['tab_change'],
      },
      code: `export default function Scd4DocumentInspector({ document }) { /* fixed seven-tab documentation strip */ }`,
      component: Scd4DocumentInspector,
      render: (props) =>
        React.createElement(Scd4DocumentInspector, props as Scd4DocumentInspectorProps),
      defaultProps: { document: surfaceSystemDocumentFixture() },
    },

    // 13. Aggregate Platform Visualizer — hygiene slice (deferral close-out).
    // Registered as a plain relic, never a host: it declares no CompositionSchema
    // and binds no SlotHost slots (see its conformance suite). Data comes from
    // props (sample domains), so no endpoint is declared.
    {
      id: 'surface-ui:AggregatePlatformVisualizer',
      name: 'Aggregate Platform Visualizer',
      componentName: 'AggregatePlatformVisualizer',
      exportName: 'AggregatePlatformVisualizerRelic',
      subfolder: 'surface-ui',
      sourcePath: 'src/surface/relics/AggregatePlatformVisualizer.tsx',
      archetype: 'react-component',
      category: 'Data',
      description:
        'Read-only aggregate over the four platform domains (systems, services, servers, deployments) with cross-filter selection owned locally; complements the runtime catalog host without competing for slots.',
      capabilities: ['EntityCollection' as CapabilityId],
      tags: ['aggregate', 'platform', 'domains', 'tables', 'cross-filter'],
      inputs: [
        { name: 'domains', type: 'PlatformDomains', required: false, description: 'The four platform domains to aggregate' },
        { name: 'selection', type: 'EntitySelection | null', required: false, description: 'Controlled cross-filter selection; omit to let the relic own it' },
        { name: 'onSelectionChange', type: '(selection: EntitySelection | null) => void', required: false },
        { name: 'envelope', type: "'live' | 'degraded' | 'refusal' | 'unknown' | 'demo'", required: false, defaultValue: 'live' },
        { name: 'title', type: 'string', required: false, defaultValue: 'Platform Aggregate' },
      ],
      endpoints: [],
      projectionConfig: {
        defaultDensity: 'normal',
        defaultLayout: 'main',
        capabilities: ['EntityCollection' as CapabilityId],
        variants: ['default', 'compact'],
        events: ['select', 'clear_filter'],
      },
      code: `export default function AggregatePlatformVisualizer({ domains, selection, onSelectionChange }) { /* four domain tables, local cross-filter */ }`,
      component: AggregatePlatformVisualizerRelic,
      render: (props) =>
        React.createElement(
          AggregatePlatformVisualizerRelic,
          props as AggregatePlatformVisualizerRelicProps,
        ),
      defaultProps: { domains: samplePlatformDomains() },
    },
    // 14. WorkRequest Reducer Board — Tier 5 #4 (fixture-first).
    // Registered as a plain relic, never a host: no CompositionSchema, no SlotHost
    // slots (see its conformance suite). Data comes from props (fixture sample),
    // so no endpoint is declared.
    {
      id: 'surface-ui:WorkRequestReducerBoard',
      name: 'WorkRequest Reducer Board',
      componentName: 'WorkRequestReducerBoard',
      exportName: 'WorkRequestReducerBoardRelic',
      subfolder: 'surface-ui',
      sourcePath: 'src/surface/relics/WorkRequestReducerBoard.tsx',
      archetype: 'interactive-tool',
      category: 'Data',
      description:
        'Read-only reducer board grouping work requests by the seven canonical execution states with step progress; fixture-first, no live DCO fetch.',
      capabilities: ['StatusBoard' as CapabilityId],
      tags: ['work-request', 'reducer', 'board', 'status', 'dco'],
      inputs: [
        { name: 'requests', type: 'WorkRequestSummary[]', required: false, description: 'The work requests to reduce' },
        { name: 'selection', type: 'string | null', required: false, description: 'Controlled selection; omit for no selection' },
        { name: 'envelope', type: "'live' | 'degraded' | 'refusal' | 'unknown' | 'demo'", required: false, defaultValue: 'demo' },
        { name: 'title', type: 'string', required: false, defaultValue: 'WorkRequest Reducer Board' },
      ],
      endpoints: [],
      projectionConfig: {
        defaultDensity: 'normal',
        defaultLayout: 'main',
        capabilities: ['StatusBoard' as CapabilityId],
        variants: ['default', 'compact'],
        events: ['select', 'clear_filter'],
      },
      code: `export default function WorkRequestReducerBoard({ requests, selection }) { /* seven canonical status columns */ }`,
      component: WorkRequestReducerBoardRelic,
      render: (props) =>
        React.createElement(
          WorkRequestReducerBoardRelic,
          props as WorkRequestReducerBoardRelicProps,
        ),
      defaultProps: { requests: sampleWorkRequests() },
    },
    // 15. Gestalt Pressure Tables — Tier 5 #2 (confirmed subset, read-only port).
    // Registered as a plain relic, never a host: no CompositionSchema, no SlotHost
    // slots. Data comes from props (fixture), so no endpoint is declared.
    {
      id: 'surface-ui:GestaltPressureTables',
      name: 'Gestalt Pressure Tables',
      componentName: 'GestaltPressureTables',
      exportName: 'GestaltPressureTablesRelic',
      subfolder: 'surface-ui',
      sourcePath: 'src/surface/relics/GestaltPressureTables.tsx',
      archetype: 'react-component',
      category: 'Data',
      description:
        'Read-only port of the three operational-pressure tables (Ballerina packages/services, Jenkins jobs, SonarQube gates) with a shared cross-source selection; fixture-first, no live feed.',
      capabilities: ['EntityCollection' as CapabilityId],
      tags: ['pressure', 'ballerina', 'jenkins', 'sonarqube', 'tables', 'read-only'],
      inputs: [
        { name: 'pressure', type: 'GestaltPressure', required: false, description: 'The pressure data; omit for the fixture' },
        { name: 'selection', type: 'PressureSelection | null', required: false, description: 'Controlled selection shared across all three tables' },
        { name: 'expandedId', type: 'string | null', required: false, description: 'Controlled expansion (one row, any table)' },
        { name: 'envelope', type: "'live' | 'degraded' | 'refusal' | 'unknown' | 'demo'", required: false, defaultValue: 'demo' },
        { name: 'title', type: 'string', required: false, defaultValue: 'Gestalt Pressure' },
      ],
      endpoints: [],
      projectionConfig: {
        defaultDensity: 'normal',
        defaultLayout: 'main',
        capabilities: ['EntityCollection' as CapabilityId],
        variants: ['default', 'compact'],
        events: ['select', 'toggle_expanded'],
      },
      code: `export default function GestaltPressureTables({ pressure, selection, expandedId }) { /* ballerina / jenkins / sonarqube pressure */ }`,
      component: GestaltPressureTablesRelic,
      render: (props) =>
        React.createElement(
          GestaltPressureTablesRelic,
          props as GestaltPressureTablesRelicProps,
        ),
      defaultProps: { pressure: sampleGestaltPressure() },
    },
  ];

  return widgets;
}

/**
 * Auxiliary components from widgets/surface-ui/src/components/ studio and runtime
 */
function scanSurfaceUiAuxiliaryComponents(): WidgetManifestEntry[] {
  return [
    {
      id: 'surface-ui:WorkbenchSidebar',
      name: 'Workbench Navigation Sidebar',
      componentName: 'WorkbenchSidebar',
      exportName: 'WorkbenchSidebar',
      subfolder: 'surface-ui',
      sourcePath: 'widgets/surface-ui/src/components/WorkbenchSidebar.tsx',
      archetype: 'control-surface',
      category: 'UI',
      description: 'Collapsible navigation sidebar indexing surface areas, tabs, and ontological roots.',
      capabilities: ['InspectorPanel' as CapabilityId],
      tags: ['navigation', 'sidebar', 'ui', 'shell'],
      inputs: [
        { name: 'activeTab', type: 'string', required: false, defaultValue: 'widgets' },
        { name: 'onTabSelect', type: '(tab: string) => void', required: false },
      ],
      endpoints: [],
      projectionConfig: {
        defaultDensity: 'normal',
        defaultLayout: 'sidebar',
        capabilities: ['InspectorPanel' as CapabilityId],
        variants: ['collapsed', 'expanded'],
        events: ['tab_change'],
      },
      defaultProps: {},
    },
    {
      id: 'surface-ui:GovernanceWorkbench',
      name: 'Aegis Governance Director Console',
      componentName: 'GovernanceWorkbench',
      exportName: 'GovernanceWorkbench',
      subfolder: 'surface-ui',
      sourcePath: 'widgets/surface-ui/src/components/runtime/GovernanceWorkbench.tsx',
      archetype: 'interactive-tool',
      category: 'Utility',
      description: 'Authority inspection console verifying AST integrity, SolScript policies, and receipt chains.',
      capabilities: ['AuditStream' as CapabilityId, 'InspectorPanel' as CapabilityId],
      tags: ['governance', 'aegis', 'ast', 'solscript', 'security'],
      inputs: [
        { name: 'mode', type: 'string', required: false, defaultValue: 'LIVE GOVERNED' },
        { name: 'onEvaluate', type: '() => void', required: false },
      ],
      endpoints: [
        { raw: 'POST /api/governance/evaluate', method: 'POST', signature: '/api/governance/evaluate' },
      ],
      projectionConfig: {
        defaultDensity: 'normal',
        defaultLayout: 'main',
        capabilities: ['AuditStream' as CapabilityId, 'InspectorPanel' as CapabilityId],
        variants: ['full', 'compact'],
        events: ['audit_executed'],
      },
      defaultProps: {},
    },
    {
      id: 'surface-ui:OperatorPanel',
      name: 'Co-Pilot Operator Persona Panel',
      componentName: 'OperatorPanel',
      exportName: 'OperatorPanel',
      subfolder: 'surface-ui',
      sourcePath: 'widgets/surface-ui/src/components/runtime/OperatorPanel.tsx',
      archetype: 'interactive-tool',
      category: 'Utility',
      description: 'Contextual AI operator persona observing current surface viewport and executing actions.',
      capabilities: ['InspectorPanel' as CapabilityId],
      tags: ['operator', 'copilot', 'assistant', 'ai'],
      inputs: [
        { name: 'context', type: 'Record<string, unknown>', required: false },
      ],
      endpoints: [],
      projectionConfig: {
        defaultDensity: 'compact',
        defaultLayout: 'sidebar',
        capabilities: ['InspectorPanel' as CapabilityId],
        variants: ['flyout', 'docked'],
        events: ['operator_prompt'],
      },
      defaultProps: {},
    },
  ];
}

/**
 * Scan a specific subfolder under widgets/ and produce a SubfolderCatalogManifest.
 */
export function scanSubfolder(
  subfolderName: string,
  options: ScannerOptions = {}
): SubfolderCatalogManifest {
  const config = REGISTERED_WIDGET_SUBFOLDERS.get(subfolderName) || {
    subfolder: subfolderName,
    path: `widgets/${subfolderName}`,
    displayName: `${subfolderName.toUpperCase()} Component Suite`,
    description: `Discovered widgets and components in widgets/${subfolderName}`,
    version: '1.0.0',
  };

  let widgets: WidgetManifestEntry[] = [];
  const sourceFilesScanned: string[] = [];

  if (subfolderName === 'surface-ui') {
    widgets = scanSurfaceUiWidgets();
    sourceFilesScanned.push('widgets/surface-ui/src/lib/seed.ts');
    sourceFilesScanned.push('widgets/surface-ui/src/lib/widget-types.ts');
    sourceFilesScanned.push('widgets/surface-ui/src/lib/capabilities-registry.ts');

    if (options.includeAuxiliaryComponents) {
      widgets.push(...scanSurfaceUiAuxiliaryComponents());
      sourceFilesScanned.push('widgets/surface-ui/src/components/WorkbenchSidebar.tsx');
      sourceFilesScanned.push('widgets/surface-ui/src/components/runtime/GovernanceWorkbench.tsx');
      sourceFilesScanned.push('widgets/surface-ui/src/components/runtime/OperatorPanel.tsx');
    }
  } else {
    // For newly added subfolders (e.g. analytics-ui, operator-ui)
    // Synthesize scanned entry placeholders based on name
    const genericWidget = parseComponentMetadataFromSource(
      `export default function ${subfolderName.replace(/[^a-zA-Z0-9]/g, '')}Widget() { return <div>${subfolderName}</div>; }`,
      `${config.path}/src/components/Widget.tsx`,
      subfolderName
    );
    widgets.push(genericWidget as WidgetManifestEntry);
    sourceFilesScanned.push(`${config.path}/src/components/Widget.tsx`);
  }

  // Compile capabilities and archetypes present
  const capabilitiesSet = new Set<CapabilityId>();
  const archetypesSet = new Set<RelicArchetype>();

  widgets.forEach((w) => {
    if (!w.version) {
      w.version = config.version || '1.0.0';
    }
    if (!w.category) {
      w.category = inferFunctionalCategory(w);
    }
    w.capabilities.forEach((c) => capabilitiesSet.add(c));
    archetypesSet.add(w.archetype);
  });

  return {
    subfolder: config.subfolder,
    displayName: config.displayName,
    description: config.description,
    version: config.version,
    path: config.path,
    scannedAt: new Date().toISOString(),
    widgetCount: widgets.length,
    widgets,
    capabilitiesSupported: Array.from(capabilitiesSet),
    archetypesPresent: Array.from(archetypesSet),
    sourceFilesScanned,
  };
}

/**
 * Scan all available widgets/ subfolders and compile a unified MasterWidgetManifest.
 */
export function scanWidgetSubfolders(options: ScannerOptions = {}): MasterWidgetManifest {
  // Register any caller-provided additional subfolders
  if (options.additionalSubfolders) {
    options.additionalSubfolders.forEach((sub) => {
      registerWidgetSubfolder({
        subfolder: sub.subfolder,
        path: sub.path,
        displayName: sub.displayName || sub.subfolder,
        description: `Dynamically declared subfolder ${sub.subfolder}`,
        version: '1.0.0',
      });
    });
  }

  const allSubfolderConfigs = discoverWidgetSubfolders();
  const subfoldersToScan = options.targetSubfolders
    ? allSubfolderConfigs.filter((c) => options.targetSubfolders?.includes(c.subfolder))
    : allSubfolderConfigs;

  const subfoldersRecord: Record<string, SubfolderCatalogManifest> = {};
  const allWidgets: WidgetManifestEntry[] = [];
  const byId: Record<string, WidgetManifestEntry> = {};
  const byCapability: Record<string, WidgetManifestEntry[]> = {};
  const byArchetype: Record<string, WidgetManifestEntry[]> = {};
  const bySubfolder: Record<string, WidgetManifestEntry[]> = {};
  const byCategory: Record<WidgetFunctionalCategory, WidgetManifestEntry[]> = {
    UI: [],
    Data: [],
    Utility: [],
  };

  subfoldersToScan.forEach((conf) => {
    const manifest = scanSubfolder(conf.subfolder, options);
    subfoldersRecord[conf.subfolder] = manifest;
    bySubfolder[conf.subfolder] = manifest.widgets;

    manifest.widgets.forEach((widget) => {
      // Ensure category is assigned
      const category = widget.category || inferFunctionalCategory(widget);
      widget.category = category;

      allWidgets.push(widget);
      byId[widget.id] = widget;

      // Index by category
      if (!byCategory[category]) {
        byCategory[category] = [];
      }
      byCategory[category].push(widget);

      // Index by archetype
      if (!byArchetype[widget.archetype]) {
        byArchetype[widget.archetype] = [];
      }
      byArchetype[widget.archetype].push(widget);

      // Index by capability
      widget.capabilities.forEach((cap) => {
        if (!byCapability[cap]) {
          byCapability[cap] = [];
        }
        byCapability[cap].push(widget);
      });
    });
  });

  const uniqueCapabilities = Object.keys(byCapability);
  const uniqueArchetypes = Object.keys(byArchetype);

  return {
    schemaVersion: '1.0.0',
    generatedAt: new Date().toISOString(),
    subfolders: subfoldersRecord,
    allWidgets,
    byId,
    byCapability,
    byArchetype,
    bySubfolder,
    byCategory,
    stats: {
      totalSubfolders: Object.keys(subfoldersRecord).length,
      totalWidgets: allWidgets.length,
      totalCapabilities: uniqueCapabilities.length,
      totalArchetypes: uniqueArchetypes.length,
      totalCategories: Object.keys(byCategory).filter((k) => byCategory[k as WidgetFunctionalCategory].length > 0).length,
    },
  };
}

/** Convenient alias */
export const scanWidgets = scanWidgetSubfolders;

/** Backward compatibility alias */
export const scanAngularWidgets = scanWidgetSubfolders;
