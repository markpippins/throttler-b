import { FleetReleaseProvider } from './core/fleetReleaseContext';
import { FleetReleaseContextMount } from './components/FleetReleaseContextMount';
import React, { useEffect, useState, useMemo, useRef } from 'react';
import {
  Boxes,
  Layout,
  ShieldCheck,
  HardDrive,
  ArrowLeft,
  Search,
  Filter,
  Bot,
  Sparkles,
  Layers,
  Terminal,
  Cpu,
  Workflow,
  X,
} from 'lucide-react';
import type { AbsorbedWidget, RelicArchetype, SurfaceRecomposedTab } from './types';
import { widgetAbsorptionService } from './widgetAbsorption';
import {
  isSurfaceFeedKind,
  type SurfaceFeedKind,
  type SurfaceFeedProvenance,
} from './core/surfaceFeed';
import {
  SurfaceFeedBinding,
  surfaceFeedBadge,
  surfaceFeedEnvelope,
  type SurfaceFeedMountOptions,
  type SurfaceFeedMountState,
} from './components/RelicFeedMount';
import { RelicArchetypesGrid } from './components/RelicArchetypesGrid';
import { RelicCard } from './components/RelicCard';
import { GovernanceWorkbenchView } from './components/GovernanceWorkbenchView';
import { OperatorPersonaPanel } from './components/OperatorPersonaPanel';
const SurfaceBuilder = React.lazy(() =>
  import('./components/SurfaceBuilder').then((mod) => ({ default: mod.SurfaceBuilder })),
);
import { previewLibrarySurface } from './core/surfaceLibrary';
import { WidgetRegistryView } from './WidgetRegistryView';
import type { GovernedDirector } from '../governance/director';
import { UniversalNavigator, NavigationItem } from '../components/navigation/UniversalNavigator';
import { UniversalContextInspector, UniversalInspectorEntity } from '../components/inspector/UniversalContextInspector';
import { DiagramSurface, DiagramNode, DiagramEdge } from '../components/canvas/DiagramSurface';
import { AegisStateMachineRelic } from './relics/AegisStateMachineRelic';
import { nextScd4TabId, type Scd4TabId } from './relics/Scd4DocumentInspector';
import { DockableTelemetryDrawer } from '../components/bottom-pane/DockableTelemetryDrawer';
import { UnifiedContainerScope } from './core/containerScope';
import { GenerativeResponseViewer } from './components/GenerativeResponseViewer';
import { Canvas2dGuardSurface } from './components/Canvas2dGuardSurface';
import { globalThemeRegistry } from './core/themeRegistry';
import { Palette } from 'lucide-react';

interface SurfaceRecomposedViewProps {
  activeTab?: SurfaceRecomposedTab;
  onTabChange?: (tab: SurfaceRecomposedTab) => void;
  onClose?: () => void;
  activePath?: string[];
  onNavigate?: (path: string[]) => void;
  governanceDirector?: GovernedDirector | null;
  vfsNodeCount?: number;
  /** Controlled selected relic id (Relic Inventory detail). Omit to let the view own it. */
  selectedRelicId?: string | null;
  onSelectRelic?: (id: string | null) => void;
  /** Test seam for the five live feed mounts; production omits it. */
  feedOptions?: SurfaceFeedMountOptions;
}

/**
 * Canonical shared spatial region envelope for the Throttler surface family (B-5 / L-3).
 * Ensures switching across surface tabs preserves a uniform region frame (`max-w-7xl mx-auto w-full`)
 * while allowing internal content density to vary per widget role.
 */
export const SURFACE_FAMILY_REGION_ENVELOPE =
  'max-w-7xl mx-auto w-full space-y-5 animate-in fade-in-50 duration-150';

/**
 * Roving tab stop over the relic inventory entries. The seven-tab inspector
 * strip already owns these semantics (wrap at the ends, Home/End), so the
 * inventory reuses that helper rather than growing a second set of rules.
 */
export function nextRelicEntryId(
  ids: readonly string[],
  current: string | null,
  key: string,
): string {
  const anchor = current && ids.includes(current) ? current : ids[0] ?? '';
  const next = nextScd4TabId(
    ids as unknown as Scd4TabId[],
    anchor as unknown as Scd4TabId,
    key,
  );
  return next as unknown as string;
}

/**
 * Builds the inspector entity for a selection made from the Generative Response
 * Viewer. Only this selection source can carry live feed provenance
 * (follow-up 0684ec47, architect ruling 95283cbc): the entity becomes live
 * only while a live feed is active and at least one real provenance field is
 * present. Partial provenance carries only the fields present; everything else
 * stays a provenance-free demo entity.
 */
