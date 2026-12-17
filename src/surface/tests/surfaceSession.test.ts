/**
 * Multi-surface editor session (ranked follow-up item 5, ruling from
 * c6551b58 + D1-D5 decision 9458b601).
 *
 * Proven here:
 *  - session entries use stable library keys and session-only draft keys;
 *  - session targets follow D1-D5 (library entry target / draft target);
 *  - missing session entries refuse `UNKNOWN_TARGET` with the ruled message;
 *  - a session duplicate gets a new DesignIR surface id, a unique name, and
 *    never touches another entry (or storage);
 *  - DOM: two surfaces stay editable across switches, unsaved edits are kept
 *    per surface, switching isolates edits, Save changes persists only the
 *    active library surface and clears its dirty flag, rename updates the
 *    session label, delete removes the active surface and falls back to seed;
 *  - DOM: a dirty seeded canvas is snapshotted as a draft when a library
 *    surface is opened, and can be switched back to;
 *  - DOM: session duplicate adds a copy without any storage write, and
 *    deleting the active library entry from storage then saving falls back to
 *    the seeded canvas with the ruled message;
 *  - DOM: a delayed publish race keeps the newly selected library or draft
 *    surface active, and preserves newer edits and dirty state made during the
 *    save await.
 */

import { Window } from 'happy-dom';

import {
  buildBuilderPalette,
  placeRelic,
  seedBuilderSurface,
  SurfaceBuilderError,
  type BuilderViewSpecStorage,
} from '../core/surfaceBuilderModel';
import {
  deleteLibrarySurface,
  findLibrarySurface,
  readSurfaceLibrary,
  saveSurfaceToLibrary,
  SURFACE_LIBRARY_STORAGE_KEY,
  writeSurfaceLibrary,
} from '../core/surfaceLibrary';
import {
  createDraftSessionEntry,
  createLibrarySessionEntry,
  draftSessionKey,
  duplicateSessionEntry,
  librarySessionKey,
  removeSurfaceSessionEntry,
  requireSessionEntry,
  sessionEntryByLibraryId,
  sessionEntryTarget,
  upsertSurfaceSessionEntry,
} from '../core/surfaceSession';
import { widgetAbsorptionService } from '../widgetAbsorption';
import { registerRelicStubs } from './relicStubs';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function throwsCode(fn: () => unknown, code: string, message: string): string {
  try {
    fn();
  } catch (error) {
    ok(error instanceof SurfaceBuilderError, `${message}: expected SurfaceBuilderError, got ${String(error)}`);
    equal((error as SurfaceBuilderError).code, code, `${message}: error code`);
    return (error as SurfaceBuilderError).message;
  }
  throw new Error(`${message}: expected a throw, but nothing was thrown`);
}

class MemoryStorage implements BuilderViewSpecStorage {
  constructor(readonly map: Map<string, string> = new Map()) {}
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
}

function boardModel() {
  const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
  return placeRelic(seedBuilderSurface(), 'relic-wr-reducer-board', 'main', palette);
}

function placementsOf(model: { regions: readonly { id: string; placements: readonly unknown[] }[] }): number {
  return model.regions.find((region) => region.id === 'main')?.placements.length ?? -1;
}

const DOM_GLOBALS = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLSelectElement',
  'HTMLButtonElement',
  'Element',
  'Node',
  'Event',
  'MouseEvent',
  'KeyboardEvent',
  'MutationObserver',
  'SVGElement',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
] as const;

type GlobalBag = Record<string, unknown>;

