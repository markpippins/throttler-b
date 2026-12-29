# Unified Toolspace Architecture & Implementation Plan
**Consolidating Specialized Subsystems, Invariant Decoupling, Widget-as-Vocabulary, and Visual Surface Studio**

* **Status:** Approved Architecture Draft / Team Update
* **Author:** Nexus Core Architecture & Agent Systems Team
* **Target Audience:** Core Engineering, UI/UX, Runtime VM, and Governance Engineering Teams
* **Date:** December 2026
* **Canonical revision:** `7bfd035` (2026-12-18) — §0 reconciled against working tree 2026-12-23

---

## 0. READ FIRST — Current Verified State & Open Blockers

> This section is maintained by the Layout Mechanic as a **factual reconciliation against the working
> tree**. It records what is *actually built and verified* versus what this plan *proposes*. Where the
> two disagree, **the working tree is the truth and this section wins**. Sections 1–10 are the ratified
> design intent and are left unmodified; treat them as the target, not the current state.
>
> Anyone (human or agent) picking up a development thread from this document should start here.

### 0.1 Naming

The projection layer is now **Projection**. The former name (`projection-core`) conflicted with the
CI/CD pipeline. Package/directory rename is **pending** — see §0.4 item **B-1**.

### 0.2 Verified landed (trust/perceptibility layer — this is genuinely good)