function buildGenerativeInspectorEntity(
  id: string,
  name: string,
  provenance: SurfaceFeedProvenance | null,
): UniversalInspectorEntity {
  const present: SurfaceFeedProvenance = {};
  if (provenance) {
    if (typeof provenance.sourceServerId === 'string' && provenance.sourceServerId.trim() !== '') {
      present.sourceServerId = provenance.sourceServerId;
    }
    if (typeof provenance.runId === 'string' && provenance.runId.trim() !== '') {
      present.runId = provenance.runId;
    }
    if (typeof provenance.digest === 'string' && provenance.digest.trim() !== '') {
      present.digest = provenance.digest;
    }
  }
  const baseProperties: Record<string, unknown> = {
    GeneratedFrom: 'Natural Language Query Prompt',
    SelectionSource: 'Generative ViewSpec AST Instance',
    InteractiveMode: 'Bidirectional Inspector Bound',
  };
  if (Object.keys(present).length === 0) {
    return {
      id,
      name,
      type: 'aegis-state',
      envelope: 'demo',
      properties: baseProperties,
    };
  }
  const properties: Record<string, unknown> = { ...baseProperties };
  if (present.sourceServerId !== undefined) properties.sourceServerId = present.sourceServerId;
  if (present.runId !== undefined) properties.runId = present.runId;
  if (present.digest !== undefined) properties.digest = present.digest;
  return {
    id,
    name,
    type: 'aegis-state',
    envelope: 'live',
    ...(present.sourceServerId !== undefined
      ? { sourceServerId: present.sourceServerId }
      : {}),
    ...(present.runId !== undefined ? { runId: present.runId } : {}),
    ...(present.digest !== undefined ? { digest: present.digest } : {}),
    properties,
  };
}

interface RelicDetailFrameProps {
  widget: AbsorbedWidget;
  onClose: () => void;
  binding: 'fixture' | 'loading' | 'live' | 'refusal';
  badge: string;
  badgeTitle: string;
  feedEnvelope?: string;
  feedError?: string;
  children: React.ReactNode;
}

/** Shared selected-relic frame; only the provenance badge and body vary. */
const RelicDetailFrame: React.FC<RelicDetailFrameProps> = ({
  widget,
  onClose,
  binding,
  badge,
  badgeTitle,
  feedEnvelope,
  feedError,
  children,
}) => (
  <section
    data-selected-relic={widget.id}
    data-relic-binding={binding}
    data-feed-envelope={feedEnvelope}
    data-feed-error={feedError}
    aria-label={`${widget.name} detail`}
    className="rounded-xl border border-primary/40 bg-surface/90 overflow-hidden"
  >
    <header className="flex items-center justify-between gap-2 border-b border-border/60 bg-surface/60 px-4 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[10px] uppercase tracking-wide text-primary">
          Selected relic
        </span>
        <h2 className="text-sm font-semibold text-foreground">{widget.name}</h2>
        <span className="font-mono text-[10px] text-muted-foreground">
          {widget.componentName}
        </span>
        <span
          title={badgeTitle}
          className="rounded border border-border/60 px-1.5 py-0.2 font-mono text-[10px] text-muted-foreground"
        >
          {badge}
        </span>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="Close relic detail"
        className="rounded p-1 text-muted-foreground hover:text-foreground hover:bg-muted/60 transition-colors"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </header>
    <div data-selected-relic-body="true" className="p-4 bg-background/40">
      {children}
    </div>
  </section>
);

const FixtureRelicDetail: React.FC<{ widget: AbsorbedWidget; onClose: () => void }> = ({
  widget,
  onClose,
}) => (
  <RelicDetailFrame
    widget={widget}
    onClose={onClose}
    binding="fixture"
    badge="fixture inputs"
    badgeTitle="Rendered from a deterministic mount fixture; no live feed is wired"
  >
    {widget.render(widget.defaultProps ?? {})}
  </RelicDetailFrame>
);

const LiveRelicDetailBody: React.FC<{
  widget: AbsorbedWidget;
  state: SurfaceFeedMountState<SurfaceFeedKind>;
}> = ({ widget, state }) => {
  if (state.status === 'loading') {
    return (
      <p data-caption="feed-loading" className="text-xs text-muted-foreground">
        Loading {widget.name} feed…
      </p>
    );
  }
  if (state.status === 'refusal') {
    return (
      <div
        data-caption="feed-refusal"
        data-feed-error={state.error.code}
        role="alert"
        className="rounded border border-amber-500/60 bg-amber-500/10 px-3 py-2"
      >
        <p className="font-mono text-xs font-semibold text-amber-600 dark:text-amber-300">
          {state.error.code}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">{state.error.message}</p>
      </div>
    );
  }
  return <>{widget.render(state.props as unknown as Record<string, unknown>)}</>;
};

