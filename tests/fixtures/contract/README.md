# Throttler T0 contract corpus

Portability measurement + contract oracle for Throttler slice T0.

## Source

- Base: Throttler `81302e49fef219ad6b122a6934eef765f49ee119`
- Worktree branch: `feat/throttler-t0-corpus`
- Architect roadmap: Nebula `15bf3efd-2fa8-4c69-a594-52b9b6440ebc`
- Analyst verification record: `794c5182-682a-4f9b-a0a8-42cc261f1378`
- Architect ruling T0/T1 oracle: `d55db2e6-4a00-4af7-9c1e-ee10eecf6d1f`
- Discussion thread: `dd5b5a32-9f20-4db2-8beb-9232a364d6c3`

## What this is

A committed contract corpus: serialized design inputs + expected normalized
outputs, stored as fixtures under `tests/fixtures/contract/cases`. Each case is
run through the public `@nexus/projection-core` entry (`compileDesignIR`,
`compileSurfaceSpec`, `evaluateSlotGuards`) and compared for normalized equality
against the committed expected output — ordered slots and `widget.type`
identities included.

Cases:

| Case | File | Kind |
|------|------|------|
| 01 | `case-01-relic-identity.json` | All five relic IDs placed via `seedBuilderSurface` + `builderToDesignIR` preserve widget type identity through `compileDesignIR` (equality) |
| 02 | `case-02-catalog-surface.json` | `catalogSurface` yields systems/services/servers/deployments under the `ServiceDomainAndRuntimeCatalog` host (equality) |
| 03 | `case-03-flat-legacy-ir.json` | Flat legacy IR compiles with no `composition` key (equality) |
| 04 | `case-04-layout-splits.json` | Layout splits produce region-assigned layout nodes (main/sidebar) (equality) |
| 05 | `case-05-named-events-ports.json` | Named events + ports emit ordered EventRoutes (equality) |
| 06 | `case-06-missing-type-host-refusal.json` | Missing type / unknown host is refused by the compiler (refusal) |
| 07 | `case-07-guard-denial.json` | Guard denial refuses the targeted slot (equality on the evaluation report) |

The suite is registered as `contract-corpus (T0 oracle)` in
`scripts/run-tests.ts` and runs under `bun run test`. It calls
`registerRelicStubs()` (from `src/surface/tests/relicStubs.ts`, the same helper
used by `surfaceBuilderDom.test.ts`).

## Regenerating

`tests/fixtures/contract/gen-fixtures.ts` re-runs each corpus input through the
public projection-core entry and rewrites the committed `expected` outputs:

```
npx tsx tests/fixtures/contract/gen-fixtures.ts
```

Then re-run `bun run test` to confirm the regenerated corpus still passes.

## Known parent divergence (documented, not asserted)

Case 01 documents a known parent divergence: base Throttler `81302e49` (no
`widgetType` pin) compiles the five relic capabilities to
`DataTable/InspectorPanel/DataTable/KanbanBoard/DataTable`. This worktree pins
each placed relic to its relic id via `placeRelic`, so the compiled
`widget.type` identities are the relic ids instead.

Per Analyst record `794c5182-682a-4f9b-a0a8-42cc261f1378` the compiler
divergence is documented-not-committed. It is stored in
`case-01-relic-identity.json` as expected-failure text (`divergence.parentOutput`)
pointing at that record, and is NOT asserted — the suite does not fail on it.

## T2 cutover

At T2 cutover, equality replaces that divergence assertion: the expected output
in case 01 becomes the asserted contract and the documented parent divergence is
retired from the fixture (the suite then asserts the relic-id identities
directly, with no expected-failure carve-out).

## Constraints honored (Architect ruling d55db2e6)

- Authored mounts are fixture-only; no live binding, no retirement, no new
  dependencies.
- Diff kept small and focused: nothing under `widgets/` mirror, catalog UI, or
  `DiagramSurface` is touched. Mirror parity
  `diff -rq typescript/projection-core/src widgets/surface-ui/src/core` stays 0.