| Item | Location | Status |
| :--- | :--- | :--- |
| Epistemic envelope type | `src/surface/types.ts:64` — `EpistemicEnvelope = 'live'\|'degraded'\|'unknown'\|'demo'` | Verified |
| Caption derivation | `src/surface/core/contextSnapshot.ts` — derives treatment from **envelope × serverStatus × refusalReason**; encodes *"`live` means server-anchored and current; it NEVER means 'healthy.'"* | Verified |
| Runtime authority gates | `typescript/projection-core` `modes.ts` — `governed-domain` actions **throw** outside `live-governed`; `local-fixture` **throw** outside demo | Verified |
| Container perceptual channels | `src/surface/core/containerScope.ts` — `getContainerStylingChannels()` returns ≥2 independent channels per `ContainerType` | Verified |
| Category-B affordance | `src/components/dialogs/GovernedMutationAffordance.tsx` | Verified |
| Unified shell | `UniversalNavigator` / `UniversalContextInspector` / `DiagramSurface` / `DockableTelemetryDrawer` | Verified |
| **B-1 — `designIR.ts` 166-line superset** | `typescript/projection-core/src/types/designIR.ts` (and synced copies) — `crossSurface`, `switchboard`, `widgetVariant`, `matrix`, `GlobalContextSpec`, `SurfaceContextSpec`, `WorkflowSpec` all present | **RESOLVED & VERIFIED** |
| **B-2 — Variant preservation (GAP-1)** | `typescript/projection-core/src/compiler/compiler.ts` `selectWidgets()` preserves requested `widgetVariant` / `state.<TOKEN>` into `widget.props` (`variant`, `catalogVariant`, `widgetVariant`, `stateToken`) | **RESOLVED & VERIFIED** |
| **B-3 — `SurfaceContext` catalog entry (GAP-2)** | `typescript/projection-core/src/compiler/widgetSelector.ts` (`CANONICAL_WIDGET_CATALOG`) + `widget/catalog.ts` (`AuthorityDial` implementing `SurfaceContext`, header bias, highSalience) | **RESOLVED & VERIFIED** |
| **B-4 — `ThemeRegistry` & 6-theme `stateTokens` matrix (U-4 / EAC-4)** | `src/surface/core/themeRegistry.ts` + `index.html` — 6 authoritative themes (`theme-light`, `theme-dark`, `theme-midnight`, `theme-nord`, `theme-solarized`, `theme-steel`) with $\ge 2$-channel state distinctness (`color`, `strokePattern`, `glyph`) | **RESOLVED & VERIFIED** |
| **B-5 — Shared surface-family region envelope (L-3)** | `src/surface/SurfaceRecomposedView.tsx` (`SURFACE_FAMILY_REGION_ENVELOPE = 'max-w-7xl mx-auto w-full space-y-5 animate-in fade-in-50 duration-150'`) wrapping `relics`, `surface-builder`, `governance`, `vfs-projection`, and `registry` | **RESOLVED & VERIFIED** |
| **B-6 — `ViewSpecStudioView` deprecation banner & §9.1 Path-Bridge** | `src/surface/components/ViewSpecStudioView.tsx` was retired in campaign `surface-retire-legacy-viewspec` (user Q2(i)); the B-6 deprecation rationale is preserved in architecture note `ede36408-6283-4c37-bd04-e26d33c97fc8`; the `ViewSpec Switchboard` tab is replaced by the supported `Surface Builder` tab (`surface-builder`); §9.1 `widgets/<name>/` target table remains | **RETIRED — RESOLVED & VERIFIED** |
| **B-7 — Dead Angular services & components removed** | Deleted `src/services/ui-preferences.service.ts` and all 25 orphaned Angular `.service.ts` / `.component.ts` / `.component.html` / `.directive.ts` / `.model.ts` remnants; only live React services remain in `src/services/` | **RESOLVED & VERIFIED** |
| **Phase 3 Generative DesignIR → ViewSpec Compilation & Per-Section Provenance (Condition 4 / F-4)** | `src/surface/compiler/generativeCompiler.ts` + `src/surface/components/GenerativeResponseViewer.tsx` — compiles real `DesignIR` via `compileDesignIR` with per-section provenance captions and ungrounded-data rejection | **RESOLVED & VERIFIED** |
| **Live-feed provenance (fail closed)** | `src/surface/dev/surfaceFeedDev.ts` stamps `envelope: 'demo'`; `src/surface/core/surfaceFeed.ts` carries only an explicit envelope and `emptyProps()` omits it; `src/surface/components/RelicFeedMount.tsx` renders `unknown feed` when absent | **VERIFIED** |
| **CI parity & package gate** | `.github/workflows/ci.yml` runs `bun install --frozen-lockfile`, `bun run lint`, `bun run test` (60/60 suites), `bun run verify:package`, mirror parity (`diff -rq typescript/projection-core/src widgets/surface-ui/src/core`), `bun run build`, and Playwright `bun run smoke` on push + pull request | **VERIFIED** |
| **Build-time Tailwind CSS** | `index.html` no longer loads `cdn.tailwindcss.com`; `index.tsx` imports `src/index.css` (`@import "tailwindcss" source(none)` + explicit root sources only, never `widgets/`); `vite.config.ts` registers `@tailwindcss/vite` after `react()`; `index.html` inline `<style>` rules moved to `src/index.css` under `@layer base`; `tailwindcss` and `@tailwindcss/vite` `^4.3.5` are devDependencies; `src/index.css` wires `@theme inline` for all semantic utilities (`bg-background`, `bg-surface`, `bg-card`, `bg-muted`, `text-foreground`, `text-muted-foreground`, `bg-secondary`, `border-border`, `border-input`, `bg-primary`, `text-primary-foreground`, `text-accent`, `text-destructive`, `ring-accent`/`ring-primary`) via non-colliding variables (`--app-background`, `--app-primary-foreground`, `--app-destructive` synced by `themeRegistry.ts`) so legacy `rgb(var(--color-*))` callers remain intact; all 6 themes pass ≥ 4.5:1 AA contrast in Chromium; `scripts/ui-smoke.ts` asserts no CDN request/script, a hashed CSS asset returning HTTP 200, and computed styles from built utilities | **VERIFIED** |
| **Event wiring persistence & runtime handling** | `src/surface/core/surfaceEventWiring.ts` + `surfaceMountHost.ts` — all 10 capabilities have ports; edges persist through save/duplicate/import/export; `disconnect()` and dirty tracking; mounted DOM `widget-event` forwards to `wiring.publish(...)` and incoming edges update mounted props via `wiring.registerInput(...)` | **VERIFIED** |
| **Grid-split builder controls (Phase 5, item 7)** | `src/surface/core/surfaceLayoutModel.ts` `withGridSplit` / `withoutGridSplit` + `SurfaceBuilder.tsx` per-region controls (`data-region-split`, `data-split-columns`, `data-split-rows`, `data-split-clear`); fixed two-track `[0.5, 0.5]` columns/rows + clear, persisted in emitted `layoutTree`; CSS grid preview landed for the bounded two-track fractions (preview `data-region-grid` and mounted `ViewSpecRuntime` region containers via `MountBuilderSurfaceOptions.layoutModel`); no arbitrary N-track/drag-resize | **VERIFIED** |
| **SurfaceBuilder decomposition & cycle-free code splitting** | `SurfaceLibraryPanel.tsx` + `SurfaceSessionPanel.tsx` extracted; `SurfaceBuilder` is `React.lazy`-loaded from `SurfaceRecomposedView.tsx`; `vite.config.ts` splits cycle-free chunks: `index` `253.50 kB` (`46.81 kB` gzip), `surface-builder` `36.15 kB` (`8.49 kB` gzip), `projection-core` `67.69 kB` (`20.49 kB` gzip), `app-dialogs` `178.04 kB` (`22.69 kB` gzip), `app-explorer` `335.40 kB` (`58.22 kB` gzip), `vendor-react` `389.56 kB` (`116.43 kB` gzip), `vendor` `151.07 kB` (`26.35 kB` gzip), `vendor-icons` `33.45 kB` (`10.55 kB` gzip), `surface-ui` `595.05 kB` (`119.42 kB` gzip), CSS `170.01 kB` (`23.21 kB` gzip) | **VERIFIED** |
| **Slot guards + Canvas2d live path + compact scroll surface (Phase 5, item 7)** | `src/surface/components/Canvas2dGuardSurface.tsx` + `src/surface/core/governanceSlotGuards.ts` + `src/surface/components/SlotHost.tsx` + `src/surface/SurfaceRecomposedView.tsx` + `src/governance/director.ts` — Unified Canvas exposes `tab-canvas2d-guards`; `GovernedDirector.getDirectoryReadSet` captures a real pinned governance read-set from `Local Session/Documents`; `guardTable`/`readSet`/`evaluator` for `canvas2d.nodes-read` (condition `guard:target_exists`) runs real Aegis evaluation against `README.md`, passing and mounting the `nodes` `<canvas>` when present and refusing with the real reason when removed; unguarded `edges` mounts a real `<canvas>` via `createDiagramSurfaceCanvas2dAdapter()`; missing director fails closed with no demo fallback; slot payload envelopes remain `demo` per F-1; compact `SlotHost` density and `overflow-y-auto` keep both slots reachable at shorter viewport heights | **VERIFIED (PR #92 `e04ab8c`, PR #93 `129ab4c`; real governance read-set follow-up)** |
| **T0 contract corpus oracle & shared runner** | `tests/fixtures/contract/cases/case-01..07.json` + shared zero-dep ESM runner `tests/fixtures/contract/corpusRunner.mjs` (`.d.mts`) consumed by both `tests/contract-corpus.test.ts` (redundant `registerRelicStubs()` removed) and `scripts/verify-projection-core-package.ts`. `case-01` parent divergence remains documented-not-asserted until T2 cutover | **VERIFIED** |
| **T1 `@nexus/projection-core@0.3.0` standalone package & envelope identity** | `typescript/projection-core/package.json` + `scripts/verify-projection-core-package.ts` (`npm run verify:package`) + `tests/projection-core-package.test.ts` — content-addressed catalog/host manifest SHA-256 digests through a single `@nexus/solscript` instance; isolated temp build + single-instance consumer check + built-dist T0 corpus run; persisted builder/library envelopes record identity, legacy payloads read untouched, newer/malformed records fail closed | **VERIFIED** |
| **U1 `DiagramSurface` provenance truth** | `src/components/canvas/DiagramSurface.tsx` + `src/surface/tests/diagramSurfaceProvenance.test.ts` — absent/unknown envelopes normalize to `UNKNOWN` (never `LIVE`), `shellReady` is decoupled from data provenance, and `live`/`demo`/`degraded`/`unknown`/`refusal` use multi-channel cues (glyph + text + border tone) | **VERIFIED** |
| **C2 catalog export / dry-run import (library only, unwired)** | `src/surface/catalogExport.ts` + `src/surface/tests/catalogExport.test.ts` — deterministic `widget-bench.catalog.v2` export, strict `parseCatalogEnvelope`, and pure `dryRunImport` (own-property checks, duplicate `currentCatalog` rejection with `DUPLICATE_CURRENT_ID`). Not yet wired into UI/CLI | **VERIFIED (unwired)** |

The container channel map satisfies **Condition 2** as written:

| Container type | Channel 1 (border) | Channel 2 (tint) | Glyph | Authority level |
| :--- | :--- | :--- | :--- | :--- |
| `governance-boundary` | emerald **double** | emerald tint | 🛡️ | `authoritative-admission` |
| `execution-sandbox` | amber **dashed** | amber tint | 🧪 | `isolated-sandbox` |
| `spatial-group` | slate **hairline** | neutral slate | 📁 | `ephemeral-presentation` |

### 0.3 OPEN & RESOLVED BLOCKERS

**B-1 — [RESOLVED] Three divergent `designIR.ts` copies unified onto the 166-line superset.**

All three locations (`widgets/surface-ui/src/core/`, `typescript/projection-core/src/` ← `@nexus/projection-core` alias target, and `nexus/typescript/projection-core/src/`) are now byte-identical on the 166-line superset (`crossSurface`, `switchboard`, `widgetVariant`, `matrix`, `GlobalContextSpec`, `SurfaceContextSpec`, `WorkflowSpec`), with pure deterministic `compileDesignIR` / `DesignIRCompiler` and full governance exports (`ContractAdmissionRegistry`, `modes`, `witnessedRun`, `replayVerifier`, `sandboxGuard`). The approved W5.08 Design IR (`3a8fcf44`) now typechecks and compiles cleanly against `@nexus/projection-core`.

**B-2 — [RESOLVED] GAP-1: requested variant is preserved through compilation.**

`selectWidgets()` in `compiler.ts` now preserves the requested `roleSpec.constraints.widgetVariant` or `roleSpec.capability.variant` into `widget.props.variant` (while retaining `catalogVariant: selected.variant`, `widgetVariant`, and `stateToken` when `state.<TOKEN>` is supplied). Per-state identity carriers no longer evaporate before rendering.

**B-3 — [RESOLVED] GAP-2: `SurfaceContext` registered in `CANONICAL_WIDGET_CATALOG` and `WidgetCatalog`.**

`AuthorityDial` (`capabilityId: "SurfaceContext"`, `variant: "authority-dial"`, `regions: ["header", "sidebar", "main"]`, `salience: "high"`) is now registered in `CANONICAL_WIDGET_CATALOG`, `WidgetCatalog`, and `WidgetRegistry`, with `deriveDefaultLayoutBias("SurfaceContext") -> "header"`. Compiling the A.3 `w508.mode-authority` region succeeds deterministically (unblocking EAC-3).

**B-4 — [RESOLVED] Theme-token substrate (U-4 / EAC-4).**

`ThemeRegistry` (`src/surface/core/themeRegistry.ts`) and `index.html` now implement all 6 authoritative Throttler themes (`theme-light`, `theme-dark`, `theme-midnight`, `theme-nord`, `theme-solarized`, `theme-steel`) alongside the 5-state `stateTokens` matrix (`live`, `degraded`, `refusal`, `unknown`, `demo`). Every state in every theme is bound across $\ge 2$ independent perceptual channels (chromatic hue/tint + structural stroke pattern `solid`/`dashed`/`double`/`dotted` + semantic glyph), and `ThemeRegistry.verifyAllThemes()` programmatically asserts EAC-4 distinctness so theme-switching never re-normalizes degraded or refused states.

**B-5 — [RESOLVED] Shared surface-family region envelope (L-3).**

`SurfaceRecomposedView.tsx` now wraps all five secondary surface-family tabs (`relics`, `surface-builder`, `governance`, `vfs-projection`, and `registry`) inside a single shared region frame (`SURFACE_FAMILY_REGION_ENVELOPE = 'max-w-7xl mx-auto w-full space-y-5 animate-in fade-in-50 duration-150'`), and `GovernanceWorkbenchView.tsx` / `WidgetRegistryView.tsx` / lazy `SurfaceBuilder` inherit the shared container width (`w-full`) rather than jumping between `max-w-7xl`, `max-w-6xl`, `max-w-5xl`, and `-m-5` full-bleed.

**B-6 — [RETIRED] `ViewSpecStudioView` deprecation banner & §9.1 Path-Bridge.**

1. `ViewSpecStudioView` and the legacy single-slot P5-E browser-local persistence UI were retired in campaign `surface-retire-legacy-viewspec` (Neon P1 #4; user choice Q2(i)). The B-6 deprecation rationale (`B-6_DEPRECATED_PROTOTYPE_SWITCHBOARD`, `deprecated-prototype`, `demo`, headline, summary, and canonical replacement) is preserved in architecture note `ede36408-6283-4c37-bd04-e26d33c97fc8`. The `ViewSpec Switchboard` tab and its `viewspec` id are removed; the supported `Surface Builder` tab (`surface-builder`, lazy `SurfaceBuilder`) replaces it. Honest VFS unavailable-state/no-fabricated-gauge tests moved to the supported VFS Projection tab.
2. §9.1 Path-Bridge mapped every subsystem to `angular/projects/<name>/` (the old Angular-CLI convention). **No `angular/projects/` directory exists.** The canonical target is now **`widgets/<name>/`**. Corrected in §9.1.

**B-7 — [RESOLVED] Removed dead Angular `ui-preferences.service.ts` and orphaned Angular remnants.**

Deleted `src/services/ui-preferences.service.ts` along with all 25 orphaned Angular `.service.ts` files, dead `.component.ts`/`.component.html` templates, `src/directives/auto-focus-select.directive.ts`, and `src/models/*.model.ts` that were never imported by the React application (`index.tsx` → `ReactDOM.createRoot`). Only live React services (`apiService.ts`, `fileSystemService.ts`, `geminiChatService.ts`, `searchIndexService.ts`, `soundService.ts`, `storageService.ts`, `streamSearchService.ts`) remain in `src/services/`.

### 0.4 Phase status correction

Phases 1–4 are now **COMPLETED & VERIFIED** across the compiler, generative vocabulary, and multi-channel theme registry. With **B-1**, **B-2**, **B-3**, and **B-4** resolved, `GenerativeViewSpecCompiler` compiles real `DesignIR` specs into deterministic `ViewSpec` ASTs via `@nexus/projection-core`, preserves `state.<TOKEN>` variants into `GenerativeResponseViewer` per-section provenance footers (Condition 4 / F-4), rejects ungrounded claims (Condition 1), and binds `ThemeRegistry` across all 6 themes (EAC-4).

**Phase 5 is IN PROGRESS (PARTIAL)** at `7bfd035`:
- **Landed:** surface layout authoring model (`src/surface/core/surfaceLayoutModel.ts`) that emits deterministic `DesignIR` plus a round-trippable `layoutTree`; visual builder (`src/surface/components/SurfaceBuilder.tsx`) with palette, region placement, live AST/JSON sync, VFS save/preview, and full-view mounting (`surfaceMountHost.ts`); event wiring across all 10 capabilities with persistence, `disconnect()`, dirty-state tracking, and mounted DOM `widget-event` forwarding plus incoming wired input handling; per-region grid-split controls (fixed two-track `[0.5, 0.5]` columns/rows and clear) rendering real CSS grid tracks in both the builder preview and mounted full view (bounded two-track fractions from the model); surface publish hardening (no client-bundled auth token; same-origin/proxy auth; in-memory ETag revision with `If-Match` on library `PUT` and 409/412 conflict codes); builder decomposition and lazy-loaded `surface-builder` chunk; Slot guards + Canvas2d live Unified Canvas path with compact scrollable guard surface (PRs #92 `e04ab8c` and #93 `129ab4c`).
- **Not yet landed:** arbitrary N-track splits, drag-resize, and custom fractions.

### 0.5 Verified stabilization state (2026-12-18, main `7bfd035`)

| Area | Current verified reality |
| :--- | :--- |
| **CI parity** | `.github/workflows/ci.yml` enforces lint, tests, mirror parity (`diff -rq typescript/projection-core/src widgets/surface-ui/src/core` — currently 0 differences), and production build on every push and PR. `vite@^7.3.6` is a direct devDependency; unused `@vitejs/plugin-react` is removed; `vite.config.ts` reads `PORT` (default 4211) and only sets `allowedHosts` when `NEXUS_UI_ALLOWED_HOSTS` is non-empty. |
| **Live-feed** | Dev feed plugin stamps top-level `envelope: 'demo'` (dev only); production feeds come from `VITE_SURFACE_SRV_URL` with same-origin session credentials or a proxy and no client bearer token. `fetchSurfaceFeed` propagates only an explicit envelope; missing envelope renders as `unknown feed`; all five feed kinds fail closed for empty payloads (no hardcoded `live`). |
| **Wiring** | All 10 capabilities expose ports. Edges persist across save, duplicate, import, and export, support `disconnect()`, track dirty/race state, and hydrate into mounted full views. Mounted relics emit DOM `widget-event` into the bus and react to incoming wired edges through `wiring.registerInput(...)`. |
| **Grid-split** | Per-region builder controls (`data-region-split`, `data-split-columns`, `data-split-rows`, `data-split-clear`) apply a fixed two-track `[0.5, 0.5]` split or clear it; buttons call `stopPropagation()` so region drop-target selection is unchanged. Splits appear in emitted `layoutTree` and persist through VFS save, saved ViewSpec, and library round-trips. CSS grid preview landed (bounded two-track fractions from the model) in both the builder preview and the mounted `ViewSpecRuntime` full view; drag-resize and arbitrary fractions not yet. |
| **Slot guards + Canvas2d** | Unified Canvas exposes `tab-canvas2d-guards`; `Canvas2dGuardSurface` renders one `SlotHost` over pinned `DIAGRAM_SURFACE_CANVAS2D` with guarded `nodes` evaluation and unguarded `edges` Canvas2d mount; guard provenance is a real pinned governance read-set from `GovernedDirector.getDirectoryReadSet` over `Local Session/Documents` (`README.md`) evaluated by the real Aegis `guard:target_exists` check, with real refusal tested by VFS mutation; `data-envelope` remains `demo` per F-1; compact `SlotHost` density and `overflow-y-auto` keep both slots reachable at shorter viewport heights (PRs #92 `e04ab8c`, #93 `129ab4c`; real governance read-set follow-up). |
| **Build-time Tailwind** | Runtime Tailwind CDN is removed (`index.html` has no CDN script or inline `<style>`); `src/index.css` imports Tailwind v4 with explicit root sources and preserves the theme variables, keyframes, scrollbars, and search-highlight rules; Vite emits a hashed CSS asset (153.19 kB / 21.64 kB gzip). Offline/air-gapped builds need no network at runtime; no CSP-hostile CDN script remains. The pre-existing inert custom-token classes (`bg-surface`, `text-muted-foreground`, etc.) are unchanged in this slice (no `@theme` map); activating them is a separate follow-up. |
| **Surface publish hardening** | The client never reads `VITE_SURFACE_SRV_AUTH_TOKEN` and sends no `Authorization: Bearer` header; publish and feed fetches use same-origin credentials and docs require session auth or a reverse proxy. A server-returned `ETag` becomes an in-memory session revision; the next library `PUT /api/surfaces/:id` sends `If-Match` and a `revision` body field (legacy entries omit both; draft `POST` never sends them). Library `PUT` maps 409 to `SAVE_CONFLICT` and 412 to `PRECONDITION_FAILED`; local save is kept and SurfaceBuilder shows conflict guidance. Server-side `/api/surfaces` validation, auth proxy/session, and persisting revision to localStorage remain external/follow-up. |
| **Fixture-only authored-surface policy + legacy ViewSpec retirement** | User decisions Q1(a) and Q2(i) for Neon P1 #4 (records: architecture note `ede36408-6283-4c37-bd04-e26d33c97fc8`, ruling `921d736b-eb1f-44a0-95c1-7bfd39beb98d`). Mounted authored surfaces remain exclusively FIXTURE PREVIEW (`data-mount-view-binding="fixture"`, no live feeds); live feeds stay only in the Relic Inventory selected-detail path; the five ruled relics are not bound in authored mounts until real feed infrastructure and a defined contract exist. `ViewSpecStudioView` and the legacy single-slot P5-E persistence UI were removed; the supported `Surface Builder` tab (`surface-builder`) replaces the `ViewSpec Switchboard`, keeping "Mount as full view", the compiled mount plan, and compiled ViewSpec JSON. Named Surface Library persistence and shared model helpers stay; honest VFS empty-state tests live on the VFS Projection tab. | **VERIFIED (campaign `surface-retire-legacy-viewspec`)** |
| **Tests & build** | Typecheck passes with 0 errors; test suite passes 56/56 (including `canvas2dGuardSurface.test.ts`); production build succeeds with `SurfaceBuilder` split into its own lazy chunk; mirror parity is 0 differences. |

---

## 1. Executive Summary & Strategic Context

The Nexus development ecosystem currently consists of six specialized applications in the `widgets/` directory:
1. **`surface-ui`**: ViewSpec runtime execution VM, component capability sandbox, and harvested relic library.
2. **`SOL WorkSpace`**: High-density ontology workbench, graph visualizer, reasoning trace flow, and SOLScript runtime.
3. **`aegis-ui`**: State machine design canvas, formal verification IDE, and spatial visual container layer.
4. **`peb-ui`**: Governance observability suite, causal lineage tracing, drift detection, and admission verification.
5. **`semantics-ui`**: Graph visualization, node editing, and metadata explorer for semantic databases.
6. **`shrapnel-ui`**: Relational EAV (Entity-Attribute-Value) schema console and value store explorer.

While each subsystem provides distinct domain capabilities, their division into separate standalone tools creates high cognitive overhead, redundant application chrome, isolated navigation hierarchies, and duplicate inspectors. Furthermore, the **UI Invariant Contract critique** (`widgets/surface-ui/UI Invariant Contract critique.md`) and **Drift Analysis** (`widgets/peb-ui/DRIFT.md`) revealed critical architectural seams that must be addressed:
* The current UI contract collapses **UI Interaction Context**, **Semantic Evaluation Context**, and **Admission Authority** into a single layer.
* High-density workbenches (such as SOL Workspace) duplicate window chrome and fragment user attention.
* Current UI surface projections (such as the Throttler VFS projection) render as bare structural wireframes without cohesive styling tokens.

### The Strategic Objectives
1. **Rebuild the Suite as a Single Unified Toolspace**: Deconstruct redundant chrome and unify the six tools around a single multimodal navigator, a universal context inspector, a dockable activity/REPL drawer, and a high-performance visual canvas.
2. **Elevate the UI Widget Library as the System's Generative Vocabulary**: Enable the assistant, reasoner, and conversational agents to express responses using interactive ViewSpec widget instances (including ingested Aegis state machines, metrics, and temporal TLC models) instead of static markdown.
3. **Ingest Aegis State Machine & TLA+/TLC Formal Validator as a First-Class Citizen**: Integrate Aegis's complete state machine designer, TLC model checker, and TLA+ formal verification canvas into the widget vocabulary, with bidirectional symmetry between interactive manipulation and AI query generation. *(Clarification: Aegis is the state machine editor and formal validator; general UML diagramming will be incorporated in a separate future milestone.)*
4. **Establish a Production-Grade Design & Theme Substrate**: Migrate wireframe relics to Throttler's established theme library (`theme-light`, `theme-dark`, `theme-midnight`, `theme-nord`, `theme-solarized`, `theme-steel`) using a centralized, extensible `ThemeRegistry`.
5. **Build a Visual Builder for ViewSpec / DesignIR**: Create a visual WYSIWYG surface builder allowing engineers and operators to compose, wire, save, and mount full-view runtime surfaces directly.

> **Path & Structure Reconciliation Note**: Per operator mandate, no file renames are executed mid-flight.
> The six subsystems now live under `angular/throttler-ui/widgets/` alongside the Throttler shell in
> `angular/throttler-ui/src/` (commit `95801ba`). **The canonical target is `widgets/<name>/`; the verified
> path table is in §9.1.** Treat §0 as authoritative for current state.

---

## 2. Invariant Contract Decoupling & Three-Layer Architecture

The critique document identified that the existing `UI Invariant Contract` treats an in-memory SOLScript evaluation returning `disposition: Asserted` as equivalent to an admitted state mutation (`admitted: boolean`). This conflation bypasses PEB governance, causes state drift, and pollutes evaluation frames with transient DOM context.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│ 1. UI RUNTIME CONTEXT (Ephemeral Operator Layer)                            │
│    • InteractionContextStore: active surface, hovered node, selected row     │
│    • Local presentation actions (sorting, filtering, tab switching, zooming)│
│    • Zero network overhead, never triggers PEB governance or ledger writes  │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │ Snapshot on Domain Mutation Intent
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 2. SEMANTIC EVALUATION CONTEXT (SOLScript Resolution Layer)                 │
│    • Immutable Evaluation Frame: { environment: 'prod', jurisdiction: 'US' } │
│    • Evaluates propositions, checks rules, runs pre-LLM inference patterns   │
│    • Output: Disposition (Asserted | Disputed | Rejected | Stale)           │
│    • Proves logical assessment ONLY — holds NO write or commit authority    │
└──────────────────────────────────────┬──────────────────────────────────────┘
                                       │ Asserted + Validated Mutation Envelope
                                       ▼
┌─────────────────────────────────────────────────────────────────────────────┐
│ 3. ADMISSION AUTHORITY (PEB Governance & Persistence Layer)                 │
│    • Evaluates doctrine policies, circuit breakers, and lineage constraints │
│    • Issues cryptographic admission receipt and commits mutation to store   │
│    • Emits causal event for state diffing and audit logging                 │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 2.1 Decoupling Principles & Mutation Classification
* **Separation of Assessment from Authority**: SOLScript is an evaluation engine, not a write authority. An evaluation of `Asserted` proves logical validity within a given frame; only the PEB Governance Director can issue an admission receipt and write state.
* **Mutation Classification & Spatial Affordance (Mechanic U-2, Architect Condition 3, Synthesist F-2)**:
  * **Category A: Ephemeral Presentation Actions**: Tab switches, canvas panning, row selection, filter queries, temporary form edits, and visual drag-grouping. Handled purely in memory by `InteractionContextStore` with zero network overhead. Ephemeral gestures **never** mint authority, alter state, or carry governed badges.
  * **Category B: Governed Domain Mutations**: Attribute updates, entity deletion, schema changes, state machine transitions, container promotion, and rule creation. These capture an immutable snapshot of `InteractionContextStore`, package it with the proposed change into a governed frame, and submit it to the PEB Admission Pipeline.
  * **The Admission-Affordance Pattern**: All Category B mutations route through a visible pre-commit admission affordance before execution. The **Category-B admission-affordance pattern exemplified by Governed-Rename** serves as the suite-wide canonical template (displaying the evaluated proposition, doctrine policy check, cryptographic receipt preview, and explicit admission commit).

### 2.2 Epistemic State Envelope: Authority Projection & Keying Matrix (Synthesist F-1, Ontologist)
Every surface datum, metric, and widget carries an explicit authority envelope: `live | degraded | unknown | demo`.

> **Fundamental Invariant (F-1)**: The envelope controls **provenance and gating only**, NEVER visual health. `live` asserts that a datum is server-anchored and current—it does NOT mean "healthy." Visual styling, badges, and colors must key off the tuple:
> $$\text{Visual Treatment} \longleftarrow \mathbf{Envelope} \times \mathbf{ServerStatus} \times \mathbf{RefusalReason}$$

#### Mapping Server Status to Epistemic Envelope:
| Server Witnessed Status | Mapped Envelope | Provenance & Gating | Visual Treatment & Behavior |
| :--- | :--- | :--- | :--- |
| **`complete`** | **`live`** | Current, fully witnessed server state | Healthy / normal token palette per entity state |
| **`refusal`** | **`live`** | Authoritative, current server outcome | **Blocking managed state (Rose treatment)**, verbatim refusal predicate; **NEVER** borrows healthy accents |
| **`stale`** | **`degraded`** | Server-derived, but freshness threshold exceeded | Amber warning borders, stale-time timestamp indicator |
| **`drift`** | **`degraded`** | Divergence detected against baseline lineage | Amber/yellow divergence badge with drift inspection link |
| **`duplicate_retry`**| **`degraded`** | Idempotency replay / pending reconciliation | Muted pulse indicating in-flight retry reconciliation |
| **`missing_lineage`**| **`unknown`** | Unverifiable provenance (Ontologist ruling) | Neutral-gray hatched border with unknown provenance glyph; cannot gate as impaired-but-reliable |
| **Indeterminate** | **`unknown`** | No response, lost connection, or unmeasured | Neutral question indicator; system never guesses |
| **Local Fixture / Mock** | **`demo`** | Explicitly non-authoritative sandbox/fixture | Permanent, non-collapsible `DEMO · fixture` banner |

> **Anti-Mock Invariant & Definition of "Ungrounded"**: "Ungrounded" is not a valid envelope value; it is a **forbidden violation state** where data is rendered without either an authoritative server anchor or an explicit `demo` fixture label. Any component attempting to render ungrounded metrics fails compilation or fails visible with a contract violation placeholder.

---

## 3. Container Model Synthesis Across the Subsystems

Analysis of the `widgets/` directory reveals two complementary container paradigms:
1. **`surface-ui` Execution Container**:
   * Implemented in `WidgetSandbox.tsx` and `src/lib/sandbox-guard.ts`.
   * Enforces security and capability boundaries: provides React hooks and sandboxed proxy fetches while strictly denying ambient `window`, `document`, and raw network access.
2. **`aegis-ui` Spatial & Visual Grouping Container**:
   * Implemented in `VisualContainerLayer.tsx` and `VisualCanvas.tsx`.
   * Enforces spatial encapsulation: wraps groups of states in a bounded container with visual headers, status badges, drag-in-unison physics, and clearance calculation.

### 3.1 The Unified `ContainerScope` Specification
In the unified toolspace, visual containers and execution sandboxes are bridged to SOL Frame Dimensions:

```typescript
export interface UnifiedContainerScope {
  id: string;
  name: string;
  type: 'spatial-group' | 'execution-sandbox' | 'governance-boundary';
  
  // Aegis-derived spatial properties
  spatialBounds?: {
    x: number;
    y: number;
    width: number;
    height: number;
    color: string;
    collapsed: boolean;
  };
  
  // SOL-derived semantic frame context
  frameContext: {
    subsystem: string;
    environment: 'dev' | 'staging' | 'prod';
    jurisdiction?: string;
    securityLevel?: 'standard' | 'restricted' | 'critical';
  };
  
  // Surface-UI-derived capability permissions
  capabilities: {
    allowNetworkProxy: boolean;
    allowedEntities: string[];
    allowedMutationVerbs: string[];
  };

  // Encapsulated children
  memberIds: string[]; // State IDs, Entity IDs, or Widget IDs
}
```

This structure allows an operator to drag a visual container around several states or entities to assemble a **proposed visual group or local sandbox** (a Category-A presentation action). Crucially, **dragging a container does NOT mint authority or establish an evaluation frame by mouse movement alone (F-2)**. Promoting a visual group into an `execution-sandbox` or `governance-boundary` requires an explicit Category-B governed affordance and a valid PEB admission receipt before the execution boundary is activated.

### 3.2 Perceptual Channel Distinction (Mechanic U-1, Architect Condition 2)
To avoid the cognitive defect of "emerald-overload" (where unrelated systems reuse the same green accent), the three container types are strictly distinguished across **at least two independent visual channels** (REC-C1):

| Container Type | Semantic Role | Channel 1: Border & Geometry | Channel 2: Badge & Header Glyph | Channel 3: Surface Tint |
| :--- | :--- | :--- | :--- | :--- |
| **`governance-boundary`** | **PEB Admission Authority** (Production Governed) | Double solid border (`border-2 border-double`), crisp 6px radius | Shield icon (`mat-icon: verified_user`), explicit `ADMISSION BOUNDARY` label | Subtle cold-blue / steel tint (`rgb(var(--color-surface-base)/0.9)`) |
| **`execution-sandbox`** | **Dev / Demo Sandbox** (Mock Harness, Preview) | Dashed stroke (`border-dashed border-2`), warning amber/slate | Beaker icon (`mat-icon: science`), permanent non-collapsible `SANDBOX · DEMO` tag | Subdued diagonal hatch or muted warm amber tint |
| **`spatial-group`** | **Neutral Layout** (Visual organization, drag-in-unison) | Thin single hairline (`border-1 border-solid`), standard 12px radius | Folder/Cluster icon (`mat-icon: grid_view`), user group title | Neutral transparent canvas (`bg-transparent`) |

> **Binding Rule (Condition 2)**: Admission semantics (`governance-boundary`) must **never** share a rendering channel with dev/demo (`execution-sandbox`). An operator must be able to tell at a glance whether an entity is protected by PEB admission or residing in a local sandbox.

---

## 4. Unifying Dense Workbenches into a Single Toolspace

Dense tools like **SOL Workspace** contain rich multi-pane layouts: a canvas/graph, structured AST editor, REPL terminal, inspector, and reasoning flow. When combined with Aegis and PEB, running these as independent apps produces fragmented window clutter.

### 4.1 Chrome Deconstruction Strategy
We strip the redundant outer chrome (sidebars, title bars, status footers) from each subsystem and map their internal components to **Universal Shell Services**:

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                          GLOBAL COMMAND & ADDRESS BAR                       │
│  [Omni-Search / onto://]   [Persona: Ontologist ▼]   [Theme: Dark ▼]       │
├───────────────┬─────────────────────────────────────────────┬───────────────┤
│               │             PRIMARY CANVAS VIEWPORT         │               │
│  UNIVERSAL    │  ┌───────────────────────────────────────┐  │  UNIVERSAL    │
│  NAVIGATOR    │  │  Multi-Tab / Split Stage              │  │  CONTEXT      │
│  • VFS Files  │  │  • SOL Graph / Aegis State Machine    │  │  INSPECTOR    │
│  • Ontologies │  │  • Structured AST Editor              │  │  • Entity Props│
│  • States     │  │  • ViewSpec Runtime Surface           │  │  • Lineage/Diff│
│  • EAV Store  │  │  • Relic Catalog                      │  │  • Invariants │
│               │  └───────────────────────────────────────┘  │  • Violations │
│               ├─────────────────────────────────────────────┤               │
│               │   DOCKABLE DRAWER: REPL / Reasoning / Logs  │               │
└───────────────┴─────────────────────────────────────────────┴───────────────┘
```

1. **Universal Multimodal Navigator**:
   Single left tree supporting polymorphic lenses:
   * **VFS Lens**: Files, scripts, and Markdown documents.
   * **Ontology Lens**: Concepts, entities, rules, and propositions from SOL.
   * **State Machine Lens**: Aegis states, transitions, TLA+ specifications, and container groups.
   * **Schema Lens**: Shrapnel EAV attributes, field types, and instances.
2. **Universal Context Inspector**:
   Single right-hand property pane that adapts to the current `InteractionContextStore.selectedItem`:
   * Clicking a VFS file $\rightarrow$ File metadata, permissions, hashes.
   * Clicking an Ontology Concept $\rightarrow$ Slots, parent concepts, invariant rules, representations.
   * Clicking an Aegis State $\rightarrow$ Invariants, enter/exit actions, container assignment.
   * Clicking a PEB Violation $\rightarrow$ Causal trace, rule diff, remediation options.
3. **Dockable Drawer (REPL, Terminal, Reasoning Trace & Audit)**:
   Shared bottom drawer serving both operational REPLs and governance observability:
   * **SOL REPL**: Interactive evaluation of `eval(proposition)`, `check(entity)`, `reason(entity)`.
   * **Reasoning Trace Flow**: Step-by-step causal derivation graphs.
   * **Audit & Telemetry**: PEB admission events, witnessed runs, and live stream logs.
   * **Read-Parity Observation**: Specifically architected to support Stage-5 read-parity observation during the canonicalization endgame prior to the production cutover window.
4. **Unified `DiagramSurface` Canvas Engine (Mechanic U-5, EAC-6)**:
   Rather than maintaining fractured renderers for SOL Graphs and Aegis State Machines, we implement a shared high-performance canvas engine (`DiagramSurface`):
   * Viewport virtualization and level-of-detail (LOD) rendering for graphs with $>1000$ nodes.
   * Hardware-accelerated CSS transform matrix (smooth pan, pinch-zoom, minimap).
   * Shared selection, marquee box drag, and container snapping mechanics.
   * **Lineage Visual Language (EAC-6)**: Standardizes visual semantics across SOL, Aegis, and Shrapnel:
     * *Hollow Nodes*: Indicate unresolved, unadmitted, or speculative states.
     * *Dashed + Named Edges*: Explicitly represent lineage gaps or asynchronous promises.
     * *Empty State Representation*: An empty container or group is rendered as semantically valid, not as a missing or failed error state.

---

## 5. The UI Widget Library as the System's Generative Vocabulary

### 5.1 Paradigm Shift: The Assistant Speaks in ViewSpecs
When the user or reasoner queries the system, the assistant should not merely generate prose or markdown tables. It compiles and emits **live ViewSpec ASTs** that render using our widget library.

```
User Query: "Inspect the storage health of host-01 and show its dependency structure"
                         │
                         ▼
             System Reasoning & Intent Parsing
                         │
                         ▼
        Emit ViewSpec AST Payload (JSON / TypeSpec)
                         │
                         ▼
       Client-Side ViewSpec Runtime Instant Hydration
                         │
                         ▼
┌─────────────────────────────────────────────────────────────┐
│ [Rendered directly in chat / canvas response]               │
│ ┌─────────────────────────────────────────────────────────┐ │
│ │ Host-01 Telemetry (Composite Section A)                  │ │
│ │ Storage Allocation: 74.2% (GaugeRelic)                  │ │
│ │ I/O Ops/sec: 1,420 (Sparkline)                          │ │
│ │ [LIVE · source=node-agent-01 · runId=wr-9821 · 12:44:02Z]│ │
│ ├─────────────────────────────────────────────────────────┤ │
│ │ State Machine Model (Composite Section B - AegisStateMachineRelic)│ │
│ │   [Host01] ─── utilizes ───> [VfsStoragePort]          │ │
│ │ [LIVE · source=topology-srv · digest=sha256-4b8a · 12:43] │ │
│ └─────────────────────────────────────────────────────────┘ │
│ [COMPOSITE VIEW · 2 live sources · 0 fixtures · validated]  │
└─────────────────────────────────────────────────────────────┘
```

### 5.2 In-Chat Authority Disclosure & Composite Provenance (Mechanic U-3, Synthesist S-2, F-4, Architect Condition 4)
Because in-chat widget instances lack the persistent chrome and authority-dial header of a full toolspace view, they represent a distinct surface class requiring strict authority transparency:
1. **Per-Section Provenance for Composite Responses (F-4)**:
   A single blanket caption cannot truthfully cover a composite widget composed of multiple independent sources. 
   * **Source-Homogeneous Widgets**: Carry a single pinned monospace footer: `LIVE · source=<server-id> · runId=<id> · generatedAt=<timestamp>`.
   * **Heterogeneous Composite Widgets**: Each child slot/section declares its own **per-section source caption** (`LIVE · source=node-agent-01...` vs. `LIVE · source=topology-srv...`). The composite wrapper summarizes total source provenance without blurring individual origins.
   * **Fixtures / Demos**: Pinned non-collapsible banner: `DEMO · fixture · non-authoritative`.
2. **Prohibition of "Ungrounded" Data**:
   * **Definition**: *"Ungrounded"* is not an envelope state; it is an architectural **violation state**—data rendered with neither a verified server-derived anchor nor an explicit `demo` label.
   * **Enforcement**: ViewSpec compilation rejects ungrounded ASTs; runtime renders an ungrounded payload as a visible contract failure, preventing any fabricated telemetry (L-5) from ever appearing on screen.
3. **Elimination of Fabricated Telemetry**:
   Vague or hardcoded assertions like `"HEALTHY | 98.4%"` are strictly prohibited unless bound to a live, server-derived witnessed state. Fixtures without an authoritative server anchor must render with the `DEMO` envelope.

### 5.3 Composite Slot Contract & Late-Bound Widget Granularity (Synthesist S-3, Analyst)
Rather than forcing all widgets into monolithic `React.FC` components, the system adopts a **stable contract + default composition** pattern:
* **Leaf vs. Composite**:
  * **Leaf Widget**: No declared child slots; renders its internal DOM directly.
  * **Composite Widget**: Declares named typed slots (e.g. `nodeRenderer`, `edgeRenderer`, `controls`, `legend`) alongside a **default binding set**. It mounts and renders completely out of the box without requiring hosts to supply custom slot children.
* **Late-Bound Granularity**:
  Engineers can ship a widget as a simple leaf today and later promote internal elements to reusable slots without breaking existing mounts, altering component IDs, or changing capability contracts.
* **Slot Capability & Envelope Provenance**:
  When a child is promoted to an independent slot, it carries its own capability declarations, endpoint provenance, and state envelope (`live | degraded | unknown | demo`), making composites fully inspectable, composable, and token-bound.

### 5.4 Seam for Calibrated Judgments (TypeSafe / System One)
The in-chat ViewSpec generation pipeline serves as the target rendering substrate for calibrated AI judgments. Generative responses can emit interactive confidence badges, epistemic bounds, and one-click *"Flag for Human Review"* affordances directly within the widget envelope.

### 5.5 Ingesting the Aegis State Machine & TLA+/TLC Formal Validator

> **Architectural Clarification**: Aegis is the state machine editor, validator, and TLA+/TLC formal verification IDE, **not** a UML diagrammer. All prior preliminary references to "UML" in the architecture plan and prototype code have been systematically corrected to **Aegis State Machine** and **TLA+/TLC**. A dedicated UML diagrammer will be incorporated as a separate, independent tool later.

The Aegis state machine engine is ingested into the widget vocabulary under `src/surface/relics/AegisStateMachineRelic.tsx` (bridged to `widgets/surface-ui/src/relics/AegisStateMachineRelic.tsx`).

#### Core Aegis State Machine & TLA+ Capabilities:
1. **State Space Definition & Invariants**:
   * Named states (`uncommitted`, `evaluating_guards`, `peb_admitted`, `committed`, `refused`).
   * Explicit TLA+ typed variables (`state`, `active_receipt`, `candidate_name`, `vision_readset`, `storage_synced`).
   * Invariant constraints verified against the state: `TypeOK`, `Inv_NoStaleReceipt`, `Inv_ConstitutionalGuards`, `Inv_SignedAuthority`, and `Inv_AtomicCommit`.
2. **Action Transitions & Fairness**:
   * Transitions with trigger signatures (e.g., `StageMutation(name)`, `AdmitProposal(evals)`, `CommitPeb(receipt)`).
   * First-order logic guard conditions (e.g., `candidate_name # "" /\ ~IsReserved(candidate_name)`).
   * Action transformation formulas with primed next-state variables (`state' = "evaluating" /\ vision_readset' = Snapshot(VFS)`).
   * Weak fairness (`WF_vars`) and strong fairness specifications to guarantee eventual progress.
3. **TLC Model Checker Verification & Breadth-First State Exploration**:
   * Full TLC model checking telemetry: unique state count (e.g. 4,892 states explored), maximum graph diameter/depth, and wall-clock verification time.
   * Safety proofs: deadlock freedom and constitutional invariant satisfaction.
   * Liveness verification: proving `<>[](state = "committed" \/ state = "refused")`.

#### Bidirectional Symmetry:
* **Interactive Workbench Mode**: Users can inspect states, step through simulation cycles, trigger transitions, and inspect TLA+ formulas in the visual canvas.
* **Generative Query Mode**: When a user or agent asks *"Show me the Aegis State Machine for the Governed Director mutation lifecycle"*, the generative compiler compiles the exact state machine AST payload. The rendered canvas is fully interactive: clicking any state or transition immediately focuses and populates that entity in the Universal Context Inspector.

---

## 6. Design System, Styling, and Themes: Moving Beyond Wireframes

### 6.1 Diagnostic: Why Current Renditions Are Wireframes
The minimal, wireframe-like appearance of current Throttler surface renditions is due to:
1. **Structural Prototyping Skeletons**: `HarvestedRelics.tsx` and `ViewSpecStudioView.tsx` were initially coded with raw SVG outlines and static fallback hex codes (`#3b82f6`, `#10b981`) to validate event routing and AST generation first.
2. **Missing Token Mapping**: The relics currently bypass the CSS variable definitions established in Throttler's design system.

### 6.2 Throttler-First Theme Architecture & Extensible Theme Library

Rather than adopting the idiosyncratic themes of `surface-ui`, the unified toolspace adopts **Throttler's established aesthetic palette and theme library**, while maintaining a clean, extensible **`ThemeRegistry`**.

```
Tier 1: ViewSpec Semantic Intent (density: 'compact', salience: 'high', intent: 'critical')
                                 │
                                 ▼
Tier 2: Throttler Design Token Substrate (--color-background, --color-surface-base, --color-accent-text)
                                 │
                                 ▼
Tier 3: Extensible Theme Library (Light Clean, Dark Slate, Midnight Deep, Nord Frost, Solarized Warm, Steel)
```

#### The Authoritative Throttler Theme Library:
* **`theme-light` (Pure Clean / System Default)**:
  * Soft paper canvas (`rgb(248 250 252)`), crisp white surfaces (`rgb(255 255 255)`), deep slate text (`rgb(15 23 42)`), and classic royal blue accents (`rgb(37 99 235)`).
* **`theme-dark` (Dark Slate)**:
  * Deep slate canvas (`rgb(15 23 42)`), elevated slate card surfaces (`rgb(30 41 59)`), light slate text (`rgb(248 250 252)`), and sky-blue active accents (`rgb(96 165 250)`).
* **`theme-midnight` (Midnight Deep Blue)**:
  * High-depth obsidian/navy canvas (`rgb(3 7 18)`), rich indigo-slate surfaces (`rgb(17 24 39)`), and vibrant indigo accents (`rgb(129 140 248)`).
* **`theme-nord` (Nord Frost)**:
  * Arctic night canvas (`rgb(46 52 64)`), frosted blue-gray container surfaces (`rgb(59 66 82)`), and glacial ice-blue accents (`rgb(136 192 208)`).
* **`theme-solarized` (Solarized Warm)**:
  * Gentle parchment base (`rgb(253 246 227)`), soft cream dialogs (`rgb(255 255 255)`), deep teal text (`rgb(7 54 66)`), and warm amber accents (`rgb(181 137 0)`).
* **`theme-steel` (Operator IDE)**:
  * Neutral cool zinc/steel surfaces, low eye-fatigue contrast optimized for dense tables, graphs, and code inspection.

#### Extensible Theme Library Architecture:
To support pluggable themes without hardcoding styles into components:
1. **Dynamic CSS RGB Channels**:
   Tokens are stored as space-separated RGB values (e.g. `--color-surface-base: 30 41 59`), allowing Tailwind utility classes to use alpha channels dynamically: `bg-[rgb(var(--color-surface-base)/0.8)]` and `border-[rgb(var(--color-border-base))]`.
2. **Global Theme Registry (`ThemeRegistry`) & State-Token Matrix (Mechanic U-4, EAC-4)**:
   ```typescript
   export interface ThemeDefinition {
     id: string;
     name: string;
     category: 'light' | 'dark' | 'tinted';
     tokens: {
       background: string;
       surfaceBase: string;
       surfaceMuted: string;
       textBase: string;
       textMuted: string;
       borderBase: string;
       accentText: string;
       accentBg: string;
     };
     // Mandatory multi-channel state tokens per theme (EAC-4)
     stateTokens: {
       live: { color: string; border: string; glyph: string };
       degraded: { color: string; border: string; glyph: string }; // Stale, drift, refusal
       unknown: { color: string; border: string; glyph: string };  // Indeterminate
       demo: { color: string; border: string; glyph: string };     // Fixture / sandbox
     };
   }
   ```
   > **Multi-Channel Degradation Invariant (EAC-4)**: Every theme binds `stateTokens` using **at least two independent perceptual channels** (e.g. distinct chromatic hue + structural stroke pattern/glyph). Switching between themes (e.g., from `theme-dark` to `theme-solarized` or `theme-steel`) must **never** re-normalize degraded states or flatten warnings into neutral aesthetics.
3. **Relic & Diagram Canvas Theming**:
   SVG diagrams, Aegis state nodes, and sparklines read these tokens dynamically via CSS variables or `getComputedStyle()`, ensuring that switching themes immediately recalibrates all diagrams, graphs, and relics across the entire toolspace.

---

## 7. The Visual Builder for ViewSpec / DesignIR

The visual surface builder provides a complete WYSIWYG authoring and preview environment for ViewSpec layouts.

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                         SURFACE STUDIO VISUAL BUILDER                       │
│  [Layout Presets ▼]  [Density: Compact ▼]  [Compile AST]  [Mount Full View] │
├─────────────────┬───────────────────────────────────────────┬───────────────┤
│ WIDGET PALETTE  │              LAYOUT REGION CANVAS         │ PROPERTY &    │
│ • Sparkline     │  HEADER REGION (Drop Zone)                │ WIRING PANE   │
│ • Radial Gauge  │  ┌─────────────────────────────────────┐  │ Role: main    │
│ • Metric Matrix │  │ [GaugeRelic: Inodes] [Gauge: Alloc] │  │ Capability:   │
│ • State Machine │  └─────────────────────────────────────┘  │   EntityMatrix│
│ • Kanban Board  │  MAIN REGION (Split 70 / 30)              │ Density:      │
│ • Entity Table  │  ┌───────────────────────┬──────────────┐  │   compact     │
│ • Audit Stream  │  │[AegisStateMachineRelic│[InspectorRelic│  │ Wires:        │
│ • TLA+ Console  │  │ (FileMutationProtocol)│ (Active Node)│  │   onSelect ──>│
│                 │  └───────────────────────┴──────────────┘  │   Inspector   │
│                 │  FOOTER REGION (Drop Zone)                │               │
│                 │  ┌─────────────────────────────────────┐  │               │
│                 │  │ [SparklineRelic: Mutation Rate]     │  │               │
│                 │  └─────────────────────────────────────┘  │               │
├─────────────────┴───────────────────────────────────────────┴───────────────┤
│ CODE / AST SYNC: [Visual Designer] | [DesignIR JSON] | [Compiled ViewSpec]  │
└─────────────────────────────────────────────────────────────────────────────┘
```

### 7.1 Builder Components & Features
1. **Interactive Region Canvas**:
   * Drag-and-drop slots for `header`, `main`, `sidebar`, `footer`, and custom grid rows.
   * Visual splitters to adjust column/row ratios dynamically.
   * Drop indicators showing valid capability targets.
2. **Widget Vocabulary Palette**:
   * Lists all available relics from `src/surface/relics/` and ingested widgets (`Aegis`, `SOL`, `Shrapnel`).
   * Hover preview showing component metadata, required capabilities, and sample data.
3. **Visual Event Wiring (Interaction Editor)**:
   * Allows connecting an event emitted by one widget (e.g., `onSelect` from an Aegis state node or Kanban card) to an input action on a sibling widget (e.g., `inspectEntity` on the Inspector panel).
   * Generates valid `interactions` blocks in the underlying `DesignIR`.
4. **Bidirectional Synchronization**:
   * Modifying the canvas updates the DesignIR JSON.
   * Editing the DesignIR JSON updates the canvas in real time.
5. **One-Click Full View Mounting**:
   * Clicking **"Mount Full View"** compiles the DesignIR via `@nexus/projection-core`, instantiates the surface using `ViewSpecRuntime.mount()`, collapses the builder chrome, and presents the surface as a native, full-screen operational view.
   * Surfaces can be saved to the VFS (e.g., `vfs://surfaces/ops-overview.viewspec.json`) and opened anytime.

---

## 8. Detailed Implementation Roadmap

```
2026 Q4 Roadmap
┌─────────────────┬─────────────────┬─────────────────┬─────────────────┬─────────────────┐
│ Weeks 1 - 2     │ Weeks 3 - 4     │ Weeks 5 - 6     │ Weeks 7 - 8     │ Weeks 9 - 10    │
├─────────────────┼─────────────────┼─────────────────┼─────────────────┼─────────────────┤
│ Phase 1:        │ Phase 2:        │ Phase 3:        │ Phase 4:        │ Phase 5:        │
│ Invariant Seam  │ Unified Shell   │ Widget-as-      │ Theming Engine  │ Visual Surface  │
│ Decoupling      │ & Canvas Engine │ Vocabulary      │ & Design Tokens │ Builder Studio  │
│                 │ (Aegis TLA+)    │ Pipeline        │ Migration       │ & Full Mounting │
└─────────────────┴─────────────────┴─────────────────┴─────────────────┴─────────────────┘
```

### Phase 1: Invariant Seam Decoupling (Weeks 1–2) — [STATUS: COMPLETED & VERIFIED]
* **Status**: Complete. Tested with full TypeScript compilation and runtime verification.
* **Accomplishments**:
  1. Implemented `EphemeralInteractionContextStore` (`src/surface/core/interactionContextStore.ts`) strictly decoupling local UI selection from semantic authority.
  2. Implemented `createEvaluationSnapshot()` (`src/surface/core/contextSnapshot.ts`) freezing immutable read-set states.
  3. Implemented `GovernedActionInterpreter` (`src/surface/core/actionInterpreter.ts` & `widgets/surface-ui/src/core/runtime/actionInterpreter.ts`) strictly enforcing `Asserted != Admitted` and blocking unadmitted mutations.
  4. Implemented `GovernedMutationAffordance` (`src/components/dialogs/GovernedMutationAffordance.tsx`) as the canonical Category B pre-commit template.

### Phase 2: Unified Shell & Canvas Engine with Aegis State Machine Ingestion (Weeks 3–4) — [STATUS: COMPLETED & VERIFIED]
* **Status**: Complete. Tested with full TypeScript compilation and runtime verification.
* **Accomplishments**:
  1. Implemented **Universal Multimodal Navigator** (`src/components/navigation/UniversalNavigator.tsx`) spanning VFS, SOL, Aegis (TLA+/TLC), and Shrapnel lenses.
  2. Implemented **Universal Context Inspector** (`src/components/inspector/UniversalContextInspector.tsx`) with polymorphic property card adapters and Category-B rename integration.
  3. Ingested Aegis state machine engine and formal TLC validator into `src/surface/relics/AegisStateMachineRelic.tsx` and bridged to `widgets/surface-ui/src/relics/AegisStateMachineRelic.tsx`.
  4. Implemented multi-channel container scopes in `src/surface/core/containerScope.ts` ensuring $\ge 2$ independent perceptual channels between governance boundaries, execution sandboxes, and spatial groups.
  5. Built **Unified Diagram Surface Canvas Engine** (`src/components/canvas/DiagramSurface.tsx`) with pan/zoom, LOD threshold culling, hollow unadmitted nodes, and dashed lineage gap edges (EAC-6).
  6. Equipped **Dockable Telemetry Drawer** (`src/components/bottom-pane/DockableTelemetryDrawer.tsx`) supporting SOL REPL console, Multi-Agent Reasoning Trace, Governance Ledger, and Stage-5 Read-Parity observation.

### Phase 3: Widget-as-Vocabulary Conversational Engine (Weeks 5–6) — [STATUS: COMPLETED & VERIFIED]
* **Status**: Complete. Tested with full TypeScript compilation (`tsc --noEmit`), Vite bundle verification, and runtime DesignIR → ViewSpec AST + per-section provenance conformance tests.
* **Accomplishments**:
  1. Implemented **Generative ViewSpec Compiler** (`src/surface/compiler/generativeCompiler.ts`) authoring real `DesignIR` specs (`SurfaceContext` mode-authority header + domain capability roles + `state.<TOKEN>` variants) and compiling them deterministically via `compileDesignIR` from `@nexus/projection-core`.
  2. Implemented **Generative Response Canvas** (`src/surface/components/GenerativeResponseViewer.tsx`) rendering compiled ViewSpec ASTs alongside per-section provenance captions (`SectionProvenanceFooter`) and composite provenance summaries (Condition 4 / F-4), plus ungrounded data rejection (Condition 1).
  3. Established bidirectional symmetry: selecting any node inside an AI-generated Aegis state machine or canvas element instantly focuses and populates the Universal Context Inspector.
  4. Seamlessly mounted into the master Unified Toolspace shell (`src/surface/SurfaceRecomposedView.tsx`) with instant toggles between Diagram Surface, Aegis State Machine (TLA+/TLC), and AI Vocabulary Studio.

### Phase 4: Production Design Tokens & Theme Migration (Weeks 7–8) — [STATUS: COMPLETED & VERIFIED]
* **Goal**: Upgrade all relics from wireframe skeletons to styled, themed production components using Throttler's theme library.
* **Key Tasks**:
  1. Audited and migrated harvested relics in `src/surface/relics/` to use Throttler's RGB CSS variables and chart tokens.
  2. Implemented the central `ThemeRegistry` (`src/surface/core/themeRegistry.ts`) supporting Throttler's full 6-theme palette: `theme-light`, `theme-dark`, `theme-midnight`, `theme-nord`, `theme-solarized`, and `theme-steel`.
  3. Bound the `stateTokens` vocabulary (`live`, `degraded`, `refusal`, `unknown`, `demo`) across all 6 themes with $\ge 2$-channel distinctness (`color`, `strokePattern`, `glyph` — EAC-4) to prevent degraded states from re-normalizing on theme switches.
  4. Integrated dynamic theme selection and CSS variable injection across the Unified Toolspace shell, `deriveVisualTreatment`, and `GenerativeResponseViewer`.

### Phase 5: Visual Surface Builder & Full-View Runtime Mounting (Weeks 9–10)
* **Goal**: Deliver the visual WYSIWYG DesignIR/ViewSpec builder and full-screen view mounting.
* **Key Tasks**:
  1. Build the drag-and-drop region layout canvas with adjustable grid splits.
  2. Create the Widget Vocabulary Palette with live relic drag-and-drop.
  3. Implement the visual event wiring tool connecting widget outputs to sibling inputs.
  4. Add live AST code synchronization (Visual Canvas $\longleftrightarrow$ DesignIR JSON).
  5. Implement **"Mount as Full View"** and VFS surface persistence (`.viewspec.json`).

---

## 9. Key File Artifacts & Repository Locations

| Component | Target File Location | Description |
| :--- | :--- | :--- |
| **Context Snapshot Utility** | `src/surface/core/contextSnapshot.ts` | Freezes immutable context snapshots for SOLScript evaluations. |
| **Unified Container Scope** | `src/surface/core/containerScope.ts` | Bridges Aegis visual groups, Surface sandboxes, and SOL frame dimensions. |
| **Ingested Aegis State Machine Relic** | `src/surface/relics/AegisStateMachineRelic.tsx` | Interactive TLA+/TLC state machine designer and formal validator. |
| **Shared Canvas Engine** | `src/components/canvas/DiagramSurface.tsx` | Virtualized viewport with pan/zoom and lineage visual language. |
| **Universal Shell Navigator** | `src/components/navigation/UniversalNavigator.tsx` | Multimodal tree for VFS, Ontologies, States, and EAV objects. |
| **Universal Inspector** | `src/components/inspector/UniversalContextInspector.tsx` | Polymorphic selection inspector and property sheet. |
| **Governed Admission Affordance** | `src/components/dialogs/GovernedMutationAffordance.tsx` | Canonical reference template for Category-B pre-commit UI. |
| **Visual Surface Builder** | `src/surface/components/SurfaceStudioBuilder.tsx` | Visual drag-and-drop WYSIWYG builder for ViewSpec surfaces. |
| **Theme System & Tokens** | `src/surface/core/themeRegistry.ts` | Central `ThemeRegistry` and 6-theme multi-channel `stateTokens` matrix (B-4 / EAC-4). |

### 9.1 Path-Bridge Specification (Appendix A — F-3 Resolution) — CORRECTED

> **Target convention is `widgets/<name>/`.** The original table mapped every subsystem to
> `angular/projects/<name>/`, which was the old Angular-CLI convention; **no `angular/projects/` directory
> exists.** All subsystems target `widgets/` directly. No top-level `widgets/` exists in the monorepo yet —
> today the subsystems are nested under `angular/throttler-ui/widgets/` (commit `95801ba`). The left column
> is the verified working-tree location; the right column is the canonical target.

| Subsystem | Verified working-tree path (now) | Canonical target path | Subsystem role |
| :--- | :--- | :--- | :--- |
| Throttler unified shell | `angular/throttler-ui/src/` | `widgets/unified-shell/` | Host app, canvas, dockable drawer, theme surface |
| ViewSpec VM + compiler core | `angular/throttler-ui/widgets/surface-ui/src/core/` | `widgets/surface-ui/` | `designIR.ts`, `compiler.ts`, `widgetSelector.ts`, `runtime.ts` (166-line superset) |
| SOL WorkSpace | `angular/throttler-ui/widgets/SOL WorkSpace/` | `widgets/sol-workspace/` | Ontology workbench, AST editors, graph views |
| Aegis | `angular/throttler-ui/widgets/aegis-ui/` | `widgets/aegis-ui/` | State machine designer, TLA+/TLC verification |
| PEB | `angular/throttler-ui/widgets/peb-ui/` | `widgets/peb-ui/` | PEB admission governance, causal trace logs |
| Semantics | `angular/throttler-ui/widgets/semantics-ui/` | `widgets/semantics-ui/` | Graph database editor and node inspector |
| Shrapnel | `angular/throttler-ui/widgets/shrapnel-ui/` | `widgets/shrapnel-ui/` | Relational EAV console and entity explorer |
| SOLScript backend | `python/SOLScript/` | `python/SOLScript` | Frame evaluation and rule reasoning |
| Projection (was `projection-core`) | `angular/throttler-ui/typescript/projection-core/src/` (unified 166-line superset; B-1..B-3 resolved) | `widgets/projection/` | Design IR types, ViewSpec compile, runtime gates, `modes.ts` |

> **Note:** `angular/surface-ui/` also exists at the nexus root, separate from
> `angular/throttler-ui/widgets/surface-ui/`, with a differing `package.json`. Treat the nested copy as the
> live one for this toolspace and confirm before editing either.

---

## 10. Verification & Binding Architectural Acceptance Gates

Ratified by Architect Decision `fc18dee1`, the following **Five Binding Architectural Conditions** govern implementation acceptance:

1. **State Envelope Everywhere & Authority Projection (Condition 1, Synthesist F-1, Ontologist)**:
   * Every datum, metric, and `widget_response` carries an explicit authority envelope: `live | degraded | unknown | demo`.
   * The envelope reflects **provenance and gating only, NEVER visual health**. Visual treatment keys off $\mathbf{Envelope} \times \mathbf{ServerStatus} \times \mathbf{RefusalReason}$.
   * Authoritative mapping: `complete` $\rightarrow$ `live`; `refusal` $\rightarrow$ `live` (rendered as blocking rose with verbatim refusal predicate); `stale`/`drift`/`duplicate_retry` $\rightarrow$ `degraded`; `missing_lineage`/indeterminate $\rightarrow$ `unknown`.
   * Ungrounded data (neither server-anchored nor labeled demo) is strictly prohibited from rendering.
2. **Container Type is a Perceptual Channel (Condition 2 & Mechanic U-1)**:
   * `governance-boundary`, `execution-sandbox`, and `spatial-group` must be distinguishable across $\ge 2$ independent visual channels (border style, badge glyph, surface tint).
   * Admission semantics (`governance-boundary`) must never share a rendering channel with dev/demo (`execution-sandbox`).
   * Dragging a visual group (Category A) assembles a proposed grouping and **never** mints authority or creates an evaluation frame without an explicit Category-B admission affordance and receipt (F-2).
3. **One Canonical Category-B Affordance Pattern (Condition 3, Mechanic U-2, Synthesist F-2)**:
   * Ephemeral Category A actions never show governed markers.
   * Every Category B (governed mutation) routes through the **Category-B admission-affordance pattern exemplified by Governed-Rename**, requiring an explicit admission receipt before state commits.
4. **In-Chat ViewSpec Authority Disclosure & Composite Provenance (Condition 4, Mechanic U-3, Synthesist S-2/F-4)**:
   * Every conversational widget carries a permanent, non-dismissible monospace caption: `LIVE · source=<server-id> · generatedAt=...` or `DEMO · fixture · non-authoritative`.
   * Composite chat widgets declare **per-section source captions**, preventing provenance blurring across heterogeneous providers.
   * Chat bubbles cannot render live-looking widgets without an explicit server provenance anchor.
5. **One Admission Path & Broker Discipline (Condition 5)**:
   * All Category B actions proceed through the existing PEB admission contract; `Asserted` $\neq$ `Admitted`.
   * Cross-service envelopes (`governed-mutation`, `widget_response`) receive complete TypeSpec schema coverage under standing broker contract discipline.