const FeedProvenanceForwarder: React.FC<{
  state: SurfaceFeedMountState<SurfaceFeedKind>;
  onProvenance?: (provenance: SurfaceFeedProvenance | null) => void;
}> = ({ state, onProvenance }) => {
  const status = state.status;
  const sourceServerId = state.status === 'live' ? state.sourceServerId : undefined;
  const runId = state.status === 'live' ? state.runId : undefined;
  const digest = state.status === 'live' ? state.digest : undefined;
  const callbackRef = useRef(onProvenance);

  useEffect(() => {
    callbackRef.current = onProvenance;
  }, [onProvenance]);

  useEffect(() => {
    const callback = callbackRef.current;
    if (!callback) return;
    if (status !== 'live') {
      callback(null);
      return;
    }
    const provenance: SurfaceFeedProvenance = {};
    if (sourceServerId !== undefined) provenance.sourceServerId = sourceServerId;
    if (runId !== undefined) provenance.runId = runId;
    if (digest !== undefined) provenance.digest = digest;
    callback(provenance);
  }, [status, sourceServerId, runId, digest]);

  return null;
};

const LiveRelicDetail: React.FC<{
  widget: AbsorbedWidget;
  kind: SurfaceFeedKind;
  onClose: () => void;
  options?: SurfaceFeedMountOptions;
  onProvenance?: (provenance: SurfaceFeedProvenance | null) => void;
}> = ({ widget, kind, onClose, options, onProvenance }) => (
  <SurfaceFeedBinding kind={kind} options={options}>
    {(state) => {
      const envelope = surfaceFeedEnvelope(state);
      return (
        <>
          <FeedProvenanceForwarder state={state} onProvenance={onProvenance} />
          <RelicDetailFrame
            widget={widget}
            onClose={onClose}
            binding={state.status}
            badge={surfaceFeedBadge(state)}
            badgeTitle={
              state.status === 'live'
                ? envelope === 'demo'
                  ? `Demo feed response${state.fetchedAt ? ` fetched ${state.fetchedAt}` : ''}`
                  : envelope === null
                    ? 'Unknown feed response'
                    : `Props from the live feed response${state.fetchedAt ? ` fetched ${state.fetchedAt}` : ''}`
                : state.status === 'refusal'
                  ? `Feed refused: ${state.error.code}`
                  : 'Waiting for the live feed response'
            }
            feedEnvelope={state.status === 'live' ? envelope ?? 'none' : undefined}
            feedError={state.status === 'refusal' ? state.error.code : undefined}
          >
            <LiveRelicDetailBody widget={widget} state={state} />
          </RelicDetailFrame>
        </>
      );
    }}
  </SurfaceFeedBinding>
);

