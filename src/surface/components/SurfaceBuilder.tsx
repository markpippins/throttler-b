import React, { useEffect, useMemo, useRef, useState } from 'react';
import { widgetAbsorptionService } from '../widgetAbsorption';
import {
  applyDesignIREdit,
  buildBuilderPalette,
  builderToDesignIR,
  compileBuilderSurface,
  createFixtureVfs,
  loadBuilderViewSpec,
  restoreBuilderViewSpec,
  saveBuilderViewSpec,
  seedBuilderSurface,
  SurfaceBuilderError,
  SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY,
  type BuilderViewSpecStorage,
  type FixtureVfs,
} from '../core/surfaceBuilderModel';
import {
  mountBuilderSurfaceView,
  type MountedBuilderSurface,
} from '../core/surfaceMountHost';
import {
  activeLibrarySurface,
  duplicateLibrarySurface,
  edgeSetsEqual,
  exportLibrarySurface,
  importLibrarySurface,
  listLibrarySurfaces,
  reidentifyDuplicateLibrarySurfaces,
  saveSurfaceToLibrary,
  switchLibrarySurface,
  type SurfaceLibraryEntry,
  type SurfaceLibraryPreview,
} from '../core/surfaceLibrary';
import type { SurfaceLayoutModel } from '../core/surfaceLayoutModel';
import {
  draftSurfaceTarget,
  librarySurfaceTarget,
  placeRelicAtTarget,
  resolveSurfaceTarget,
} from '../core/surfaceTarget';
import {
  createDraftSessionEntry,
  createLibrarySessionEntry,
  duplicateSessionEntry,
  librarySessionKey,
  removeSurfaceSessionEntry,
  sessionEntryByKey,
  sessionEntryByLibraryId,
  upsertSurfaceSessionEntry,
  type SurfaceSessionEntry,
} from '../core/surfaceSession';
import {
  createFetchTransport,
  resolveSurfaceServiceConfig,
  saveSurfaceAtTarget,
  type SurfacePublishTransport,
  type SurfaceServiceConfig,
} from '../core/surfaceSave';
import {
  moveSurfaceAtTarget,
  removeSurfaceAtTarget,
  renameSurfaceAtTarget,
} from '../core/surfaceOrganize';
import {
  createEventWiring,
  hydrateEventWiring,
  inputPortsForRole,
  outputPortsForRole,
  wireEdgeId,
  SurfaceEventWiringError,
  type EventWiring,
} from '../core/surfaceEventWiring';

export interface SurfaceBuilderProps {
  /** Override the fixture VFS (tests). Defaults to a fresh in-memory store. */
  vfs?: FixtureVfs;
  /** Called with the emitted DesignIR whenever a placement succeeds. */
  onEmitDesignIR?: (designIR: unknown) => void;
  /**
   * Opt-in preview of a stored surface. When supplied, each library entry gets
   * a Preview control; when absent, the panel adds no DOM at all. The host
   * passes `previewLibrarySurface(storage, id)`, which reads without writing.
   */
  previewSurface?: (id: string) => SurfaceLibraryPreview;
  /**
   * Optional test seam for Save changes publish. When omitted, the service is
   * read from VITE_SURFACE_SRV_URL as before.
   */
  publishService?: SurfaceServiceConfig | null;
  /** Optional test seam for Save changes publish; defaults to fetch. */
  publishTransport?: SurfacePublishTransport;
}

/**
 * Phase 5 slices P5-B + P5-C + P5-D — palette + placement + event wiring +
 * live AST sync (decision record 56d52847, Q1–Q5 approval).
 * P5-J adds the named surface library (create/switch/rename/delete) on top of
 * the unchanged P5-E single-slot bundle.
 *
 * The palette is fed from `widgetAbsorption` and curated to the five ruled
 * read-only relics (D4). Placement has two paths:
 * - keyboard (required, #21): click a region to select it as the drop
 *   target, then click (or Tab-focus + Enter) a palette entry — the
 *   insert-via-menu path, no drag dependency;
 * - drag: palette entries are draggable, regions are drop targets.
 *
 * P5-C: connect placed roles with validated output→input edges (ports
 * declared per capability); a valid edge publishes on the canonical
 * `SimpleEventBus` and every delivery is attributable.
 *
 * P5-D: the emitted DesignIR is editable as JSON; applying a valid edit
 * re-derives the model (roles → regions, or an edited `layoutTree`), the
 * preview re-emits, and the model recompiles through `compileDesignIR`
 * with its provenance caption. Roles removed by an edit prune their edges.
 *
 * P5-E pins every authored role to a registered widget type, verifies the
 * compiled mount for completeness, and persists the compiled ViewSpec JSON
 * in browser-local storage. P5-F mounts that verified spec full-view via
 * the public `ViewSpecRuntime` (generic runtime widgets under option C).
 * No hosts are introduced (D3); real relic rendering is a separate core
 * seam decision (option A).
 */