async function withDom(run: (window: Window) => Promise<void>): Promise<void> {
  const window = new Window({ url: 'http://localhost/' });
  const scope = globalThis as unknown as GlobalBag;
  const previousDescriptors = new Map<string, PropertyDescriptor | undefined>();
  for (const key of DOM_GLOBALS) {
    previousDescriptors.set(key, Object.getOwnPropertyDescriptor(scope, key));
    Object.defineProperty(scope, key, {
      value: (window as unknown as GlobalBag)[key] ?? window,
      configurable: true,
      writable: true,
    });
  }
  Object.defineProperty(scope, 'IS_REACT_ACT_ENVIRONMENT', {
    value: false,
    configurable: true,
    writable: true,
  });
  try {
    await run(window);
  } finally {
    for (let tick = 0; tick < 3; tick += 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    for (const key of DOM_GLOBALS) {
      const descriptor = previousDescriptors.get(key);
      if (descriptor) Object.defineProperty(scope, key, descriptor);
      else delete scope[key];
    }
    window.close();
  }
}

export async function runSurfaceSessionConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];
  registerRelicStubs();
  const palette = buildBuilderPalette(widgetAbsorptionService.getHarvestedWidgets());
  const draft = placeRelic(seedBuilderSurface('draft-alpha'), 'relic-wr-reducer-board', 'main', palette);
  const otherDraft = placeRelic(
    seedBuilderSurface('draft-beta'),
    'relic-hierarchy-navigator',
    'main',
    palette,
  );

  // ── Pure session helpers ──────────────────────────────────────────────────
  {
    const storage = new MemoryStorage();
    const saved = saveSurfaceToLibrary(storage, 'Alpha', draft, '2026-12-16T01:00:00.000Z');
    const libraryEntry = createLibrarySessionEntry(saved.entry, draft);
    equal(libraryEntry.key, librarySessionKey(saved.entry.id), 'library key uses the entry id');
    equal(libraryEntry.kind, 'library', 'library entry records its kind');
    equal(libraryEntry.dirty, false, 'a new library entry starts clean');
    equal(libraryEntry.savedAt, saved.entry.savedAt, 'library entry keeps savedAt');
    equal(
      sessionEntryTarget(libraryEntry).container,
      'library',
      'library entry target uses the library container',
    );
    equal(sessionEntryTarget(libraryEntry).surfaceId, saved.entry.id, 'target carries the entry id');

    const draftEntry = createDraftSessionEntry(otherDraft);
    equal(draftEntry.key, draftSessionKey(otherDraft.surfaceId), 'draft key uses the design id');
    equal(draftEntry.kind, 'draft', 'draft entry records its kind');
    equal(draftEntry.dirty, true, 'a session draft starts dirty');
    equal(sessionEntryTarget(draftEntry).container, `draft:${otherDraft.surfaceId}`, 'draft target container');
    equal(sessionEntryTarget(draftEntry).surfaceId, otherDraft.surfaceId, 'draft target surface id');

    const replaced = upsertSurfaceSessionEntry([libraryEntry], { ...libraryEntry, dirty: true });
    equal(replaced.length, 1, 'upsert replaces the same key');
    equal(replaced[0]!.dirty, true, 'upsert stores the replacement');
    const appended = upsertSurfaceSessionEntry(replaced, draftEntry);
    equal(appended.length, 2, 'upsert appends a new key in open order');
    equal(sessionEntryByLibraryId(appended, saved.entry.id)?.key, libraryEntry.key, 'lookup by library id');
    equal(removeSurfaceSessionEntry(appended, draftEntry.key).length, 1, 'remove drops one key');

    const missing = throwsCode(
      () => requireSessionEntry(appended, 'library:gone'),
      'UNKNOWN_TARGET',
      'a missing active session entry',
    );
    ok(
      missing.includes('no longer in the session'),
      'the missing entry refusal names the session loss',
    );

    const takenNames = [saved.entry.name];
    const storageBeforeDuplicate = storage.getItem(SURFACE_LIBRARY_STORAGE_KEY);
    const copy = duplicateSessionEntry(appended, libraryEntry.key, {
      takenNames,
      takenIds: [saved.entry.id],
    });
    equal(copy.entries.length, 3, 'duplicate appends a session copy');
    equal(copy.entry.kind, 'draft', 'duplicate is a session-only draft');
    ok(copy.entry.surfaceId !== saved.entry.id, 'duplicate mints a new DesignIR surface id');
    ok(
      copy.entry.model.surfaceId !== libraryEntry.model.surfaceId,
      'duplicate model mints its own surface id',
    );
    ok(copy.entry.model.surfaceId !== draft.surfaceId, 'duplicate model surface id differs from source draft id');
    equal(copy.entry.model.surfaceId, copy.entry.surfaceId, 'duplicate model and entry share the new surface id');
    equal(libraryEntry.model.surfaceId, draft.surfaceId, 'duplicate leaves the source model surface id untouched');
    ok(copy.entry.name !== saved.entry.name, 'duplicate gets a unique name against library names');
    equal(copy.entry.dirty, true, 'duplicate starts dirty');
    equal(placementsOf(copy.entry.model), placementsOf(libraryEntry.model), 'duplicate copies the layout');
    equal(placementsOf(libraryEntry.model), 1, 'duplicate leaves the source model untouched');
    equal(storage.getItem(SURFACE_LIBRARY_STORAGE_KEY), storageBeforeDuplicate, 'storage bytes unchanged by pure helpers');
    equal(
      storage.getItem(SURFACE_LIBRARY_STORAGE_KEY),
      JSON.stringify(readSurfaceLibrary(storage)),
      'storage model unchanged by pure helpers',
    );
    logs.push('session/pure: keys, targets, upsert/remove, missing refusal, session-only duplicate');
  }

  // ── DOM: two library surfaces stay editable across switches ───────────────
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    const { createElement } = await import('react');
    const { SurfaceBuilder } = await import('../components/SurfaceBuilder');

    const tick = async () => {
      for (let i = 0; i < 3; i += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    };
    const click = (selector: string) => {
      const node = document.querySelector(selector) as HTMLElement | null;
      ok(node !== null, `expected ${selector} to exist`);
      node!.click();
    };
    const type = (selector: string, value: string) => {
      const input = document.querySelector(selector) as HTMLInputElement | null;
      ok(input !== null, `expected ${selector} to exist`);
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
      setter.call(input, value);
      input!.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    };
    const setTextarea = (selector: string, value: string) => {
      const node = document.querySelector(selector) as HTMLTextAreaElement | null;
      ok(node !== null, `expected ${selector} to exist`);
      const descriptor = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value');
      descriptor?.set?.call(node, value);
      node!.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
    };
    const applyJsonRemovingRole = (roleId: string) => {
      const canonical = document.querySelector('[data-builder-designir]')?.textContent ?? '{}';
      const edited = JSON.parse(canonical) as {
        roles: Record<string, { capability: { id: string }; constraints: { layoutBias: string } }>;
      };
      const roles = { ...edited.roles };
      delete roles[roleId];
      flushSync(() => setTextarea('[data-designir-editor]', JSON.stringify({ ...edited, roles }, null, 2)));
      flushSync(() => click('[data-designir-apply]'));
    };
    const placedCount = () => document.querySelectorAll('[data-placed-role]').length;
    const status = () => document.querySelector('[data-library-status]')?.textContent ?? '';
    const sessionActive = () =>
      document
        .querySelector('[data-surface-session-active="true"]')
        ?.getAttribute('data-surface-session-open') ?? '';
    const sessionDirty = (key: string) =>
      document
        .querySelector(`[data-surface-session-open="${key}"]`)
        ?.getAttribute('data-surface-session-dirty') ?? '';

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);
    flushSync(() => root.render(createElement(SurfaceBuilder, {})));
    await tick();

    // Seed canvas -> Alpha (1 placement).
    flushSync(() => click('[data-builder-region="main"]'));
    flushSync(() => click('[data-palette-entry="relic-wr-reducer-board"]'));
    equal(placedCount(), 1, 'the seeded canvas has one placement');
    flushSync(() => type('[data-library-name]', 'Alpha Board'));
    flushSync(() => click('[data-library-save]'));
    equal(placedCount(), 1, 'Alpha Board keeps its one placement');
    equal(sessionActive(), 'library:alpha-board', 'saving makes Alpha Board the active session surface');
    equal(sessionDirty('library:alpha-board'), 'false', 'a fresh save is clean');
    equal(
      (document.querySelector('[data-library-active]')?.textContent ?? '').includes('alpha-board'),
      true,
      'the active library pointer stays Alpha Board',
    );

    // Edit Alpha (2 placements), save as new Beta (snapshot of 2).
    flushSync(() => click('[data-palette-entry="relic-gestalt-pressure-tables"]'));
    equal(placedCount(), 2, 'Alpha Board now has two placements');
    equal(sessionDirty('library:alpha-board'), 'true', 'the edit marks Alpha Board dirty');
    flushSync(() => type('[data-library-name]', 'Beta Board'));
    flushSync(() => click('[data-library-save]'));
    equal(placedCount(), 2, 'Beta Board starts from the current canvas');
    equal(sessionActive(), 'library:beta-board', 'Save as new activates Beta Board');
    equal(sessionDirty('library:beta-board'), 'false', 'the new surface is clean');
    equal(
      placementsOf(findLibrarySurface(window.localStorage, 'alpha-board').bundle.designIR.layoutTree),
      1,
      'Save as new leaves the stored Alpha Board unchanged',
    );

    // Edit Beta (3 placements) and switch back/forth through the session selector.
    flushSync(() => click('[data-palette-entry="relic-hierarchy-navigator"]'));
    equal(placedCount(), 3, 'Beta Board has three placements');
    flushSync(() => click('[data-surface-session-open="library:alpha-board"]'));
    await tick();
    equal(placedCount(), 2, 'switching back to Alpha Board restores its unsaved two-placement model');
    equal(sessionActive(), 'library:alpha-board', 'Alpha Board is the active session surface');
    equal(sessionDirty('library:alpha-board'), 'true', 'Alpha Board keeps its dirty flag');
    equal(
      (document.querySelector('[data-library-active]')?.textContent ?? '').includes('alpha-board'),
      true,
      'the explicit switch updates the active library pointer',
    );

    flushSync(() => click('[data-surface-session-open="library:beta-board"]'));
    await tick();
    equal(placedCount(), 3, 'Beta Board keeps its unsaved three-placement model');
    equal(sessionActive(), 'library:beta-board', 'Beta Board is active again');
    equal(sessionDirty('library:beta-board'), 'true', 'Beta Board keeps its dirty flag');

    // Save changes persists only Beta Board and clears its dirty flag.
    flushSync(() => click('[data-library-save-edits]'));
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    ok(status().startsWith('Saved changes to "Beta Board"'), 'Save changes names Beta Board');
    equal(sessionDirty('library:beta-board'), 'false', 'Save changes clears the active dirty flag');
    equal(
      placementsOf(findLibrarySurface(window.localStorage, 'beta-board').bundle.designIR.layoutTree),
      3,
      'Save changes stores Beta Board\'s three placements',
    );
    equal(
      placementsOf(findLibrarySurface(window.localStorage, 'alpha-board').bundle.designIR.layoutTree),
      1,
      'Save changes does not write Alpha Board',
    );
    equal(sessionDirty('library:alpha-board'), 'true', 'Alpha Board stays dirty in the session');

    // Direct DesignIR edit isolation: editing Beta leaves Alpha and storage untouched.
    const libraryBeforeEdit = window.localStorage.getItem(SURFACE_LIBRARY_STORAGE_KEY);
    const alphaBeforeEdit = placementsOf(
      findLibrarySurface(window.localStorage, 'alpha-board').bundle.designIR.layoutTree,
    );
    const betaBeforeEdit = placementsOf(
      findLibrarySurface(window.localStorage, 'beta-board').bundle.designIR.layoutTree,
    );
    applyJsonRemovingRole('role-relic-hierarchy-navigator');
    ok(
      (document.querySelector('[data-ast-status]')?.textContent ?? '').includes('Applied'),
      'DesignIR edit applies on active Beta Board',
    );
    equal(placedCount(), 2, 'DesignIR edit changes only Beta Board placements');
    equal(sessionDirty('library:beta-board'), 'true', 'DesignIR edit marks Beta Board dirty');
    equal(sessionDirty('library:alpha-board'), 'true', 'DesignIR edit on Beta keeps Alpha dirty flag');
    equal(
      window.localStorage.getItem(SURFACE_LIBRARY_STORAGE_KEY),
      libraryBeforeEdit,
      'DesignIR edit does not write browser storage',
    );
    flushSync(() => click('[data-surface-session-open="library:alpha-board"]'));
    await tick();
    equal(placedCount(), 2, 'Alpha Board model is untouched by Beta DesignIR edit');
    equal(sessionDirty('library:alpha-board'), 'true', 'Alpha Board dirty state survives Beta DesignIR edit');
    equal(
      placementsOf(findLibrarySurface(window.localStorage, 'alpha-board').bundle.designIR.layoutTree),
      alphaBeforeEdit,
      'stored Alpha Board placements remain unchanged by Beta DesignIR edit',
    );
    equal(
      placementsOf(findLibrarySurface(window.localStorage, 'beta-board').bundle.designIR.layoutTree),
      betaBeforeEdit,
      'stored Beta Board placements remain unchanged by DesignIR edit',
    );

    // Active-edit variant: editing Alpha leaves Beta session model untouched.
    const libraryBeforeAlphaEdit = window.localStorage.getItem(SURFACE_LIBRARY_STORAGE_KEY);
    applyJsonRemovingRole('role-relic-gestalt-pressure-tables');
    ok(
      (document.querySelector('[data-ast-status]')?.textContent ?? '').includes('Applied'),
      'DesignIR edit applies on active Alpha Board',
    );
    equal(placedCount(), 1, 'DesignIR edit changes Alpha Board placements only');
    equal(sessionDirty('library:alpha-board'), 'true', 'DesignIR edit keeps active Alpha dirty');
    equal(sessionDirty('library:beta-board'), 'true', 'DesignIR edit on Alpha keeps Beta dirty flag');
    equal(
      window.localStorage.getItem(SURFACE_LIBRARY_STORAGE_KEY),
      libraryBeforeAlphaEdit,
      'Alpha DesignIR edit does not write browser storage',
    );
    flushSync(() => click('[data-surface-session-open="library:beta-board"]'));
    await tick();
    equal(placedCount(), 2, 'Beta Board model is untouched by Alpha DesignIR edit');
    equal(
      placementsOf(findLibrarySurface(window.localStorage, 'alpha-board').bundle.designIR.layoutTree),
      alphaBeforeEdit,
      'stored Alpha Board placements remain unchanged after both DesignIR edits',
    );
    equal(
      placementsOf(findLibrarySurface(window.localStorage, 'beta-board').bundle.designIR.layoutTree),
      betaBeforeEdit,
      'stored Beta Board placements remain unchanged after both DesignIR edits',
    );

    // Rename updates storage and the session selector label.
    flushSync(() => type('[data-library-name]', 'Beta Renamed'));
    flushSync(() => click('[data-library-rename]'));
    ok(
      (document.querySelector('[data-surface-session-open="library:beta-board"]')?.textContent ?? '').includes(
        'Beta Renamed',
      ),
      'rename updates the session label',
    );
    equal(sessionActive(), 'library:beta-board', 'rename keeps Beta active');
    equal(
      findLibrarySurface(window.localStorage, 'beta-board').name,
      'Beta Renamed',
      'rename persists the new name in browser storage',
    );

    // Delete the active surface: session drops it, storage removes it, canvas returns to seed.
    const entriesBeforeDelete = readSurfaceLibrary(window.localStorage).entries.length;
    flushSync(() => click('[data-library-delete="beta-board"]'));
    equal(
      document.querySelector('[data-surface-session-open="library:beta-board"]'),
      null,
      'deleting the active surface removes it from the session',
    );
    equal(
      document.querySelector('[data-surface-session-open="library:alpha-board"]') !== null,
      true,
      'deleting one surface keeps the other open surface in the session',
    );
    equal(placedCount(), 0, 'deleting the active surface falls back to the seeded canvas');
    equal(sessionActive(), '', 'the session has no active surface after the delete');
    ok(
      (document.querySelector('[data-library-active]')?.textContent ?? '').includes('none'),
      'deleting the active entry clears the active pointer',
    );
    throwsCode(
      () => findLibrarySurface(window.localStorage, 'beta-board'),
      'LIBRARY_NOT_FOUND',
      'deleting the active surface removes its library entry from storage',
    );
    equal(
      readSurfaceLibrary(window.localStorage).entries.length,
      entriesBeforeDelete - 1,
      'deleting the active surface drops one library entry',
    );
    equal(
      readSurfaceLibrary(window.localStorage).entries.some((entry) => entry.id === 'beta-board'),
      false,
      'the deleted active entry is absent from stored library entries',
    );

    // Delete non-active Alpha: storage removal is verified explicitly too.
    const entriesBeforeNonActiveDelete = readSurfaceLibrary(window.localStorage).entries.length;
    flushSync(() => click('[data-library-delete="alpha-board"]'));
    equal(
      document.querySelector('[data-surface-session-open="library:alpha-board"]'),
      null,
      'deleting the non-active surface removes it from the session',
    );
    throwsCode(
      () => findLibrarySurface(window.localStorage, 'alpha-board'),
      'LIBRARY_NOT_FOUND',
      'deleting the non-active surface removes its library entry from storage',
    );
    equal(
      readSurfaceLibrary(window.localStorage).entries.length,
      entriesBeforeNonActiveDelete - 1,
      'deleting the non-active surface drops one library entry',
    );

    flushSync(() => root.unmount());
    container.remove();
    window.localStorage.clear();
    logs.push('session/dom: switch retention, DesignIR edit isolation, save, rename/delete storage assertions');
  });

  // ── DOM: dirty seeded draft snapshot + session duplicate + orphan fallback ─
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    const { createElement } = await import('react');
    const { SurfaceBuilder } = await import('../components/SurfaceBuilder');

    const storage = window.localStorage;
    const saved = saveSurfaceToLibrary(storage, 'Alpha Board', boardModel(), '2026-12-16T02:00:00.000Z');
    // Leave the library without an active pointer so the builder starts on the
    // seeded canvas, then opening Alpha snapshots the dirty seed as a draft.
    const library = readSurfaceLibrary(storage);
    writeSurfaceLibrary(storage, { ...library, activeId: null });

    const tick = async () => {
      for (let i = 0; i < 3; i += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    };
    const click = (selector: string) => {
      const node = document.querySelector(selector) as HTMLElement | null;
      ok(node !== null, `expected ${selector} to exist`);
      node!.click();
    };
    const placedCount = () => document.querySelectorAll('[data-placed-role]').length;
    const status = () => document.querySelector('[data-library-status]')?.textContent ?? '';
    const sessionActive = () =>
      document
        .querySelector('[data-surface-session-active="true"]')
        ?.getAttribute('data-surface-session-open') ?? '';

    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container as unknown as Element);
    flushSync(() => root.render(createElement(SurfaceBuilder, {})));
    await tick();

    // Seeded canvas: place one relic, then open Alpha Board.
    flushSync(() => click('[data-builder-region="main"]'));
    flushSync(() => click('[data-palette-entry="relic-wr-reducer-board"]'));
    equal(placedCount(), 1, 'the seeded canvas has the user placement');
    flushSync(() => click('[data-library-open="alpha-board"]'));
    await tick();
    equal(placedCount(), 1, 'Alpha Board restores its saved one placement');
    equal(sessionActive(), 'library:alpha-board', 'Alpha Board is active');
    const draftButton = document.querySelector('[data-surface-session-kind="draft"]') as HTMLElement | null;
    ok(draftButton !== null, 'the dirty seeded canvas is snapshotted as a session draft');
    const draftKey = draftButton!.getAttribute('data-surface-session-open') ?? '';
    ok(draftKey.startsWith('draft:'), 'the snapshot uses a draft session key');
    ok((draftButton!.textContent ?? '').includes('unsaved'), 'the snapshot is marked unsaved');
    flushSync(() => draftButton!.click());
    await tick();
    equal(placedCount(), 1, 'switching to the snapshot restores the seeded canvas placement');
    equal(sessionActive(), draftKey, 'the draft snapshot is active');

    // Session duplicate: storage bytes stay untouched, original stays isolated.
    const beforeDuplicate = storage.getItem(SURFACE_LIBRARY_STORAGE_KEY);
    flushSync(() => click('[data-surface-session-duplicate]'));
    ok(status().includes('Duplicated "Canvas draft" in the session as "Canvas draft copy"'), 'duplicate reports the new session name');
    equal(
      storage.getItem(SURFACE_LIBRARY_STORAGE_KEY),
      beforeDuplicate,
      'session duplicate performs no storage write',
    );
    const draftButtons = Array.from(document.querySelectorAll('[data-surface-session-kind="draft"]'));
    equal(draftButtons.length, 2, 'the duplicate adds a second draft surface');
    const copyButton = draftButtons.find(
      (node) => node.getAttribute('data-surface-session-open') !== draftKey,
    ) as HTMLElement | undefined;
    ok(copyButton !== undefined, 'the copy has its own session key');
    flushSync(() => copyButton!.click());
    await tick();
    equal(sessionActive(), copyButton!.getAttribute('data-surface-session-open'), 'the copy can be switched to');
    flushSync(() => click('[data-palette-entry="relic-gestalt-pressure-tables"]'));
    equal(placedCount(), 2, 'the copy can be edited independently');
    flushSync(() => click(`[data-surface-session-open="${draftKey}"]`));
    await tick();
    equal(placedCount(), 1, 'the original draft is untouched by editing the copy');

    // Open Alpha again, delete it from storage behind the UI, then Save changes
    // refuses and falls back to the seeded canvas with the ruled message.
    flushSync(() => click('[data-library-open="alpha-board"]'));
    await tick();
    equal(sessionActive(), 'library:alpha-board', 'Alpha is active before the orphan check');
    deleteLibrarySurface(storage, saved.entry.id);
    flushSync(() => click('[data-library-save-edits]'));
    await new Promise<void>((resolve) => setTimeout(resolve, 50));
    equal(status(), 'The active surface has been deleted from the library.', 'orphan save shows the ruled message');
    equal(placedCount(), 0, 'orphan save falls back to the seeded canvas');
    equal(sessionActive(), '', 'the deleted orphan is not active');
    equal(
      document.querySelector('[data-surface-session-open="library:alpha-board"]'),
      null,
      'the deleted orphan is removed from the session',
    );

    flushSync(() => root.unmount());
    container.remove();
    window.localStorage.clear();
    logs.push('session/dom: seeded draft snapshot, session duplicate, orphan fallback');
  });

  // ── DOM: async Save changes race guards ───────────────────────────────────
  await withDom(async (window) => {
    const document = window.document as unknown as Document;
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');
    const { createElement } = await import('react');
    const { SurfaceBuilder } = await import('../components/SurfaceBuilder');
    const storage = window.localStorage as unknown as BuilderViewSpecStorage;

    const tick = async () => {
      for (let i = 0; i < 3; i += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    };
    const click = (selector: string) => {
      const node = document.querySelector(selector) as HTMLElement | null;
      ok(node !== null, `expected ${selector} to exist`);
      node!.click();
    };
    const placedCount = () => document.querySelectorAll('[data-placed-role]').length;
    const libraryActive = () => document.querySelector('[data-library-active]')?.textContent ?? '';
    const sessionActive = () =>
      document
        .querySelector('[data-surface-session-active="true"]')
        ?.getAttribute('data-surface-session-open') ?? '';
    const sessionDirty = (key: string) =>
      document
        .querySelector(`[data-surface-session-open="${key}"]`)
        ?.getAttribute('data-surface-session-dirty') ?? '';
    const status = () => document.querySelector('[data-library-status]')?.textContent ?? '';
    const setSelect = (selector: string, value: string) => {
      const node = document.querySelector(selector) as HTMLSelectElement | null;
      ok(node !== null, `expected ${selector} to exist`);
      const descriptor = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value');
      descriptor?.set?.call(node, value);
      node!.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
    };
    const connectEdge = (fromRole: string, toRole: string) => {
      flushSync(() => setSelect('[data-wire-from]', fromRole));
      flushSync(() => setSelect('[data-wire-to]', toRole));
      flushSync(() => click('[data-wire-connect]'));
    };
    const edgeIds = () =>
      Array.from(document.querySelectorAll('[data-wire-edge]')).map(
        (node) => node.getAttribute('data-wire-edge') ?? '',
      );

    const makeDeferredTransport = () => {
      let releasePublish: (status: number) => void = () => {};
      let markStarted: () => void = () => {};
      const started = new Promise<void>((resolve) => {
        markStarted = resolve;
      });
      const transport = async () => {
        markStarted();
        return await new Promise<{ status: number }>((resolve) => {
          releasePublish = (status) => resolve({ status });
        });
      };
      return { transport, started, release: (status: number) => releasePublish(status) };
    };

    const makeQueuedDeferredTransport = () => {
      const releases: Array<(status: number) => void> = [];
      const startedPromises: Array<Promise<void>> = [];
      const transport = async () => {
        let markStarted: () => void = () => {};
        const started = new Promise<void>((resolve) => {
          markStarted = resolve;
        });
        startedPromises.push(started);
        markStarted();
        return await new Promise<{ status: number }>((resolve) => {
          releases.push((status) => resolve({ status }));
        });
      };
      return {
        transport,
        started: async (index: number) => {
          await startedPromises[index];
        },
        release: (index: number, status = 200) => releases[index]!(status),
      };
    };

    const clearStorage = () => window.localStorage.clear();
    const seedLibrary = (withBeta: boolean) => {
      clearStorage();
      if (withBeta) {
        saveSurfaceToLibrary(storage, 'Beta Board', draft, '2026-12-16T02:00:00.000Z');
      }
      saveSurfaceToLibrary(storage, 'Alpha Board', draft, '2026-12-16T02:01:00.000Z');
    };

    const renderBuilder = async (transport?: () => Promise<{ status: number }>) => {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container as unknown as Element);
      const props =
        transport === undefined
          ? {}
          : {
              publishService: { baseUrl: 'http://surface.test' },
              publishTransport: transport,
            };
      flushSync(() => root.render(createElement(SurfaceBuilder, props)));
      await tick();
      return { root, container };
    };

    // P1: a dirty seeded canvas screenshotted on leave carries its wiring into the draft.
    {
      clearStorage();
      saveSurfaceToLibrary(storage, 'Alpha Board', boardModel(), '2026-12-16T02:01:00.000Z');
      const library = readSurfaceLibrary(storage);
      writeSurfaceLibrary(storage, { ...library, activeId: null });
      const { root, container } = await renderBuilder();
      flushSync(() => click('[data-builder-region="main"]'));
      flushSync(() => click('[data-palette-entry="relic-wr-reducer-board"]'));
      flushSync(() => click('[data-builder-region="sidebar"]'));
      flushSync(() => click('[data-palette-entry="relic-gestalt-pressure-tables"]'));
      connectEdge('role-relic-wr-reducer-board', 'role-relic-gestalt-pressure-tables');
      const edgeA =
        'edge-role-relic-wr-reducer-board:selection->role-relic-gestalt-pressure-tables:filter';
      equal(edgeIds().join(','), edgeA, 'P1 seeded canvas has its edge');
      flushSync(() => click('[data-library-open="alpha-board"]'));
      await tick();
      equal(edgeIds().length, 0, 'P1 Alpha Board starts with no edges');
      const draftButton = document.querySelector('[data-surface-session-kind="draft"]') as HTMLElement | null;
      ok(draftButton !== null, 'P1 dirty seeded canvas snapshots as a draft');
      flushSync(() => draftButton!.click());
      await tick();
      equal(edgeIds().join(','), edgeA, 'P1 draft snapshot carries the seeded wiring');
      flushSync(() => root.unmount());
      container.remove();
      clearStorage();
    }

    // R1: switching to another library surface during publish keeps that selection.
    {
      seedLibrary(true);
      const delayed = makeDeferredTransport();
      const { root, container } = await renderBuilder(delayed.transport);
      equal(sessionActive(), 'library:alpha-board', 'R1 starts on Alpha Board');
      flushSync(() => click('[data-builder-region="main"]'));
      flushSync(() => click('[data-palette-entry="relic-gestalt-pressure-tables"]'));
      equal(placedCount(), 2, 'R1 Alpha Board has two placements before save');
      equal(sessionDirty('library:alpha-board'), 'true', 'R1 Alpha Board is dirty before save');
      flushSync(() => click('[data-library-save-edits]'));
      await delayed.started;
      flushSync(() => click('[data-library-open="beta-board"]'));
      await tick();
      equal(sessionActive(), 'library:beta-board', 'R1 switch selects Beta while publish is pending');
      equal(placedCount(), 1, 'R1 Beta Board has one placement');
      delayed.release(200);
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
      await tick();
      equal(
        sessionActive(),
        'library:beta-board',
        'R1 completed publish does not move the session back to Alpha',
      );
      ok(libraryActive().includes('beta-board'), 'R1 active library pointer stays on Beta Board');
      ok(!libraryActive().includes('alpha-board'), 'R1 active library pointer is not hijacked to Alpha Board');
      equal(placedCount(), 1, 'R1 Beta Board canvas stays loaded');
      equal(sessionDirty('library:alpha-board'), 'false', 'R1 saved Alpha entry is clean');
      equal(
        placementsOf(findLibrarySurface(storage, 'alpha-board').bundle.designIR.layoutTree),
        2,
        'R1 Alpha Board saved its two placements',
      );
      flushSync(() => root.unmount());
      container.remove();
      clearStorage();
    }

    // R2: switching to a session draft during publish keeps the draft active.
    {
      seedLibrary(false);
      const delayed = makeDeferredTransport();
      const { root, container } = await renderBuilder(delayed.transport);
      equal(sessionActive(), 'library:alpha-board', 'R2 starts on Alpha Board');
      flushSync(() => click('[data-surface-session-duplicate]'));
      const draftButton = document.querySelector('[data-surface-session-kind="draft"]') as HTMLElement | null;
      ok(draftButton !== null, 'R2 has a session draft to switch to');
      const draftKey = draftButton!.getAttribute('data-surface-session-open') ?? '';
      ok(draftKey.length > 0, 'R2 draft has a session key');
      flushSync(() => click('[data-library-save-edits]'));
      await delayed.started;
      flushSync(() => draftButton!.click());
      await tick();
      equal(sessionActive(), draftKey, 'R2 draft becomes active while publish is pending');
      ok(libraryActive().includes('active: none'), 'R2 draft switch clears the active library pointer');
      delayed.release(200);
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
      await tick();
      equal(sessionActive(), draftKey, 'R2 completed publish keeps the draft selected');
      ok(libraryActive().includes('active: none'), 'R2 completed publish does not restore the library pointer');
      flushSync(() => root.unmount());
      container.remove();
      clearStorage();
    }

    // R3: editing the saved surface during publish keeps the newer model and dirty flag.
    {
      seedLibrary(false);
      const delayed = makeDeferredTransport();
      const { root, container } = await renderBuilder(delayed.transport);
      equal(sessionActive(), 'library:alpha-board', 'R3 starts on Alpha Board');
      flushSync(() => click('[data-library-save-edits]'));
      await delayed.started;
      flushSync(() => click('[data-builder-region="main"]'));
      flushSync(() => click('[data-palette-entry="relic-gestalt-pressure-tables"]'));
      equal(placedCount(), 2, 'R3 newer edit adds a second placement during publish');
      equal(sessionDirty('library:alpha-board'), 'true', 'R3 newer edit is dirty');
      delayed.release(200);
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
      await tick();
      equal(placedCount(), 2, 'R3 completed publish keeps the newer model');
      equal(sessionDirty('library:alpha-board'), 'true', 'R3 completed publish keeps the newer edit dirty');
      equal(
        placementsOf(findLibrarySurface(storage, 'alpha-board').bundle.designIR.layoutTree),
        1,
        'R3 completed publish saved only the pre-edit snapshot',
      );
      ok(
        (document.querySelector('[data-library-status]')?.textContent ?? '').startsWith(
          'Saved changes to "Alpha Board"',
        ),
        'R3 save still reports the completed save',
      );
      flushSync(() => root.unmount());
      container.remove();
      clearStorage();
    }

    // R4: an edge added during publish keeps the newer wiring dirty and is not
    // reported saved; a later save after quiescence persists it and clears dirty.
    {
      clearStorage();
      const wiredBase = seedBuilderSurface('draft-alpha');
      const wiredDraft = placeRelic(
        placeRelic(wiredBase, 'relic-wr-reducer-board', 'main', palette),
        'relic-gestalt-pressure-tables',
        'sidebar',
        palette,
      );
      saveSurfaceToLibrary(storage, 'Alpha Board', wiredDraft, '2026-12-16T02:01:00.000Z');
      const delayed = makeQueuedDeferredTransport();
      const { root, container } = await renderBuilder(delayed.transport);
      equal(sessionActive(), 'library:alpha-board', 'R4 starts on Alpha Board');
      equal(sessionDirty('library:alpha-board'), 'false', 'R4 starts clean');
      flushSync(() => click('[data-library-save-edits]'));
      await delayed.started(0);
      connectEdge('role-relic-wr-reducer-board', 'role-relic-gestalt-pressure-tables');
      const edgeA =
        'edge-role-relic-wr-reducer-board:selection->role-relic-gestalt-pressure-tables:filter';
      equal(edgeIds().join(','), edgeA, 'R4 edge is added while publish is in flight');
      equal(sessionDirty('library:alpha-board'), 'true', 'R4 edge during publish marks Alpha dirty');
      delayed.release(0, 200);
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
      await tick();
      equal(edgeIds().join(','), edgeA, 'R4 completed publish keeps the newer edge');
      equal(sessionDirty('library:alpha-board'), 'true', 'R4 completed publish keeps Alpha dirty');
      ok(
        !status().startsWith('Saved changes to'),
        'R4 edge race is not reported as saved changes',
      );
      ok(
        status().includes('newer wiring changes remain unsaved'),
        'R4 edge race status names the unsaved wiring',
      );
      equal(
        findLibrarySurface(storage, 'alpha-board').bundle.edges?.length ?? 0,
        0,
        'R4 first save stored only the pre-edge snapshot',
      );

      flushSync(() => click('[data-library-save-edits]'));
      await delayed.started(1);
      delayed.release(1, 200);
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
      await tick();
      equal(sessionDirty('library:alpha-board'), 'false', 'R4 quiesced save clears Alpha dirty');
      ok(status().startsWith('Saved changes to "Alpha Board"'), 'R4 quiesced save reports saved');
      equal(
        findLibrarySurface(storage, 'alpha-board').bundle.edges?.[0]?.fromPort,
        'selection',
        'R4 quiesced save persists the edge',
      );
      flushSync(() => root.unmount());
      container.remove();
      clearStorage();
    }

    // A1: consecutive saves to the same entry; stale completion is aborted.
    {
      seedLibrary(false);
      const delayed = makeQueuedDeferredTransport();
      const { root, container } = await renderBuilder(delayed.transport);
      flushSync(() => click('[data-builder-region="main"]'));
      flushSync(() => click('[data-palette-entry="relic-gestalt-pressure-tables"]'));
      equal(placedCount(), 2, 'A1 first snapshot has two placements');
      flushSync(() => click('[data-library-save-edits]'));
      await delayed.started(0);
      flushSync(() => click('[data-palette-entry="relic-hierarchy-navigator"]'));
      equal(placedCount(), 3, 'A1 second snapshot has three placements');
      flushSync(() => click('[data-library-save-edits]'));
      await delayed.started(1);

      const statusBeforeStale = status();
      delayed.release(0, 200);
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
      await tick();
      equal(status(), statusBeforeStale, 'A1 stale save does not update status');
      equal(placedCount(), 3, 'A1 stale save keeps the newer model');
      equal(sessionDirty('library:alpha-board'), 'true', 'A1 stale save keeps dirty state');
      equal(
        placementsOf(findLibrarySurface(storage, 'alpha-board').bundle.designIR.layoutTree),
        3,
        'A1 storage holds M2 while the stale save is released',
      );

      delayed.release(1, 200);
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
      await tick();
      ok(status().startsWith('Saved changes to "Alpha Board"'), 'A1 newer save reports completion');
      equal(placedCount(), 3, 'A1 newer save keeps M2');
      equal(sessionDirty('library:alpha-board'), 'false', 'A1 newer save clears dirty state');
      equal(
        placementsOf(findLibrarySurface(storage, 'alpha-board').bundle.designIR.layoutTree),
        3,
        'A1 storage holds M2 after both saves complete',
      );
      flushSync(() => root.unmount());
      container.remove();
      clearStorage();
    }

    // A1b: newer save completes first, then the older stale save resolves.
    {
      seedLibrary(false);
      const delayed = makeQueuedDeferredTransport();
      const { root, container } = await renderBuilder(delayed.transport);
      flushSync(() => click('[data-builder-region="main"]'));
      flushSync(() => click('[data-palette-entry="relic-gestalt-pressure-tables"]'));
      flushSync(() => click('[data-library-save-edits]'));
      await delayed.started(0);
      flushSync(() => click('[data-palette-entry="relic-hierarchy-navigator"]'));
      flushSync(() => click('[data-library-save-edits]'));
      await delayed.started(1);

      delayed.release(1, 200);
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
      await tick();
      const statusAfterNewer = status();
      ok(statusAfterNewer.startsWith('Saved changes to "Alpha Board"'), 'A1b newer-first save reports completion');
      equal(placedCount(), 3, 'A1b newer-first save keeps M2');
      equal(sessionDirty('library:alpha-board'), 'false', 'A1b newer-first save clears dirty state');

      delayed.release(0, 200);
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
      await tick();
      equal(placedCount(), 3, 'A1b late stale save keeps M2');
      equal(sessionDirty('library:alpha-board'), 'false', 'A1b late stale save keeps M2 clean');
      equal(status(), statusAfterNewer, 'A1b late stale save leaves the newer status');
      equal(
        placementsOf(findLibrarySurface(storage, 'alpha-board').bundle.designIR.layoutTree),
        3,
        'A1b storage holds M2 after late stale completion',
      );
      flushSync(() => root.unmount());
      container.remove();
      clearStorage();
    }

    // A1c: per-entry save tokens let saves for different surfaces complete independently.
    {
      seedLibrary(true);
      const delayed = makeQueuedDeferredTransport();
      const { root, container } = await renderBuilder(delayed.transport);
      equal(sessionActive(), 'library:alpha-board', 'A1c starts on Alpha Board');
      flushSync(() => click('[data-builder-region="main"]'));
      flushSync(() => click('[data-palette-entry="relic-gestalt-pressure-tables"]'));
      flushSync(() => click('[data-library-save-edits]'));
      await delayed.started(0);
      flushSync(() => click('[data-library-open="beta-board"]'));
      await tick();
      equal(sessionActive(), 'library:beta-board', 'A1c switched to Beta Board');
      flushSync(() => click('[data-builder-region="main"]'));
      flushSync(() => click('[data-palette-entry="relic-gestalt-pressure-tables"]'));
      equal(sessionDirty('library:beta-board'), 'true', 'A1c Beta edit marks it dirty');
      flushSync(() => click('[data-library-save-edits]'));
      await delayed.started(1);

      delayed.release(0, 200);
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
      await tick();
      equal(sessionDirty('library:alpha-board'), 'false', 'A1c Alpha save completes independently');
      delayed.release(1, 200);
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
      await tick();
      equal(sessionDirty('library:beta-board'), 'false', 'A1c Beta save completes');
      equal(sessionDirty('library:alpha-board'), 'false', 'A1c Alpha stays clean after Beta completes');
      flushSync(() => root.unmount());
      container.remove();
      clearStorage();
    }

    // A2: save completion preserves the non-active surface's dirty flag.
    {
      seedLibrary(true);
      const delayed = makeDeferredTransport();
      const { root, container } = await renderBuilder(delayed.transport);
      equal(sessionActive(), 'library:alpha-board', 'A2 starts on Alpha Board');
      flushSync(() => click('[data-library-open="beta-board"]'));
      await tick();
      equal(sessionActive(), 'library:beta-board', 'A2 switched to Beta Board');
      flushSync(() => click('[data-builder-region="main"]'));
      flushSync(() => click('[data-palette-entry="relic-gestalt-pressure-tables"]'));
      equal(sessionDirty('library:beta-board'), 'true', 'A2 Beta is dirty before leaving');
      flushSync(() => click('[data-surface-session-open="library:alpha-board"]'));
      await tick();
      flushSync(() => click('[data-builder-region="main"]'));
      flushSync(() => click('[data-palette-entry="relic-gestalt-pressure-tables"]'));
      equal(sessionDirty('library:alpha-board'), 'true', 'A2 Alpha is dirty before save');
      flushSync(() => click('[data-library-save-edits]'));
      await delayed.started;
      flushSync(() => click('[data-library-open="beta-board"]'));
      await tick();
      equal(sessionActive(), 'library:beta-board', 'A2 Beta becomes active while Alpha publish is pending');
      delayed.release(200);
      await new Promise<void>((resolve) => setTimeout(resolve, 30));
      await tick();
      equal(sessionActive(), 'library:beta-board', 'A2 Beta stays active after Alpha publish completes');
      equal(sessionDirty('library:beta-board'), 'true', 'A2 Beta keeps its dirty flag after Alpha publish completes');
      equal(sessionDirty('library:alpha-board'), 'false', 'A2 Alpha session entry is clean after its save');
      flushSync(() => click('[data-surface-session-open="library:alpha-board"]'));
      await tick();
      equal(sessionActive(), 'library:alpha-board', 'A2 switched away from Beta');
      equal(sessionDirty('library:beta-board'), 'true', 'A2 Beta dirty flag survives snapshot on leave');
      equal(sessionDirty('library:alpha-board'), 'false', 'A2 Alpha stays clean');
      flushSync(() => root.unmount());
      container.remove();
      clearStorage();
    }

    logs.push('session/dom: delayed Save changes race guards (surface, draft, concurrent edit, edge snapshot)');
  });

  logs.push('surface/session: 4 groups passed');
  return { allPassed: true, logs };
}