export const SurfaceRecomposedView: React.FC<SurfaceRecomposedViewProps> = ({
  activeTab: controlledTab,
  onTabChange,
  onClose,
  activePath = ['ontology', 'surface-ui'],
  onNavigate,
  governanceDirector,
  vfsNodeCount,
  selectedRelicId: controlledRelicId,
  onSelectRelic,
  feedOptions,
}) => {
  const [internalTab, setInternalTab] = useState<SurfaceRecomposedTab>('unified-toolspace');
  const activeTab = controlledTab || internalTab;

  const handleTabSelect = (tab: SurfaceRecomposedTab) => {
    if (onTabChange) onTabChange(tab);
    setInternalTab(tab);
    if (onNavigate) {
      onNavigate(['ontology', 'surface-ui', tab]);
    }
  };

  const [canvasViewMode, setCanvasViewMode] = useState<
    'diagram' | 'aegis' | 'uml' | 'generative' | 'canvas2d-guards'
  >('diagram');
  const [inspectedEntity, setInspectedEntity] = useState<UniversalInspectorEntity | null>({
    id: 'node-gov-1',
    name: 'GovernedDirector',
    type: 'sol-concept',
    envelope: 'demo',
    properties: {
      Authority: 'PEB Governance Director',
      AegisRegistry: 'AEGIS_FILE_MUTATION_REGISTRY',
      StoragePort: 'ThrottlerVfsStorageAdapter',
    },
  });

  const [selectedArchetype, setSelectedArchetype] = useState<RelicArchetype | 'all'>('all');
  const [feedProvenance, setFeedProvenance] = useState<SurfaceFeedProvenance | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [showOperator, setShowOperator] = useState(false);
  const [internalRelicId, setInternalRelicId] = useState<string | null>(null);
  const [rovingRelicId, setRovingRelicId] = useState<string | null>(null);
  const relicEntryRefs = useRef(new Map<string, HTMLButtonElement>());
  const lastFocusedEntryRef = useRef<HTMLButtonElement | null>(null);
  const [activeThemeId, setActiveThemeId] = useState<string>(() => globalThemeRegistry.getActiveThemeId());

  // Selected relic: controlled when the caller supplies an id, otherwise local.
  // The inventory is the absorption service, the same catalog the cards render from.
  const selectedRelicId = controlledRelicId !== undefined ? controlledRelicId : internalRelicId;
  const selectedWidget = selectedRelicId
    ? widgetAbsorptionService.getWidgetById(selectedRelicId) ?? null
    : null;
  const selectedFeedKind: SurfaceFeedKind | null =
    selectedWidget && isSurfaceFeedKind(selectedWidget.id) ? selectedWidget.id : null;

  const selectRelic = (id: string | null) => {
    if (id !== selectedRelicId) setFeedProvenance(null);
    setInternalRelicId(id);
    onSelectRelic?.(id);
  };

  useEffect(() => {
    setFeedProvenance(null);
  }, [selectedFeedKind]);

  /** Selection from a card entry (pointer or keyboard) parks the roving stop there. */
  const activateRelic = (id: string) => {
    setRovingRelicId(id);
    selectRelic(id);
  };

  // All harvested widgets from absorption service
  const allWidgets = useMemo(() => widgetAbsorptionService.getHarvestedWidgets(), []);

  // Filtered widgets
  const filteredWidgets = useMemo(() => {
    return allWidgets.filter((w) => {
      const matchArchetype =
        selectedArchetype === 'all' || w.archetype === selectedArchetype;
      const matchSearch =
        !searchQuery.trim() ||
        w.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        w.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
        w.tags.some((t) => t.toLowerCase().includes(searchQuery.toLowerCase())) ||
        w.endpoints.some((e) => e.signature.toLowerCase().includes(searchQuery.toLowerCase()));
      return matchArchetype && matchSearch;
    });
  }, [allWidgets, selectedArchetype, searchQuery]);

  // Roving tab stop follows the visible (filtered) entries; the first entry is
  // the stop when the caller has not interacted yet, so SSR stays deterministic.
  const visibleRelicIds = useMemo(() => filteredWidgets.map((widget) => widget.id), [filteredWidgets]);
  const rovingId =
    rovingRelicId && visibleRelicIds.includes(rovingRelicId)
      ? rovingRelicId
      : visibleRelicIds[0] ?? null;

  // Filtering can remove the entry that held focus; the browser then drops focus
  // to <body> and orphans the keyboard user. Restore it on the recalculated
  // roving entry, but only when focus was actually lost to <body> — never steal
  // it from a filter/search/tab control the user moved to.
  useEffect(() => {
    const last = lastFocusedEntryRef.current;
    if (!last || last.isConnected) return;
    const active = typeof document === 'undefined' ? null : document.activeElement;
    // Restore only when focus is gone: dropped to body, or left on the detached node.
    if (active && active !== document.body && active.isConnected) return;
    if (!rovingId) return;
    relicEntryRefs.current.get(rovingId)?.focus();
  }, [visibleRelicIds, rovingId]);

  const handleRelicEntryKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    id: string,
  ) => {
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'Spacebar') {
      event.preventDefault();
      activateRelic(id);
      return;
    }
    const rovingKey =
      event.key === 'ArrowDown'
        ? 'ArrowRight'
        : event.key === 'ArrowUp'
          ? 'ArrowLeft'
          : event.key;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(rovingKey)) return;
    event.preventDefault();
    const next = nextRelicEntryId(visibleRelicIds, id, rovingKey);
    setRovingRelicId(next);
    relicEntryRefs.current.get(next)?.focus();
  };

  return (
    <FleetReleaseProvider enabled={activeTab === 'relics' && selectedRelicId === 'relic-fleet-release-board'}>
    <div className="flex-1 flex flex-col h-full overflow-hidden bg-background text-foreground font-sans">
      {/* Top Ontological Recomposed Bar */}
      <header className="flex flex-col gap-2 px-4 py-2.5 border-b border-border bg-surface/95 backdrop-blur-md z-20">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 basis-[260px] flex-wrap items-center gap-x-3 gap-y-1.5">
            {onClose && (
              <button
                onClick={onClose}
                className="flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 py-1.5 rounded-lg bg-muted/60 hover:bg-muted text-xs font-medium text-muted-foreground hover:text-foreground border border-border/50 transition-colors"
                title="Return to standard Throttler Dual-Pane View"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>Standard Explorer</span>
              </button>
            )}

            <div className="h-4 w-px shrink-0 bg-border/80" />

            {/* Ontological Breadcrumb */}
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs font-mono">
              <span className="text-muted-foreground">onto://</span>
              <span className="font-semibold text-primary">surface-ui</span>
              <span className="text-muted-foreground">/</span>
              <span className="text-foreground font-medium uppercase tracking-wider text-[11px]">
                {activeTab}
              </span>
            </div>

          </div>

          {/* Right side utility */}
          <div className="flex shrink-0 items-center gap-2">
            <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-muted/40 border border-border/50 text-xs">
              <Palette className="w-3.5 h-3.5 text-primary" />
              <select
                aria-label="Active Theme Palette"
                value={activeThemeId}
                onChange={(e) => {
                  const next = e.target.value;
                  setActiveThemeId(next);
                  globalThemeRegistry.setTheme(next, true);
                }}
                className="bg-transparent text-xs font-mono text-foreground focus:outline-none cursor-pointer"
              >
                {globalThemeRegistry.getAllThemes().map((t) => (
                  <option key={t.id} value={t.id} className="bg-slate-900 text-slate-100">
                    {t.name}
                  </option>
                ))}
              </select>
            </div>

            <button
              onClick={() => setShowOperator(!showOperator)}
              className={`p-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors ${
                showOperator
                  ? 'bg-primary/15 border-primary/40 text-primary'
                  : 'bg-muted/40 border-border/50 text-muted-foreground hover:text-foreground'
              }`}
              title="Toggle Operator Persona Co-Pilot"
            >
              <Bot className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Operator</span>
            </button>
          </div>
        </div>

        {/* View Mode Switcher Pills */}
        <div className="flex flex-wrap items-center gap-1 bg-muted/40 p-1 rounded-xl border border-border/50">
          <button
            id="tab-unified-toolspace"
            onClick={() => handleTabSelect('unified-toolspace')}
            className={`flex shrink-0 items-center gap-1 whitespace-nowrap px-2 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'unified-toolspace'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Workflow className="w-3.5 h-3.5" />
            <span>Unified Canvas & Aegis State Machine</span>
          </button>

          <button
            onClick={() => handleTabSelect('relics')}
            className={`flex shrink-0 items-center gap-1 whitespace-nowrap px-2 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'relics'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Boxes className="w-3.5 h-3.5" />
            <span>Relic Inventory</span>
            <span className="px-1 py-0.2 rounded bg-black/20 text-[10px] font-mono">
              {allWidgets.length}
            </span>
          </button>

          <button
            onClick={() => handleTabSelect('surface-builder')}
            className={`flex shrink-0 items-center gap-1 whitespace-nowrap px-2 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'surface-builder'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Layout className="w-3.5 h-3.5" />
            <span>Surface Builder</span>
          </button>

          <button
            onClick={() => handleTabSelect('governance')}
            className={`flex shrink-0 items-center gap-1 whitespace-nowrap px-2 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'governance'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Governance & SolScript</span>
          </button>

          <button
            id="tab-vfs-projection"
            onClick={() => handleTabSelect('vfs-projection')}
            className={`flex shrink-0 items-center gap-1 whitespace-nowrap px-2 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'vfs-projection'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <HardDrive className="w-3.5 h-3.5" />
            <span>VFS Projection</span>
          </button>

          <button
            id="tab-widget-registry"
            onClick={() => handleTabSelect('registry')}
            className={`flex shrink-0 items-center gap-1 whitespace-nowrap px-2 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'registry'
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Cpu className="w-3.5 h-3.5" />
            <span>Subfolder Registry</span>
          </button>
        </div>
      </header>

      {/* Main Workspace Area (split with optional Operator Co-Pilot) */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* TAB 0: UNIFIED TOOLSPACE & CANVAS ENGINE (Phase 2 Master Shell) */}
        {activeTab === 'unified-toolspace' && (
          <div className="flex-1 flex flex-col min-h-0 overflow-y-auto xl:overflow-hidden">
            {/* Toolspace Sub-Header Controls */}
            <div className="px-4 py-2 bg-slate-950/80 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <div className="flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-mono text-slate-300">
                  <Workflow className="w-4 h-4 text-emerald-400" />
                  <span className="font-bold text-slate-100">Unified Canvas Engine</span>
                </div>
                <div className="hidden h-4 w-px shrink-0 bg-slate-800 xl:block" />
                <div className="flex max-w-full flex-wrap items-center gap-1 bg-slate-900 p-0.5 rounded-lg border border-slate-800">
                  <button
                    onClick={() => setCanvasViewMode('diagram')}
                    className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                      canvasViewMode === 'diagram'
                        ? 'bg-emerald-600 text-white font-semibold shadow'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Diagram Surface & Containers
                  </button>
                  <button
                    onClick={() => setCanvasViewMode('aegis')}
                    className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                      canvasViewMode === 'aegis' || canvasViewMode === 'uml'
                        ? 'bg-emerald-600 text-white font-semibold shadow'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Aegis State Machine (TLA+/TLC)
                  </button>
                  <button
                    id="tab-canvas2d-guards"
                    onClick={() => setCanvasViewMode('canvas2d-guards')}
                    className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                      canvasViewMode === 'canvas2d-guards'
                        ? 'bg-emerald-600 text-white font-semibold shadow'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Layout className="mr-1 inline h-3.5 w-3.5" />
                    Canvas2d + Slot Guards
                  </button>
                  <button
                    onClick={() => setCanvasViewMode('generative')}
                    className={`px-2.5 py-1 rounded text-xs font-medium whitespace-nowrap transition-colors ${
                      canvasViewMode === 'generative'
                        ? 'bg-emerald-600 text-white font-semibold shadow'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    AI Vocabulary Studio
                  </button>
                </div>
              </div>

              <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs font-mono">
                <span className="min-w-0 break-words text-slate-500">
                  Perceptual Channels: Double = Governance · Dashed = Sandbox · Single = Layout
                </span>
              </div>
            </div>

            {/* Tripartite Master Workspace */}
            <div className="flex flex-col xl:flex-1 xl:min-h-0 xl:flex-row xl:overflow-hidden">
              {/* Left: Universal Multimodal Navigator */}
              <div className="flex w-full min-w-0 shrink-0 flex-col border-b border-slate-800 bg-slate-950/40 p-2 xl:w-72 xl:min-w-0 xl:shrink xl:border-b-0 xl:border-r xl:overflow-y-auto">
                <UniversalNavigator
                  selectedId={inspectedEntity?.id}
                  onSelect={(item) => {
                    setInspectedEntity({
                      id: item.id,
                      name: item.name,
                      type: item.lens === 'vfs' ? 'vfs-file' : item.lens === 'sol' ? 'sol-concept' : item.lens === 'aegis' ? 'aegis-state' : item.lens === 'uml' ? 'aegis-state' : 'shrapnel-entity',
                      envelope: 'demo',
                      properties: {
                        Lens: item.lens.toUpperCase(),
                        Subsystem: item.lens === 'aegis' ? 'Aegis Formal Verification IDE & TLA+ Protocol' : item.lens === 'sol' ? 'SOL Ontology Subsystem' : 'Unified Toolspace',
                        ItemType: item.type,
                        Badge: item.badge || 'Standard',
                        Path: `/system/${item.lens}/${item.id}`,
                      },
                    });
                  }}
                  className="h-full border-0"
                />
              </div>

              {/* Center: High-Performance Canvas Surface */}
              <div className="flex w-full min-w-0 flex-none flex-col overflow-hidden bg-slate-950/20 p-3 min-h-[420px] xl:min-h-0 xl:min-w-[300px] xl:flex-1">
                {canvasViewMode === 'diagram' ? (
                  <DiagramSurface
                    height="100%"
                    selectedId={inspectedEntity?.id}
                    onSelect={(id, type) => {
                      setInspectedEntity({
                        id,
                        name: id.replace('node-', '').replace('cnt-', ''),
                        type: type === 'container' ? 'generic' : 'sol-concept',
                        envelope: 'demo',
                        properties: {
                          SurfaceType: type,
                          GraphCluster: 'MainWorkspace',
                        },
                      });
                    }}
                    containers={[
                      {
                        id: 'cnt-gov',
                        name: 'PEB Governed Director Boundary',
                        containerType: 'governance-boundary',
                        bounds: { x: 30, y: 30, width: 620, height: 260 },
                        elementIds: ['node-gov-1', 'node-gov-2'],
                        stateEnvelope: 'demo',
                      },
                      {
                        id: 'cnt-sand',
                        name: 'SolScript Sandbox & Speculative Space',
                        containerType: 'execution-sandbox',
                        bounds: { x: 30, y: 310, width: 620, height: 260 },
                        elementIds: ['node-sand-1', 'node-sand-2'],
                        stateEnvelope: 'demo',
                      },
                      {
                        id: 'cnt-grp',
                        name: 'Ephemeral Spatial Cluster',
                        containerType: 'spatial-group',
                        bounds: { x: 680, y: 30, width: 340, height: 540 },
                        elementIds: ['node-grp-1', 'node-grp-2'],
                        stateEnvelope: 'demo',
                      },
                    ]}
                    nodes={[
                      {
                        id: 'node-gov-1',
                        label: 'GovernedDirector',
                        type: 'service',
                        x: 60,
                        y: 90,
                      },
                      {
                        id: 'node-gov-2',
                        label: 'KeychainsRegistry',
                        type: 'state',
                        x: 360,
                        y: 90,
                      },
                      {
                        id: 'node-sand-1',
                        label: 'SolScriptEvaluator',
                        type: 'concept',
                        x: 60,
                        y: 370,
                      },
                      {
                        id: 'node-sand-2',
                        label: 'SpeculativeRename',
                        type: 'entity',
                        x: 360,
                        y: 370,
                        isHollow: true,
                      },
                      {
                        id: 'node-grp-1',
                        label: 'VfsProjection',
                        type: 'entity',
                        x: 720,
                        y: 90,
                      },
                      {
                        id: 'node-grp-2',
                        label: 'AegisTlaBridge',
                        type: 'relic',
                        x: 720,
                        y: 370,
                      },
                    ]}
                    edges={[
                      { id: 'edge-1', source: 'node-gov-1', target: 'node-gov-2', label: 'commits checkpoint' },
                      { id: 'edge-2', source: 'node-sand-1', target: 'node-sand-2', label: 'evaluates guard' },
                      { id: 'edge-3', source: 'node-sand-2', target: 'node-gov-1', isLineageGap: true, gapName: 'PEB_ADMISSION_RECEIPT_PENDING' },
                      { id: 'edge-4', source: 'node-grp-1', target: 'node-gov-1', label: 'feeds read-set' },
                    ]}
                  />
                ) : canvasViewMode === 'canvas2d-guards' ? (
                  <Canvas2dGuardSurface governanceDirector={governanceDirector} />
                ) : canvasViewMode === 'aegis' || canvasViewMode === 'uml' ? (
                  <AegisStateMachineRelic
                    selectedId={inspectedEntity?.id}
                    onSelectNode={(id, name, meta) => {
                      setInspectedEntity({
                        id,
                        name,
                        type: 'aegis-state',
                        envelope: 'demo',
                        properties: {
                          Subsystem: 'Aegis Formal Verification IDE',
                          State_Action: name,
                          TLA_Predicate: (meta?.tlaPredicate as string) || (meta?.guard as string) || 'state \\in ValidStates',
                          Fairness: meta?.weakFairness ? 'WF_vars' : 'Standard',
                          SelectionMode: 'Bidirectional Universal Inspector Sync',
                        },
                      });
                    }}
                    height={580}
                  />
                ) : (
                  <GenerativeResponseViewer
                    sourceServerId={feedProvenance?.sourceServerId}
                    runId={feedProvenance?.runId}
                    digest={feedProvenance?.digest}
                    onSelectEntity={(id, name) => {
                      setInspectedEntity(buildGenerativeInspectorEntity(id, name, feedProvenance));
                    }}
                    className="h-full"
                  />
                )}
              </div>

              {/* Right: Universal Context Inspector */}
              <div className="w-full min-w-0 shrink-0 border-t border-slate-800 bg-slate-950/40 p-2 xl:w-80 xl:min-w-0 xl:shrink xl:border-t-0 xl:border-l xl:overflow-y-auto">
                <UniversalContextInspector
                  entity={inspectedEntity}
                  feedKind={selectedFeedKind}
                  onMutationCommitted={(id, newName) => {
                    if (inspectedEntity) {
                      setInspectedEntity({
                        ...inspectedEntity,
                        name: newName,
                        properties: {
                          ...inspectedEntity.properties,
                          LastRenamed: new Date().toLocaleTimeString(),
                        },
                      });
                    }
                  }}
                  className="h-full border-0"
                />
              </div>
            </div>

            {/* Bottom: Dockable Telemetry Drawer */}
            <DockableTelemetryDrawer />
          </div>
        )}

        <main className={`flex-1 overflow-y-auto p-5 ${activeTab === 'unified-toolspace' ? 'hidden' : ''}`}>
          {/* Shared Surface-Family Region Envelope (B-5 / L-3) */}
          <div data-testid="surface-family-region-envelope" className={SURFACE_FAMILY_REGION_ENVELOPE}>
            {/* TAB 1: RELIC INVENTORY */}
            {activeTab === 'relics' && (
              <div className="space-y-5">
                {/* Header banner */}
                <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-xl border border-border/70 bg-surface/80">
                  <div className="min-w-0 flex-1 basis-[260px]">
                    <h1 className="text-base font-bold text-foreground">
                      Harvested Surface Relics Catalog
                    </h1>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {allWidgets.length} interactive UI relics absorbed from <code className="text-primary font-mono font-semibold">widgets/surface-ui</code>. Relic Inventory cards are fixture previews from defaultProps, not live telemetry. Selecting a ruled relic opens the live feed in its detail; when the feed is unavailable, the detail shows a coded refusal. The Fleet Release Board reads Nebula status when selected. Other relics keep fixture inputs.
                    </p>
                  </div>

                  {/* Search box */}
                  <div className="relative w-full max-w-full sm:w-80 min-w-0">
                    <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search relics, tags..."
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-background border border-border text-xs focus:outline-hidden focus:border-primary font-mono"
                    />
                  </div>
                </div>

                {/* Archetype Filter Grid */}
                <RelicArchetypesGrid
                  widgets={allWidgets}
                  selectedType={selectedArchetype}
                  onSelectType={setSelectedArchetype}
                />

                {/* Selected relic detail — fleet context, ruled feed, or fixture */}
                {selectedWidget?.id === 'relic-fleet-release-board' ? (
                  <FleetReleaseContextMount onClose={() => selectRelic(null)} />
                ) : selectedWidget && selectedFeedKind ? (
                  <LiveRelicDetail
                    key={selectedWidget.id}
                    widget={selectedWidget}
                    kind={selectedFeedKind}
                    onClose={() => selectRelic(null)}
                    {...(feedOptions !== undefined ? { options: feedOptions } : {})}
                    onProvenance={setFeedProvenance}
                  />
                ) : selectedWidget ? (
                  <FixtureRelicDetail
                    widget={selectedWidget}
                    onClose={() => selectRelic(null)}
                  />
                ) : null}

                {/* Relic Cards Grid */}
                <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
                  {filteredWidgets.map((widget) => (
                    <RelicCard
                      key={widget.id}
                      widget={widget}
                      selected={selectedWidget?.id === widget.id}
                      tabIndex={widget.id === rovingId ? 0 : -1}
                      buttonRef={(element) => {
                        if (element) relicEntryRefs.current.set(widget.id, element);
                        else relicEntryRefs.current.delete(widget.id);
                      }}
                      onEntryKeyDown={handleRelicEntryKeyDown}
                      onEntryFocus={(element) => {
                        lastFocusedEntryRef.current = element;
                      }}
                      onSelect={(w) => activateRelic(w.id)}
                    />
                  ))}
                </div>

                {filteredWidgets.length === 0 && (
                  <div className="text-center py-12 text-muted-foreground font-mono text-xs">
                    No relics matching filter criteria. Try clearing your search query.
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: SURFACE BUILDER (supported authored-surface surface) */}
            {activeTab === 'surface-builder' && (
              <React.Suspense
                fallback={
                  <div
                    data-surface-builder-loading
                    role="status"
                    className="mt-5 rounded-xl border border-border/70 bg-surface/80 p-4 text-xs font-mono text-muted-foreground"
                  >
                    Loading Surface Builder…
                  </div>
                }
              >
                <SurfaceBuilder
                  /* P5-P: preview reads the stored bundle; it never opens or writes. */
                  previewSurface={(id) => previewLibrarySurface(window.localStorage, id)}
                />
              </React.Suspense>
            )}

            {/* TAB 3: GOVERNANCE & SOLSCRIPT */}
            {activeTab === 'governance' && (
              <GovernanceWorkbenchView
                governanceDirector={governanceDirector}
                activePath={activePath}
              />
            )}

            {/* TAB 4: VFS ONTOLOGICAL PROJECTION */}
            {activeTab === 'vfs-projection' && (
              <div className="space-y-5">
                <div className="p-4 rounded-xl border border-border/70 bg-surface/80 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h1 className="text-base font-bold text-foreground">
                      Virtual Filesystem Ontological Projection
                    </h1>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      VFS ontological projection. The entry count reflects direct children of the mounted root; no live telemetry is wired.
                    </p>
                  </div>
                  <span
                    data-testid="vfs-root-entry-count"
                    className="px-2 py-1 rounded-md bg-primary/10 border border-primary/20 text-primary font-mono text-xs font-bold"
                  >
                    {vfsNodeCount === undefined
                      ? 'Root entry count unavailable'
                      : `${vfsNodeCount} root entries (direct children)`}
                  </span>
                </div>
              </div>
            )}

            {/* TAB 5: WIDGET SUBFOLDER REGISTRY */}
            {activeTab === 'registry' && (
              <div className="rounded-xl border border-border/70 bg-surface/80 overflow-hidden">
                <WidgetRegistryView />
              </div>
            )}
          </div>
        </main>

        {/* Optional Collapsible Operator Persona Co-Pilot */}
        {showOperator && (
          <aside className="w-80 border-l border-border bg-surface/50 p-4 overflow-y-auto hidden lg:block animate-in slide-in-from-right-4 duration-150">
            <OperatorPersonaPanel
              activeSurfaceId={`onto://surface-ui/${activeTab}`}
              activeWidgetName={selectedWidget?.name}
              selectedEntityId={selectedWidget?.id}
            />
          </aside>
        )}
      </div>
    </div>
    </FleetReleaseProvider>
  );
};