export const SurfaceBuilder: React.FC<SurfaceBuilderProps> = ({
  vfs,
  onEmitDesignIR,
  previewSurface,
  publishService,
  publishTransport,
}) => {
  const palette = useMemo(
    () => buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets()),
    [],
  );
  const store = useMemo(() => vfs ?? createFixtureVfs(), [vfs]);
  const [model, setModel] = useState<SurfaceLayoutModel>(() => {
    const seed = seedBuilderSurface();
    store.save(seed);
    return store.load(seed.surfaceId);
  });
  // ── Session editing (ranked follow-up item 5) ────────────────────────────
  // Several opened/copied surfaces stay editable in memory in one session;
  // switching changes the session pointer while each surface keeps its own
  // model and dirty flag. Only explicit save actions write browser storage.
  const [surfaceEntries, setSurfaceEntries] = useState<SurfaceSessionEntry[]>([]);
  const [activeSurfaceKey, setActiveSurfaceKey] = useState<string | null>(null);
  const [surfaceDirty, setSurfaceDirty] = useState(false);
  const activeSurfaceKeyRef = useRef<string | null>(activeSurfaceKey);
  activeSurfaceKeyRef.current = activeSurfaceKey;
  const surfaceEntriesRef = useRef<SurfaceSessionEntry[]>(surfaceEntries);
  surfaceEntriesRef.current = surfaceEntries;
  const saveSequenceRef = useRef(0);
  const saveTokensRef = useRef<Map<string, number>>(new Map());
  const wiringByKeyRef = useRef<Map<string | null, EventWiring>>(new Map());
  const setActiveKey = (key: string | null): void => {
    activeSurfaceKeyRef.current = key;
    setActiveSurfaceKey(key);
  };
  const getOrCreateWiring = (key: string | null): EventWiring => {
    const existing = wiringByKeyRef.current.get(key);
    if (existing) return existing;
    const created = createEventWiring();
    wiringByKeyRef.current.set(key, created);
    return created;
  };
  const activeWiring = (): EventWiring => getOrCreateWiring(activeSurfaceKeyRef.current);
  const disposeWiring = (key: string | null, lastModel?: SurfaceLayoutModel): string[] => {
    const instance = wiringByKeyRef.current.get(key);
    if (!instance) return [];
    const dropped = lastModel ? instance.prune(lastModel) : [];
    wiringByKeyRef.current.delete(key);
    return dropped;
  };
  const commitActiveModel = (next: SurfaceLayoutModel, dirty = true): void => {
    setModel(next);
    store.save(next);
    setSurfaceDirty(dirty);
    const key = activeSurfaceKeyRef.current;
    if (key !== null) {
      setSurfaceEntries((entries) =>
        entries.map((entry) =>
          entry.key === key ? { ...entry, model: next, dirty } : entry,
        ),
      );
    }
  };
  /**
   * Wiring edits change the persisted edge set without changing the model.
   * Mark the active surface dirty in both the local flag and its session entry
   * so an unsaved edge change survives a switch and is never reported saved.
   */
  const markActiveWiringDirty = (): void => {
    setSurfaceDirty(true);
    const key = activeSurfaceKeyRef.current;
    if (key !== null) {
      setSurfaceEntries((entries) =>
        entries.map((entry) =>
          entry.key === key ? { ...entry, dirty: true } : entry,
        ),
      );
    }
  };
  const [targetRegionId, setTargetRegionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const designIR = useMemo(() => builderToDesignIR(model), [model]);
  const canonicalJSON = useMemo(() => JSON.stringify(designIR, null, 2), [designIR]);

  // ── P5-D: live AST sync ──────────────────────────────────────────────────
  // The textarea holds a draft (edits) over the canonical emitted JSON.
  // Any model change (placement or applied edit) resets the draft, so the
  // editor always shows the re-emitted document after a change lands.
  const [draft, setDraft] = useState<string | null>(null);
  const [astStatus, setAstStatus] = useState<string | null>(null);
  useEffect(() => {
    setDraft(null);
  }, [model]);

  const compiled = useMemo(() => {
    try {
      return { surface: compileBuilderSurface(model), error: null as string | null };
    } catch (caught) {
      return { surface: null, error: String(caught) };
    }
  }, [model]);
  const provenance = compiled.surface
    ? compiled.surface.provenance.caption
    : `Provenance: compile failed — ${compiled.error}`;

  // ── P5-E: browser-local ViewSpec save/load ───────────────────────────────
  const [persistenceStatus, setPersistenceStatus] = useState<string | null>(null);
  const browserStorage = (): BuilderViewSpecStorage | null =>
    typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;

  const saveViewSpec = () => {
    const storage = browserStorage();
    if (!storage) {
      setPersistenceStatus('Save refused: browser-local storage is unavailable.');
      return;
    }
    try {
      const bundle = saveBuilderViewSpec(model, storage, undefined, activeWiring().edges());
      setPersistenceStatus(
        `Saved ${bundle.viewSpec.widgets.length} widget(s) and ${bundle.viewSpec.layout.nodes.length} node(s) to browser-local storage at ${bundle.savedAt}.`,
      );
    } catch (caught) {
      setPersistenceStatus(
        caught instanceof SurfaceBuilderError
          ? `Save refused: ${caught.message}`
          : `Save failed: ${String(caught)}`,
      );
    }
  };

  const loadViewSpec = () => {
    const storage = browserStorage();
    if (!storage) {
      setPersistenceStatus('Load refused: browser-local storage is unavailable.');
      return;
    }
    try {
      const loaded = loadBuilderViewSpec(storage, model);
      commitActiveModel(loaded.model, true);
      wiringByKeyRef.current.set(activeSurfaceKeyRef.current, loaded.wiring);
      onEmitDesignIR?.(builderToDesignIR(loaded.model));
      setWiringTick((tick) => tick + 1);
      setPersistenceStatus(
        `Loaded saved ViewSpec (${loaded.bundle.viewSpec.widgets.length} widget(s), ${loaded.bundle.viewSpec.layout.nodes.length} node(s)) from ${loaded.bundle.savedAt}.` +
          (loaded.hydration.droppedEdges > 0
            ? ` ${loaded.hydration.droppedEdges} edge(s) dropped during hydration.`
            : ''),
      );
    } catch (caught) {
      setPersistenceStatus(
        caught instanceof SurfaceBuilderError
          ? `Load refused: ${caught.message}`
          : `Load failed: ${String(caught)}`,
      );
    }
  };

  // ── P5-F: full-view mount through the public ViewSpecRuntime ──────────────
  const [mountOpen, setMountOpen] = useState(false);
  const [mountStatus, setMountStatus] = useState<string | null>(null);
  const mountContainerRef = useRef<HTMLDivElement | null>(null);
  const mountedWiringEdges = activeWiring().edges();
  const mountedWiringEdgeKey = mountedWiringEdges.map(wireEdgeId).join('|');

  useEffect(() => {
    if (!mountOpen) return;
    const spec = compiled.surface?.viewSpec;
    const container = mountContainerRef.current;
    if (!spec || !container) {
      setMountStatus(
        spec
          ? 'Mount refused: the full-view container is unavailable.'
          : 'Mount refused: the current model does not compile to a mountable ViewSpec.',
      );
      return;
    }
    let mounted: MountedBuilderSurface | null = null;
    try {
      mounted = mountBuilderSurfaceView(spec, container, { edges: mountedWiringEdges });
      setMountStatus(
        `Mounted ${mounted.widgetCount}/${spec.widgets.length} widget(s) across ${mounted.nodeCount} layout node(s). Wiring: ${mounted.wiring.edges().length} edge(s) active.`,
      );
    } catch (caught) {
      setMountStatus(
        caught instanceof SurfaceBuilderError
          ? `Mount refused: ${caught.message}`
          : `Mount failed: ${String(caught)}`,
      );
    }
    return () => {
      mounted?.destroy();
    };
  }, [mountOpen, compiled.surface, mountedWiringEdgeKey]);

  useEffect(() => {
    if (!mountOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMountOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mountOpen]);

  const applyEdit = () => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(draft ?? canonicalJSON);
    } catch {
      setAstStatus('Edit refused: the DesignIR JSON does not parse; the model is unchanged.');
      return;
    }
    try {
      const next = applyDesignIREdit(parsed, model);
      commitActiveModel(next, true);
      const dropped = activeWiring().prune(next);
      setAstStatus(
        dropped.length > 0
          ? `Applied. ${dropped.length} edge(s) pruned with removed roles: ${dropped.join(', ')}`
          : 'Applied. The model now matches the edited DesignIR.',
      );
      onEmitDesignIR?.(builderToDesignIR(next));
      setWiringTick((tick) => tick + 1);
    } catch (caught) {
      setAstStatus(
        caught instanceof SurfaceBuilderError
          ? `Edit refused: ${caught.message}`
          : `Edit refused: ${String(caught)}`,
      );
    }
  };

  // ── P5-C: event wiring (one isolated instance per session surface) ────────
  const [wiringTick, setWiringTick] = useState(0);
  void wiringTick;
  const [fromRole, setFromRole] = useState('');
  const [toRole, setToRole] = useState('');
  const [fromPort, setFromPort] = useState('');
  const [toPort, setToPort] = useState('');
  const [wireError, setWireError] = useState<string | null>(null);

  // ── P5-J: named surface library (host-side, on the P5-E bundle) ───────────
  // Several authored surfaces live in browser storage under one document; each
  // entry keeps the exact P5-E bundle, so switching re-runs the same verified
  // restore (complete-mount gate, DesignIR validation, host pin, drift check).
  // No library ⇒ the builder behaves exactly as it did before this slice.
  const readLibraryEntries = (): SurfaceLibraryEntry[] => {
    const storage = browserStorage();
    if (!storage) return [];
    try {
      return listLibrarySurfaces(storage);
    } catch {
      return [];
    }
  };
  const [libraryEntries, setLibraryEntries] = useState<SurfaceLibraryEntry[]>(readLibraryEntries);
  const [libraryName, setLibraryName] = useState('');
  const [libraryStatus, setLibraryStatus] = useState<string | null>(null);
  const [activeLibraryId, setActiveLibraryId] = useState<string | null>(() => {
    const storage = browserStorage();
    if (!storage) return null;
    try {
      return activeLibrarySurface(storage)?.id ?? null;
    } catch {
      return null;
    }
  });

  const describeLibraryError = (verb: string, caught: unknown): string =>
    caught instanceof SurfaceBuilderError
      ? `${verb} refused: ${caught.message}`
      : `${verb} failed: ${String(caught)}`;

  const refreshLibrary = (
    storage: BuilderViewSpecStorage,
    nextActiveLibraryId: string | null = activeLibraryId,
  ): void => {
    setLibraryEntries(listLibrarySurfaces(storage));
    setActiveLibraryId(nextActiveLibraryId);
  };

  /**
   * Keep the surface being left in the session before navigation. A dirty
   * seeded canvas becomes a draft entry; its active wiring carries with it so
   * switching to a library surface never silently drops the seeded edges.
   */
  const snapshotActiveForLeave = (
    entries: SurfaceSessionEntry[],
  ): SurfaceSessionEntry[] => {
    if (activeSurfaceKey === null) {
      if (!surfaceDirty) return entries;
      const draft = createDraftSessionEntry(model, 'Canvas draft', true);
      const carried = hydrateEventWiring(draft.model, activeWiring().edges());
      wiringByKeyRef.current.set(draft.key, carried.wiring);
      wiringByKeyRef.current.delete(null);
      return upsertSurfaceSessionEntry(entries, draft);
    }
    return entries.map((entry) =>
      entry.key === activeSurfaceKey
        ? { ...entry, model, dirty: surfaceDirty }
        : entry,
    );
  };

  /** Empty/session-deleted surface falls back to the seeded canvas. */
  const resetToSeededCanvas = (storage: BuilderViewSpecStorage): void => {
    const seed = seedBuilderSurface();
    const leavingKey = activeSurfaceKeyRef.current;
    if (leavingKey !== null) {
      const leaving = sessionEntryByKey(surfaceEntriesRef.current, leavingKey);
      disposeWiring(leavingKey, leaving?.model ?? model);
    }
    store.save(seed);
    setModel(seed);
    setSurfaceDirty(false);
    setActiveKey(null);
    setActiveLibraryId(null);
    getOrCreateWiring(null).prune(seed);
    onEmitDesignIR?.(builderToDesignIR(seed));
    setWiringTick((tick) => tick + 1);
    setLibraryEntries(listLibrarySurfaces(storage));
  };

  /**
   * Save-as-new carries the active surface's wiring policy: like library
   * Duplicate and session duplicate, the new bundle keeps the active edges.
   * Deliveries are transient runtime history and are never persisted.
   */
  const saveLibrarySurface = () => {
    const storage = browserStorage();
    if (!storage) {
      setLibraryStatus('Library save refused: browser-local storage is unavailable.');
      return;
    }
    try {
      const edgesAtStart = activeWiring().edges();
      const saved = saveSurfaceToLibrary(storage, libraryName, model, undefined, edgesAtStart);
      // Adopt the saved bundle back into the canvas, so model.surfaceId matches
      // the new entry and the next "Save changes" resolves to it.
      const restored = restoreBuilderViewSpec(saved.entry.bundle, model);
      let nextEntries = surfaceEntries;
      const previousActiveKey = activeSurfaceKeyRef.current;
      if (previousActiveKey !== null) {
        const activeEntry = sessionEntryByKey(surfaceEntries, previousActiveKey);
        if (activeEntry?.kind === 'draft') {
          // The saved canvas becomes a library surface; drop the draft copy and
          // its wiring so the same canvas is not listed twice in the session.
          disposeWiring(previousActiveKey, activeEntry.model);
          nextEntries = removeSurfaceSessionEntry(nextEntries, activeEntry.key);
        } else {
          nextEntries = nextEntries.map((entry) =>
            entry.key === previousActiveKey
              ? { ...entry, model, dirty: surfaceDirty }
              : entry,
          );
        }
      } else {
        // The seeded canvas has no session key; once its edges are copied into
        // the new library entry, its old null-key wiring is no longer needed.
        disposeWiring(null, model);
      }
      nextEntries = upsertSurfaceSessionEntry(
        nextEntries,
        createLibrarySessionEntry(saved.entry, restored.model, false),
      );
      setSurfaceEntries(nextEntries);
      const newKey = librarySessionKey(saved.entry.id);
      wiringByKeyRef.current.set(newKey, restored.wiring);
      setActiveKey(newKey);
      setSurfaceDirty(false);
      setModel(restored.model);
      store.save(restored.model);
      setWiringTick((tick) => tick + 1);
      refreshLibrary(storage, saved.entry.id);
      setLibraryStatus(
        `Saved "${saved.entry.name}" (${saved.entry.bundle.viewSpec.widgets.length} widget(s), id ${saved.entry.id}).`,
      );
    } catch (caught) {
      setLibraryStatus(describeLibraryError('Library save', caught));
    }
  };

  /**
   * Saves the edited model back to the active library surface. The target is
   * resolved once, from `activeLibraryId`; the save reuses that resolution and
   * refuses a target that disappeared. Publishing is best-effort and reported
   * separately, so a missing service never loses the local save. Completion is
   * race-safe: switching surfaces or editing during the publish await must not
   * move the active pointer or discard newer session edits.
   */
  const saveActiveLibraryEdits = () => {
    const storage = browserStorage();
    if (!storage) {
      setLibraryStatus('Save changes refused: browser-local storage is unavailable.');
      return;
    }
    if (activeLibraryId === null) {
      setLibraryStatus('Save changes refused: no surface is active.');
      return;
    }
    const entryId = activeLibraryId;
    const entryKey = librarySessionKey(entryId);
    const modelAtStart = model;
    const edgesAtStart = getOrCreateWiring(entryKey).edges();
    const token = ++saveSequenceRef.current;
    saveTokensRef.current.set(entryKey, token);
    const service = publishService !== undefined ? publishService : resolveSurfaceServiceConfig();
    const transport = publishTransport ?? createFetchTransport();
    void (async () => {
      try {
        const resolved = resolveSurfaceTarget(storage, modelAtStart, librarySurfaceTarget(entryId), null);
        const saved = await saveSurfaceAtTarget(storage, resolved, modelAtStart, {
          service,
          transport,
          edges: edgesAtStart,
        });
        if (saveTokensRef.current.get(entryKey) !== token) return;
        const currentEntry = sessionEntryByKey(surfaceEntriesRef.current, entryKey);
        const modelChanged =
          currentEntry !== null &&
          JSON.stringify(currentEntry.model) !== JSON.stringify(modelAtStart);
        const edgesChanged =
          currentEntry !== null &&
          !edgeSetsEqual(getOrCreateWiring(entryKey).edges(), edgesAtStart);
        const dirty = modelChanged || edgesChanged;
        if (currentEntry !== null) {
          setSurfaceEntries((entries) =>
            entries.map((entry) =>
              entry.key === entryKey
                ? {
                    ...entry,
                    model: modelChanged ? entry.model : modelAtStart,
                    dirty,
                    name: saved.entry.name,
                    savedAt: saved.entry.savedAt,
                  }
                : entry,
            ),
          );
          if (activeSurfaceKeyRef.current === entryKey) {
            setSurfaceDirty(dirty);
          }
        }
        // Refresh the library list without moving the active pointer: the user
        // may have switched to another surface or draft while publish was in flight.
        setLibraryEntries(listLibrarySurfaces(storage));
        const publish =
          saved.publish.status === 'sent'
            ? 'published'
            : `publish ${saved.publish.status}${saved.publish.code ? ` (${saved.publish.code})` : ''}`;
        setLibraryStatus(
          edgesChanged
            ? `Saved snapshot of "${saved.entry.name}" (${saved.entry.bundle.viewSpec.widgets.length} widget(s)); newer wiring changes remain unsaved.`
            : `Saved changes to "${saved.entry.name}" (${saved.entry.bundle.viewSpec.widgets.length} widget(s)); ${publish}.`,
        );
      } catch (caught) {
        if (saveTokensRef.current.get(entryKey) !== token) return;
        if (caught instanceof SurfaceBuilderError && caught.code === 'LIBRARY_NOT_FOUND') {
          setSurfaceEntries((entries) => removeSurfaceSessionEntry(entries, entryKey));
          disposeWiring(entryKey, modelAtStart);
          if (activeSurfaceKeyRef.current === entryKey) {
            resetToSeededCanvas(storage);
            setLibraryStatus('The active surface has been deleted from the library.');
          } else {
            setWiringTick((tick) => tick + 1);
            setLibraryStatus(describeLibraryError('Save changes', caught));
          }
          return;
        }
        setLibraryStatus(describeLibraryError('Save changes', caught));
      }
    })();
  };

  const openLibrarySurface = (id: string) => {
    const storage = browserStorage();
    if (!storage) {
      setLibraryStatus('Library load refused: browser-local storage is unavailable.');
      return;
    }
    try {
      const loaded = switchLibrarySurface(storage, id, model);
      const targetKey = librarySessionKey(id);
      const snapshot = snapshotActiveForLeave(surfaceEntries);
      const existing =
        sessionEntryByKey(snapshot, targetKey) ?? sessionEntryByLibraryId(surfaceEntries, id);
      const entryModel = existing ? existing.model : loaded.model;
      const entry: SurfaceSessionEntry = existing
        ? {
            ...existing,
            key: targetKey,
            kind: 'library',
            surfaceId: id,
            name: loaded.entry.name,
            savedAt: loaded.entry.savedAt,
          }
        : createLibrarySessionEntry(loaded.entry, loaded.model, false);
      const nextEntries = upsertSurfaceSessionEntry(snapshot, entry);
      const nextDirty = existing ? existing.dirty : false;
      setSurfaceEntries(nextEntries);
      setActiveKey(targetKey);
      setActiveLibraryId(loaded.entry.id);
      setSurfaceDirty(nextDirty);
      setModel(entryModel);
      store.save(entryModel);
      let dropped: string[];
      let hydrationDropped = 0;
      if (existing && wiringByKeyRef.current.has(targetKey)) {
        dropped = getOrCreateWiring(targetKey).prune(entryModel);
      } else {
        wiringByKeyRef.current.set(targetKey, loaded.wiring);
        hydrationDropped = loaded.hydration.droppedEdges;
        dropped = loaded.wiring.prune(entryModel);
      }
      onEmitDesignIR?.(builderToDesignIR(entryModel));
      setWiringTick((tick) => tick + 1);
      setLibraryEntries(listLibrarySurfaces(storage));
      setLibraryStatus(
        (existing
          ? `Loaded "${loaded.entry.name}" from the surface session (unsaved edits retained).`
          : `Loaded "${loaded.entry.name}" from the surface library (${loaded.entry.bundle.viewSpec.widgets.length} widget(s)).`) +
          (dropped.length > 0 ? ` ${dropped.length} edge(s) pruned with removed roles.` : '') +
          (hydrationDropped > 0 ? ` ${hydrationDropped} edge(s) dropped during hydration.` : ''),
      );
    } catch (caught) {
      if (caught instanceof SurfaceBuilderError && caught.code === 'LIBRARY_NOT_FOUND') {
        const targetKey = librarySessionKey(id);
        const staleEntry = sessionEntryByKey(surfaceEntriesRef.current, targetKey);
        if (staleEntry !== null) {
          setSurfaceEntries((entries) => removeSurfaceSessionEntry(entries, targetKey));
          disposeWiring(targetKey, staleEntry.model);
          if (activeSurfaceKeyRef.current === targetKey) {
            resetToSeededCanvas(storage);
            setLibraryStatus('The active surface has been deleted from the library.');
            return;
          }
        }
        refreshLibrary(storage, activeLibraryId === id ? null : activeLibraryId);
        setLibraryStatus(describeLibraryError('Library load', caught));
        return;
      }
      setLibraryStatus(describeLibraryError('Library load', caught));
    }
  };

  const switchSurfaceSessionEntry = (key: string) => {
    if (key === activeSurfaceKey) return;
    const entry = sessionEntryByKey(surfaceEntries, key);
    if (!entry) {
      setLibraryStatus(
        'The active surface is no longer in the session; it may have been deleted from the library.',
      );
      return;
    }
    const storage = browserStorage();
    const snapshot = snapshotActiveForLeave(surfaceEntries);
    const currentEntry = sessionEntryByKey(snapshot, key) ?? entry;
    if (currentEntry.kind === 'library') {
      if (!storage) {
        setLibraryStatus('Surface switch refused: browser-local storage is unavailable.');
        return;
      }
      try {
        const loaded = switchLibrarySurface(storage, currentEntry.surfaceId, model);
        const nextEntries = upsertSurfaceSessionEntry(snapshot, {
          ...currentEntry,
          name: loaded.entry.name,
          savedAt: loaded.entry.savedAt,
        });
        setSurfaceEntries(nextEntries);
        setActiveKey(key);
        setActiveLibraryId(currentEntry.surfaceId);
        setSurfaceDirty(currentEntry.dirty);
        setModel(currentEntry.model);
        store.save(currentEntry.model);
        let dropped: string[];
        let hydrationDropped = 0;
        if (wiringByKeyRef.current.has(key)) {
          dropped = getOrCreateWiring(key).prune(currentEntry.model);
        } else {
          wiringByKeyRef.current.set(key, loaded.wiring);
          hydrationDropped = loaded.hydration.droppedEdges;
          dropped = loaded.wiring.prune(currentEntry.model);
        }
        onEmitDesignIR?.(builderToDesignIR(currentEntry.model));
        setWiringTick((tick) => tick + 1);
        setLibraryEntries(listLibrarySurfaces(storage));
        setLibraryStatus(
          `Switched to "${currentEntry.name}" (${currentEntry.dirty ? 'unsaved session edits retained' : 'saved surface'}).` +
            (dropped.length > 0 ? ` ${dropped.length} edge(s) pruned with removed roles.` : '') +
            (hydrationDropped > 0 ? ` ${hydrationDropped} edge(s) dropped during hydration.` : ''),
        );
      } catch (caught) {
        if (caught instanceof SurfaceBuilderError && caught.code === 'LIBRARY_NOT_FOUND') {
          setSurfaceEntries(removeSurfaceSessionEntry(surfaceEntries, key));
          disposeWiring(key, currentEntry.model);
          setLibraryStatus('The active surface has been deleted from the library.');
          return;
        }
        setLibraryStatus(describeLibraryError('Surface switch', caught));
      }
      return;
    }
    setSurfaceEntries(snapshot);
    setActiveKey(key);
    setActiveLibraryId(null);
    setSurfaceDirty(currentEntry.dirty);
    setModel(currentEntry.model);
    store.save(currentEntry.model);
    const dropped = getOrCreateWiring(key).prune(currentEntry.model);
    onEmitDesignIR?.(builderToDesignIR(currentEntry.model));
    setWiringTick((tick) => tick + 1);
    setLibraryStatus(
      `Switched to "${currentEntry.name}" (session draft).` +
        (dropped.length > 0 ? ` ${dropped.length} edge(s) pruned with removed roles.` : ''),
    );
  };

  /**
   * Session duplicate carries the source surface's active wiring, matching
   * library Duplicate and Save as new. The copied draft starts dirty with fresh
   * wiring (no copied deliveries) so both copies stay independently editable.
   */
  const duplicateOpenSurfaceInSession = () => {
    if (activeSurfaceKey === null) {
      setLibraryStatus('Session duplicate refused: no surface is active in the session.');
      return;
    }
    try {
      const source = sessionEntryByKey(surfaceEntries, activeSurfaceKey);
      const takenIds = libraryEntries.map(
        (entry) => entry.bundle.designIR.id ?? entry.bundle.designIR.layoutTree.surfaceId,
      );
      const result = duplicateSessionEntry(surfaceEntries, activeSurfaceKey, {
        takenNames: libraryEntries.map((entry) => entry.name),
        takenIds,
      });
      const carried = hydrateEventWiring(result.entry.model, activeWiring().edges());
      wiringByKeyRef.current.set(result.entry.key, carried.wiring);
      setSurfaceEntries(result.entries);
      setLibraryStatus(
        `Duplicated "${source?.name ?? 'surface'}" in the session as "${result.entry.name}" (unsaved).`,
      );
    } catch (caught) {
      setLibraryStatus(describeLibraryError('Session duplicate', caught));
    }
  };

  const renameActiveLibrarySurface = () => {
    const storage = browserStorage();
    if (!storage) {
      setLibraryStatus('Library rename refused: browser-local storage is unavailable.');
      return;
    }
    if (activeLibraryId === null) {
      setLibraryStatus('Library rename refused: no surface is active.');
      return;
    }
    try {
      const entryKey = librarySessionKey(activeLibraryId);
      const renamed = renameSurfaceAtTarget(
        storage,
        librarySurfaceTarget(activeLibraryId),
        null,
        libraryName,
      );
      const nextName = renamed.entry?.name ?? libraryName.trim();
      setSurfaceEntries((entries) =>
        entries.map((entry) =>
          entry.key === entryKey ? { ...entry, name: nextName } : entry,
        ),
      );
      refreshLibrary(storage, activeLibraryId);
      setLibraryStatus(`Renamed the active surface to "${nextName}".`);
    } catch (caught) {
      setLibraryStatus(describeLibraryError('Library rename', caught));
    }
  };

  const [importText, setImportText] = useState('');
  const [preview, setPreview] = useState<SurfaceLibraryPreview | null>(null);
  const [previewStatus, setPreviewStatus] = useState<string | null>(null);

  const previewLibraryEntry = (id: string) => {
    if (!previewSurface) return;
    try {
      setPreview(previewSurface(id));
      setPreviewStatus(null);
    } catch (caught) {
      setPreview(null);
      setPreviewStatus(describeLibraryError('Preview', caught));
    }
  };

  const copyLibrarySurface = (id: string) => {
    const storage = browserStorage();
    if (!storage) {
      setLibraryStatus('Library duplicate refused: browser-local storage is unavailable.');
      return;
    }
    try {
      const copied = duplicateLibrarySurface(storage, id);
      refreshLibrary(storage, activeLibraryId);
      setLibraryStatus(
        `Duplicated as "${copied.entry.name}" (${copied.entry.bundle.viewSpec.widgets.length} widget(s)).`,
      );
    } catch (caught) {
      setLibraryStatus(describeLibraryError('Library duplicate', caught));
    }
  };

  const moveLibraryEntry = (id: string, direction: 'up' | 'down') => {
    const storage = browserStorage();
    if (!storage) {
      setLibraryStatus('Library move refused: browser-local storage is unavailable.');
      return;
    }
    try {
      const moved = moveSurfaceAtTarget(
        storage,
        librarySurfaceTarget(id),
        null,
        direction,
      );
      refreshLibrary(storage, activeLibraryId);
      setLibraryStatus(`Moved "${moved.entry?.name ?? id}" ${direction}.`);
    } catch (caught) {
      setLibraryStatus(describeLibraryError('Library move', caught));
    }
  };

  const exportLibraryEntry = (id: string) => {
    const storage = browserStorage();
    if (!storage) {
      setLibraryStatus('Library export refused: browser-local storage is unavailable.');
      return;
    }
    try {
      setImportText(exportLibrarySurface(storage, id));
      setLibraryStatus(`Exported "${id}" into the box below — copy it to move the surface.`);
    } catch (caught) {
      setLibraryStatus(describeLibraryError('Library export', caught));
    }
  };

  const importLibraryEntry = () => {
    const storage = browserStorage();
    if (!storage) {
      setLibraryStatus('Library import refused: browser-local storage is unavailable.');
      return;
    }
    try {
      const imported = importLibrarySurface(storage, importText);
      refreshLibrary(storage, activeLibraryId);
      setLibraryStatus(
        `Imported "${imported.entry.name}" (${imported.entry.bundle.viewSpec.widgets.length} widget(s)).`,
      );
    } catch (caught) {
      setLibraryStatus(describeLibraryError('Library import', caught));
    }
  };

  const removeLibrarySurface = (id: string) => {
    const storage = browserStorage();
    if (!storage) {
      setLibraryStatus('Library delete refused: browser-local storage is unavailable.');
      return;
    }
    try {
      const key = librarySessionKey(id);
      const entry = sessionEntryByKey(surfaceEntries, key);
      const wasActive = activeSurfaceKey === key || activeLibraryId === id;
      removeSurfaceAtTarget(storage, librarySurfaceTarget(id), null);
      setSurfaceEntries((entries) => removeSurfaceSessionEntry(entries, key));
      disposeWiring(key, entry?.model);
      if (wasActive) {
        resetToSeededCanvas(storage);
      } else {
        setWiringTick((tick) => tick + 1);
        refreshLibrary(storage, activeLibraryId === id ? null : activeLibraryId);
      }
      setLibraryStatus(`Deleted surface "${id}".`);
    } catch (caught) {
      setLibraryStatus(describeLibraryError('Library delete', caught));
    }
  };

  // Restore the active library surface once at startup, so a reload lands on
  // the surface the user last had open. Empty library ⇒ the seeded model stands.
  const libraryRestoredRef = useRef(false);
  useEffect(() => {
    if (libraryRestoredRef.current) return;
    libraryRestoredRef.current = true;
    const storage = browserStorage();
    if (!storage) return;
    // One-time repair: libraries written before duplicates minted their own
    // DesignIR id get a fresh id per copy, so both copies can be saved. The
    // pass is idempotent and writes only when an entry changed.
    try {
      const repaired = reidentifyDuplicateLibrarySurfaces(storage);
      if (repaired.changed.length > 0) refreshLibrary(storage);
    } catch (caught) {
      setLibraryStatus(describeLibraryError('Library identity repair', caught));
    }
    if (activeLibraryId === null) return;
    try {
      const loaded = switchLibrarySurface(storage, activeLibraryId, model);
      setModel(loaded.model);
      store.save(loaded.model);
      setSurfaceEntries([createLibrarySessionEntry(loaded.entry, loaded.model, false)]);
      const restoredKey = librarySessionKey(loaded.entry.id);
      setActiveKey(restoredKey);
      setActiveLibraryId(loaded.entry.id);
      setSurfaceDirty(false);
      wiringByKeyRef.current.set(restoredKey, loaded.wiring);
      const dropped = loaded.wiring.prune(loaded.model);
      const hydrationDropped = loaded.hydration.droppedEdges;
      onEmitDesignIR?.(builderToDesignIR(loaded.model));
      setWiringTick((tick) => tick + 1);
      setLibraryStatus(
        `Restored active surface "${loaded.entry.name}" from the surface library.` +
          (dropped.length > 0 ? ` ${dropped.length} edge(s) pruned with removed roles.` : '') +
          (hydrationDropped > 0 ? ` ${hydrationDropped} edge(s) dropped during hydration.` : ''),
      );
    } catch (caught) {
      setLibraryStatus(describeLibraryError('Library restore', caught));
    }
    // Runs once on mount; later switches go through openLibrarySurface.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const placedRoles = useMemo(
    () =>
      model.regions.flatMap((region) =>
        region.placements.map((placement) => ({
          roleId: placement.roleId,
          capability: placement.capability,
        })),
      ),
    [model],
  );
  const fromPorts = fromRole ? outputPortsForRole(model, fromRole) : [];
  const toPorts = toRole ? inputPortsForRole(model, toRole) : [];

  const pickFromRole = (roleId: string) => {
    setFromRole(roleId);
    setFromPort(roleId ? (outputPortsForRole(model, roleId)[0] ?? '') : '');
  };
  const pickToRole = (roleId: string) => {
    setToRole(roleId);
    setToPort(roleId ? (inputPortsForRole(model, roleId)[0] ?? '') : '');
  };

  const connect = () => {
    if (!fromRole || !toRole) {
      setWireError('Select a source role and a target role to connect.');
      return;
    }
    if (!fromPort || !toPort) {
      setWireError('Select an output port and an input port to connect.');
      return;
    }
    try {
      activeWiring().connect(model, { fromRoleId: fromRole, fromPort, toRoleId: toRole, toPort });
      setWireError(null);
      markActiveWiringDirty();
      setWiringTick((tick) => tick + 1);
    } catch (caught) {
      setWireError(
        caught instanceof SurfaceEventWiringError
          ? caught.message
          : `Connection failed: ${String(caught)}`,
      );
    }
  };

  const removeEdge = (edgeId: string) => {
    if (!activeWiring().disconnect(edgeId)) {
      setWireError(`Edge "${edgeId}" is not connected.`);
      return;
    }
    setWireError(null);
    markActiveWiringDirty();
    setWiringTick((tick) => tick + 1);
  };

  const publish = () => {
    if (!fromRole || !fromPort) {
      setWireError('Select a source role (and its output port) to publish from.');
      return;
    }
    activeWiring().publish(fromRole, fromPort, { at: fromRole });
    setWireError(null);
    setWiringTick((tick) => tick + 1);
  };

  const wiring = activeWiring();
  const edges = wiring.edges();
  const deliveries = wiring.deliveries();

  const place = (relicId: string, regionId: string | null) => {
    if (regionId === null) {
      setError('Select a region first, then choose a palette relic to place.');
      return;
    }
    try {
      // P5-Q: resolve the surface address before the edit. The address is the
      // current draft; the helper refuses a stale or unknown target instead of
      // editing whatever model happens to be mounted.
      const next = placeRelicAtTarget(
        browserStorage(),
        model,
        draftSurfaceTarget(model.surfaceId),
        null,
        relicId,
        regionId,
        palette,
      ).model;
      commitActiveModel(next, true);
      setError(null);
      onEmitDesignIR?.(builderToDesignIR(next));
    } catch (caught) {
      setError(
        caught instanceof SurfaceBuilderError
          ? caught.message
          : `Placement failed: ${String(caught)}`,
      );
    }
  };

  return (
    <section
      data-surface-builder
      aria-label="Surface builder (palette and placement)"
      className="mt-5 rounded-xl border border-border/70 bg-surface/80 p-4 space-y-4"
    >
      <header>
        <h2 className="text-base font-bold text-foreground">Surface Builder — palette + placement</h2>
        <p className="text-xs text-muted-foreground mt-0.5">
          Five read-only relics (D4). Select a region, then place a relic by clicking it, or
          drag a palette entry onto a region. A placed relic names its own widget type, so the
          relic you click is the relic that mounts. Plain relics only — no hosts (D3). Wire
          placed roles and edit the DesignIR JSON below (P5-C / P5-D).
        </p>
      </header>

      <div data-builder-palette aria-label="Relic palette" className="flex flex-wrap gap-2">
        {palette.map((entry) => (
          <button
            key={entry.relicId}
            type="button"
            data-palette-entry={entry.relicId}
            draggable
            onDragStart={(event) => {
              event.dataTransfer.setData('text/plain', entry.relicId);
            }}
            onClick={() => place(entry.relicId, targetRegionId)}
            title={`${entry.name} — ${entry.description}`}
            className="px-2.5 py-1.5 rounded-md bg-primary/10 border border-primary/20 text-primary text-xs font-semibold hover:bg-primary/20 cursor-grab"
          >
            {entry.name}
          </button>
        ))}
      </div>

      <div data-builder-regions aria-label="Builder regions" className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,220px),1fr))] gap-3">
        {model.regions.map((region) => (
          <div
            key={region.id}
            data-builder-region={region.id}
            data-active={targetRegionId === region.id ? 'true' : 'false'}
            onClick={() => setTargetRegionId(region.id)}
            onDragOver={(event) => event.preventDefault()}
            onDrop={(event) => {
              event.preventDefault();
              const relicId = event.dataTransfer.getData('text/plain');
              if (relicId) place(relicId, region.id);
            }}
            className={`rounded-xl border p-3 cursor-pointer transition-colors ${
              targetRegionId === region.id
                ? 'border-primary bg-primary/5'
                : 'border-border/60 bg-surface/60 hover:border-primary/40'
            }`}
          >
            <div className="flex items-baseline justify-between">
              <strong className="text-sm text-foreground">{region.label ?? region.id}</strong>
              <span data-region-kind={region.kind} className="text-[10px] uppercase font-bold text-muted-foreground">{region.kind}</span>
            </div>
            <ul className="mt-2 space-y-1">
              {region.placements.map((placement) => (
                <li key={placement.roleId} data-placed-role={placement.roleId} className="text-xs font-mono text-foreground">
                  {placement.roleId} <span className="text-muted-foreground">({placement.capability})</span>
                </li>
              ))}
            </ul>
            {region.placements.length === 0 && <span data-region-empty="true" className="text-xs text-muted-foreground">empty — click to select as drop target</span>}
          </div>
        ))}
      </div>

      {error !== null && (
        <p role="alert" data-builder-error className="text-xs font-semibold text-red-600 dark:text-red-400">
          {error}
        </p>
      )}

      <section data-event-wiring aria-label="Event wiring" className="space-y-2">
        <h3 className="text-sm font-bold text-foreground">Event wiring — output → input edges (P5-C)</h3>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Source role
            <select
              data-wire-from
              value={fromRole}
              onChange={(event) => pickFromRole(event.target.value)}
              className="px-2 py-1.5 rounded-md border border-border/60 bg-surface text-foreground text-xs"
            >
              <option value="">Select…</option>
              {placedRoles.map((role) => (
                <option key={role.roleId} value={role.roleId}>{role.roleId}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Output port
            <select
              data-wire-from-port
              value={fromPort}
              onChange={(event) => setFromPort(event.target.value)}
              className="px-2 py-1.5 rounded-md border border-border/60 bg-surface text-foreground text-xs"
            >
              <option value="">Select…</option>
              {fromPorts.map((port) => (
                <option key={port} value={port}>{port}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Target role
            <select
              data-wire-to
              value={toRole}
              onChange={(event) => pickToRole(event.target.value)}
              className="px-2 py-1.5 rounded-md border border-border/60 bg-surface text-foreground text-xs"
            >
              <option value="">Select…</option>
              {placedRoles.map((role) => (
                <option key={role.roleId} value={role.roleId}>{role.roleId}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-xs text-muted-foreground">
            Input port
            <select
              data-wire-to-port
              value={toPort}
              onChange={(event) => setToPort(event.target.value)}
              className="px-2 py-1.5 rounded-md border border-border/60 bg-surface text-foreground text-xs"
            >
              <option value="">Select…</option>
              {toPorts.map((port) => (
                <option key={port} value={port}>{port}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            data-wire-connect
            onClick={connect}
            className="px-2.5 py-1.5 rounded-md bg-primary/10 border border-primary/20 text-primary text-xs font-semibold hover:bg-primary/20"
          >
            Connect
          </button>
          <button
            type="button"
            data-wire-publish
            onClick={publish}
            className="px-2.5 py-1.5 rounded-md bg-primary/10 border border-primary/20 text-primary text-xs font-semibold hover:bg-primary/20"
          >
            Publish from source
          </button>
        </div>
        {wireError !== null && (
          <p role="alert" data-wire-error className="text-xs font-semibold text-red-600 dark:text-red-400">
            {wireError}
          </p>
        )}
        <ul className="space-y-1">
          {edges.map((edge) => {
            const id = `edge-${edge.fromRoleId}:${edge.fromPort}->${edge.toRoleId}:${edge.toPort}`;
            return (
              <li
                key={id}
                data-wire-edge={id}
                className="flex items-center justify-between gap-2 text-xs font-mono text-foreground"
              >
                <span>
                  {edge.fromRoleId}:{edge.fromPort} → {edge.toRoleId}:{edge.toPort}
                </span>
                <button
                  type="button"
                  data-wire-remove={id}
                  aria-label={`Remove edge ${id}`}
                  onClick={() => removeEdge(id)}
                  className="rounded border border-border/60 px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground hover:border-red-500/60 hover:text-red-600"
                >
                  Remove
                </button>
              </li>
            );
          })}
        </ul>
        <ul className="space-y-1">
          {deliveries.map((delivery) => (
            <li key={delivery.seq} data-wire-delivery={delivery.seq} className="text-xs font-mono text-muted-foreground">
              #{delivery.seq} {delivery.edgeId} delivered type={delivery.eventType} source={delivery.source}
            </li>
          ))}
        </ul>
      </section>

      <section data-ast-sync aria-label="DesignIR JSON live sync" className="space-y-2">
        <h3 className="text-sm font-bold text-foreground">DesignIR JSON — live AST sync (P5-D)</h3>
        <p data-compile-provenance className="text-[11px] font-mono text-muted-foreground">
          {provenance}
        </p>
        <textarea
          data-designir-editor
          aria-label="Edit emitted DesignIR"
          value={draft ?? canonicalJSON}
          onChange={(event) => setDraft(event.target.value)}
          rows={10}
          spellCheck={false}
          className="w-full rounded-lg border border-border/60 bg-muted/20 p-3 text-[11px] font-mono text-foreground"
        />
        <button
          type="button"
          data-designir-apply
          onClick={applyEdit}
          className="px-2.5 py-1.5 rounded-md bg-primary/10 border border-primary/20 text-primary text-xs font-semibold hover:bg-primary/20"
        >
          Apply JSON edit
        </button>
        {astStatus !== null && (
          <p role="status" data-ast-status className="text-xs font-semibold text-muted-foreground">
            {astStatus}
          </p>
        )}
      </section>

      <section data-surface-session aria-label="Open surfaces" className="space-y-2">
        <h3 className="text-sm font-bold text-foreground">Open surfaces — session editing (item 5)</h3>
        <p className="text-[11px] text-muted-foreground">
          Surfaces opened, saved or copied in this session stay editable side by side. Switching
          keeps each surface model and its unsaved edits in memory; only Save changes and Save as
          new write browser storage. Helpers receive the active surface target, never a tab.
        </p>
        {surfaceEntries.length > 0 || activeSurfaceKey !== null ? (
          <div className="flex flex-wrap items-center gap-2" role="tablist" aria-label="Open surfaces">
            {surfaceEntries.map((entry) => (
              <button
                key={entry.key}
                type="button"
                role="tab"
                aria-selected={entry.key === activeSurfaceKey}
                data-surface-session-open={entry.key}
                data-surface-session-kind={entry.kind}
                data-surface-session-active={entry.key === activeSurfaceKey ? 'true' : 'false'}
                data-surface-session-dirty={entry.dirty ? 'true' : 'false'}
                onClick={() => switchSurfaceSessionEntry(entry.key)}
                className={
                  entry.key === activeSurfaceKey
                    ? 'rounded-md border border-primary/40 bg-primary/10 px-2 py-1 text-xs font-semibold text-primary'
                    : 'rounded-md border border-border/60 bg-muted/20 px-2 py-1 text-xs font-semibold text-foreground hover:border-primary/40'
                }
              >
                {entry.name}
                {entry.dirty ? ' • unsaved' : ''}
              </button>
            ))}
            <button
              type="button"
              data-surface-session-duplicate
              disabled={activeSurfaceKey === null}
              onClick={duplicateOpenSurfaceInSession}
              className="rounded-md border border-border/60 bg-muted/20 px-2 py-1 text-xs font-semibold text-foreground hover:border-primary/40 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              Duplicate open surface
            </button>
          </div>
        ) : (
          <p data-surface-session-empty className="text-[11px] text-muted-foreground">
            No library surface is open yet — the seeded canvas is the active draft.
          </p>
        )}
      </section>

      <section data-surface-library aria-label="Named surface library" className="space-y-2">
        <h3 className="text-sm font-bold text-foreground">Surface library — named surfaces in browser storage (P5-J)</h3>
        <p className="text-[11px] text-muted-foreground">
          Each name stores its own compiled ViewSpec and DesignIR as a P5-E bundle. Saving compiles
          the current canvas and refuses an incomplete mount; opening a name re-runs the same
          verified restore (complete mount, DesignIR validation, host pin, drift check). The
          single-slot save/load below still works unchanged.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <input
            data-library-name
            aria-label="Surface name"
            value={libraryName}
            onChange={(event) => setLibraryName(event.target.value)}
            placeholder="Surface name"
            className="rounded-md border border-border/60 bg-muted/20 px-2 py-1 text-xs text-foreground"
          />
          <button
            type="button"
            data-library-save
            onClick={saveLibrarySurface}
            className="px-2.5 py-1.5 rounded-md bg-primary/10 border border-primary/20 text-primary text-xs font-semibold hover:bg-primary/20"
          >
            Save as new surface
          </button>
          <button
            type="button"
            data-library-save-edits
            disabled={activeLibraryId === null}
            onClick={saveActiveLibraryEdits}
            className="px-2.5 py-1.5 rounded-md bg-primary/10 border border-primary/20 text-primary text-xs font-semibold hover:bg-primary/20 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Save changes
          </button>
          <button
            type="button"
            data-library-rename
            disabled={activeLibraryId === null}
            onClick={renameActiveLibrarySurface}
            className="px-2.5 py-1.5 rounded-md bg-primary/10 border border-primary/20 text-primary text-xs font-semibold hover:bg-primary/20 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Rename active
          </button>
          <span data-library-active className="text-[10px] font-mono text-muted-foreground">
            active: {activeLibraryId ?? 'none'}
          </span>
        </div>
        {libraryEntries.length === 0 ? (
          <p data-library-empty className="text-[11px] text-muted-foreground">
            No named surfaces yet — the canvas above is the seeded default.
          </p>
        ) : (
          <ul data-library-list className="space-y-1">
            {libraryEntries.map((entry) => (
              <li
                key={entry.id}
                data-library-entry={entry.id}
                data-library-entry-name={entry.name}
                data-library-entry-active={entry.id === activeLibraryId ? 'true' : 'false'}
                className="flex flex-wrap items-center gap-2 rounded-md border border-border/60 bg-muted/20 px-2 py-1"
              >
                <button
                  type="button"
                  data-library-open={entry.id}
                  onClick={() => openLibrarySurface(entry.id)}
                  className="text-xs font-semibold text-foreground hover:text-primary"
                >
                  {entry.name}
                </button>
                <span className="text-[10px] font-mono text-muted-foreground">
                  {entry.bundle.viewSpec.widgets.length} widget(s) · saved {entry.savedAt}
                </span>
                <button
                  type="button"
                  data-library-move-up={entry.id}
                  onClick={() => moveLibraryEntry(entry.id, 'up')}
                  aria-label={`Move ${entry.name} up`}
                  className="text-[11px] font-mono text-muted-foreground hover:text-primary"
                >
                  ↑
                </button>
                <button
                  type="button"
                  data-library-move-down={entry.id}
                  onClick={() => moveLibraryEntry(entry.id, 'down')}
                  aria-label={`Move ${entry.name} down`}
                  className="text-[11px] font-mono text-muted-foreground hover:text-primary"
                >
                  ↓
                </button>
                <button
                  type="button"
                  data-library-duplicate={entry.id}
                  onClick={() => copyLibrarySurface(entry.id)}
                  className="text-[10px] font-semibold text-foreground hover:text-primary"
                >
                  Duplicate
                </button>
                <button
                  type="button"
                  data-library-export={entry.id}
                  onClick={() => exportLibraryEntry(entry.id)}
                  className="text-[10px] font-semibold text-foreground hover:text-primary"
                >
                  Export
                </button>
                {previewSurface ? (
                  <button
                    type="button"
                    data-library-preview={entry.id}
                    onClick={() => previewLibraryEntry(entry.id)}
                    className="text-[10px] font-semibold text-foreground hover:text-primary"
                  >
                    Preview
                  </button>
                ) : null}
                <button
                  type="button"
                  data-library-delete={entry.id}
                  onClick={() => removeLibrarySurface(entry.id)}
                  className="ml-auto text-[10px] font-semibold text-red-600 dark:text-red-400 hover:underline"
                >
                  Delete
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="space-y-1">
          <textarea
            data-library-import
            aria-label="Surface export or import JSON"
            value={importText}
            onChange={(event) => setImportText(event.target.value)}
            placeholder="Export a surface, or paste exported JSON here to import it"
            rows={3}
            className="w-full rounded-md border border-border/60 bg-muted/20 px-2 py-1 text-[11px] font-mono text-foreground"
          />
          <button
            type="button"
            data-library-import-run
            onClick={importLibraryEntry}
            className="px-2.5 py-1.5 rounded-md bg-primary/10 border border-primary/20 text-primary text-xs font-semibold hover:bg-primary/20"
          >
            Import surface
          </button>
        </div>
        {previewStatus !== null && (
          <p role="status" data-library-preview-status className="text-xs font-semibold text-muted-foreground">
            {previewStatus}
          </p>
        )}
        {preview !== null && (
          <div
            data-library-preview-panel={preview.id}
            aria-label={`Preview of ${preview.name}`}
            className="space-y-1 rounded-lg border border-border/60 bg-muted/20 p-2.5"
          >
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
              <span className="font-semibold text-foreground">{preview.name}</span>
              <span className="text-muted-foreground">
                {preview.widgetCount} widget(s) · {preview.nodeCount} node(s) · {preview.roleCount}{' '}
                role(s)
              </span>
              <span className="text-muted-foreground">saved {preview.savedAt}</span>
            </div>
            <ul className="space-y-0.5">
              {preview.widgets.map((widget) => (
                <li
                  key={widget.id}
                  data-preview-widget={widget.id}
                  className="text-[11px] font-mono text-foreground"
                >
                  {widget.id} → {widget.type}
                </li>
              ))}
            </ul>
            <p className="text-[10px] text-muted-foreground">
              Read-only preview of the saved bundle — nothing was opened or changed.
            </p>
          </div>
        )}
        {libraryStatus !== null && (
          <p role="status" data-library-status className="text-xs font-semibold text-muted-foreground">
            {libraryStatus}
          </p>
        )}
      </section>

      <section data-viewspec-persistence aria-label="ViewSpec JSON persistence" className="space-y-2">
        <h3 className="text-sm font-bold text-foreground">ViewSpec JSON — browser-local save/load (P5-E)</h3>
        <p className="text-[11px] text-muted-foreground">
          A placed relic names its widget type; a role without a name keeps the capability pin to
          a registered widget type. Every compiled widget is verified before the mount is
          declared complete. Saving writes the compiled ViewSpec and
          its DesignIR to localStorage; loading restores the model, re-verifies every widget, and
          refuses a load whose ViewSpec no longer matches its DesignIR.
        </p>
        <div data-mount-plan aria-label="Compiled mount plan" className="rounded-lg border border-border/60 bg-muted/20 p-2.5 space-y-1">
          {compiled.surface ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                <span data-mount-status="complete" className="rounded bg-primary/15 px-2 py-0.5 font-semibold text-primary">
                  MOUNT COMPLETE · {compiled.surface.viewSpec.widgets.length}/{compiled.surface.viewSpec.layout.nodes.length} widgets/nodes
                </span>
                <span className="text-muted-foreground">
                  types: {compiled.surface.provenance.widgetTypes.join(', ') || 'none'}
                </span>
              </div>
              <ul className="space-y-0.5">
                {compiled.surface.viewSpec.widgets.map((widget) => (
                  <li key={widget.id} data-widget-pin={`${widget.id}:${widget.widget.type}`} className="text-[11px] font-mono text-foreground">
                    {widget.id} → {widget.widget.type} <span className="text-muted-foreground">(registered)</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p data-mount-status="incomplete" role="alert" className="text-[11px] font-mono text-red-600 dark:text-red-400">
              MOUNT REFUSED — {compiled.error}
            </p>
          )}
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-viewspec-save
            onClick={saveViewSpec}
            className="px-2.5 py-1.5 rounded-md bg-primary/10 border border-primary/20 text-primary text-xs font-semibold hover:bg-primary/20"
          >
            Save ViewSpec JSON
          </button>
          <button
            type="button"
            data-viewspec-load
            onClick={loadViewSpec}
            className="px-2.5 py-1.5 rounded-md bg-primary/10 border border-primary/20 text-primary text-xs font-semibold hover:bg-primary/20"
          >
            Load saved ViewSpec
          </button>
          <button
            type="button"
            data-mount-view-open
            disabled={!compiled.surface}
            onClick={() => {
              setMountStatus(null);
              setMountOpen(true);
            }}
            className="px-2.5 py-1.5 rounded-md bg-primary/10 border border-primary/20 text-primary text-xs font-semibold hover:bg-primary/20 disabled:opacity-50 disabled:cursor-not-allowed"
          >
            Mount as full view
          </button>
          <span className="text-[10px] font-mono text-muted-foreground self-center">
            key: {SURFACE_BUILDER_VIEWSPEC_STORAGE_KEY}
          </span>
        </div>
        {persistenceStatus !== null && (
          <p role="status" data-viewspec-status className="text-xs font-semibold text-muted-foreground">
            {persistenceStatus}
          </p>
        )}
        <details>
          <summary className="cursor-pointer text-xs font-semibold text-foreground">Compiled ViewSpec JSON</summary>
          <pre data-viewspec-json aria-label="Compiled ViewSpec JSON" className="mt-2 max-h-64 overflow-auto rounded-lg border border-border/60 bg-muted/20 p-3 text-[11px] font-mono text-foreground">
            {compiled.surface
              ? JSON.stringify(compiled.surface.viewSpec, null, 2)
              : `No mountable ViewSpec: ${compiled.error}`}
          </pre>
        </details>
      </section>

      {mountOpen && (
        // A fixed full-view layer must not inherit the parent's `space-y-*` sibling margin.
        <div
          data-mount-view
          data-mount-view-binding="fixture"
          role="dialog"
          aria-modal="true"
          aria-label="Mounted ViewSpec full view"
          style={{ margin: 0 }}
          className="fixed inset-0 z-[80] flex flex-col bg-[rgb(var(--color-background))] text-[rgb(var(--color-text-base))]"
        >
          <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 px-4 py-2">
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
              <strong className="text-foreground">FIXTURE PREVIEW · MOUNTED VIEWSPEC</strong>
              <span className="text-muted-foreground">
                {compiled.surface?.viewSpec.id ?? 'none'}
              </span>
              <span data-mount-view-status className="text-muted-foreground">
                {mountStatus ?? 'Mounting…'}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono text-muted-foreground">
                ruled relics: defaultProps previews · generic widgets: runtime fixtures · no live feeds
              </span>
              <button
                type="button"
                data-mount-view-exit
                onClick={() => setMountOpen(false)}
                className="px-2.5 py-1.5 rounded-md bg-primary/10 border border-primary/20 text-primary text-xs font-semibold hover:bg-primary/20"
              >
                Exit full view
              </button>
            </div>
          </header>
          <div
            data-mount-view-container
            ref={mountContainerRef}
            className="flex-1 overflow-auto p-4"
          />
        </div>
      )}

      <pre data-builder-designir aria-label="Emitted DesignIR" className="max-h-64 overflow-auto rounded-lg border border-border/60 bg-muted/20 p-3 text-[11px] font-mono text-foreground">
        {canonicalJSON}
      </pre>
    </section>
  );
};

export default SurfaceBuilder;
