/**
 * B-4 ThemeRegistry (EAC-4) & Phase 3 GenerativeViewSpecCompiler (Condition 4 / F-4)
 * Deterministic Conformance Test Suite
 */

import { readFileSync } from 'node:fs';

import {
  ThemeRegistry,
  globalThemeRegistry,
  AUTHORITATIVE_THEMES,
  CanonicalThemeId,
} from '../core/themeRegistry';
import {
  GenerativeViewSpecCompiler,
  globalGenerativeCompiler,
  formatSectionProvenanceCaption,
} from '../compiler/generativeCompiler';
import { deriveVisualTreatment } from '../core/contextSnapshot';
import { SURFACE_FAMILY_REGION_ENVELOPE } from '../SurfaceRecomposedView';


function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export function runThemeAndGenerativeTests(): { allPassed: boolean; logs: string[] } {
  const logs: string[] = [];

  const expectedThemes: CanonicalThemeId[] = [
    'theme-light',
    'theme-dark',
    'theme-midnight',
    'theme-nord',
    'theme-solarized',
    'theme-steel',
  ];

  // 1. Verify all 6 authoritative Throttler themes are registered
  const registry = new ThemeRegistry('theme-dark');
  const registeredIds = registry.getAllThemes().map((t) => t.id);
  assert(
    registeredIds.length === 6 && expectedThemes.every((id) => registeredIds.includes(id)),
    `Expected all 6 themes (${expectedThemes.join(', ')}), got ${registeredIds.join(', ')}`
  );
  logs.push('✔ Registered all 6 authoritative Throttler themes');

  // 2. Verify >= 2 independent perceptual channels across all 6 themes (EAC-4)
  const audits = globalThemeRegistry.verifyAllThemes();
  assert(audits.length === 6, `Expected 6 theme audits, got ${audits.length}`);
  for (const audit of audits) {
    assert(
      audit.valid && audit.violations.length === 0,
      `Theme ${audit.themeId} failed EAC-4 audit: ${audit.violations.join('; ')}`
    );
    assert(audit.distinctHueCount === 5, `Expected 5 distinct hues in ${audit.themeId}`);
    assert(audit.distinctGlyphCount === 5, `Expected 5 distinct glyphs in ${audit.themeId}`);
    assert(audit.distinctPatternCount >= 4, `Expected >= 4 stroke patterns in ${audit.themeId}`);
  }
  logs.push('✔ Verified EAC-4 >= 2 independent perceptual channels across all 6 themes');

  // 3. Verify theme switching never normalizes degraded or refusal states into live
  for (const themeId of expectedThemes) {
    globalThemeRegistry.setTheme(themeId, false);
    const liveToken = globalThemeRegistry.resolveStateToken('live', 'complete', themeId);
    const degradedToken = globalThemeRegistry.resolveStateToken('degraded', 'stale', themeId);
    const refusalToken = globalThemeRegistry.resolveStateToken('live', 'refusal', themeId);
    const unknownToken = globalThemeRegistry.resolveStateToken('unknown', 'missing_lineage', themeId);
    const demoToken = globalThemeRegistry.resolveStateToken('demo', 'unknown', themeId);

    assert(degradedToken.color !== liveToken.color, `Degraded color matched live in ${themeId}`);
    assert(degradedToken.strokePattern === 'dashed', `Degraded strokePattern must be dashed in ${themeId}`);
    assert(liveToken.strokePattern === 'solid', `Live strokePattern must be solid in ${themeId}`);
    assert(degradedToken.glyph === '⚠️', `Degraded glyph must be ⚠️ in ${themeId}`);
    assert(liveToken.glyph === '🟢', `Live glyph must be 🟢 in ${themeId}`);

    assert(refusalToken.color !== liveToken.color, `Refusal color matched live in ${themeId}`);
    assert(refusalToken.strokePattern === 'double', `Refusal strokePattern must be double in ${themeId}`);
    assert(refusalToken.glyph === '🛑', `Refusal glyph must be 🛑 in ${themeId}`);
    assert(refusalToken.stateToken === 'state.REFUSAL', `Refusal stateToken must be state.REFUSAL`);

    assert(unknownToken.strokePattern === 'dotted', `Unknown strokePattern must be dotted in ${themeId}`);
    assert(unknownToken.glyph === '⚪', `Unknown glyph must be ⚪ in ${themeId}`);

    assert(demoToken.strokePattern === 'dashed', `Demo strokePattern must be dashed in ${themeId}`);
    assert(demoToken.glyph === '🧪', `Demo glyph must be 🧪 in ${themeId}`);

    const staleTreatment = deriveVisualTreatment('degraded', 'stale', undefined, themeId);
    assert(staleTreatment.borderStyle.includes('border-dashed'), `Stale treatment must use dashed border in ${themeId}`);
    const refusalTreatment = deriveVisualTreatment('live', 'refusal', 'Inv_SignedAuthority', themeId);
    assert(refusalTreatment.isBlocking === true, `Refusal treatment must be blocking in ${themeId}`);
    assert(refusalTreatment.borderStyle.includes('border-double'), `Refusal treatment must use double border in ${themeId}`);
  }
  logs.push('✔ Verified degraded, refusal, unknown, and demo states never normalize across theme switches');

  // 4. Verify GenerativeViewSpecCompiler compiles real DesignIR into ViewSpec AST with SurfaceContext & B-2 stateToken
  // Demo compiles keep fixture records provenance-free; explicit live provenance passes through.
  const compiler = new GenerativeViewSpecCompiler();
  const aegisInstance = compiler.compileQuery(
    'Show me the Aegis State Machine for Governed Director',
    {
      envelope: 'demo',
      serverStatus: 'complete',
      themeId: 'theme-solarized',
      sourceServerId: 'real-srv',
      runId: 'real-run',
      digest: 'real-digest',
    }
  );
  assert(aegisInstance.widgetType === 'aegis-state-machine', 'Expected aegis-state-machine widgetType');
  assert(aegisInstance.viewSpecAst.widgets.length === 3, `Expected 3 compiled widgets, got ${aegisInstance.viewSpecAst.widgets.length}`);
  const surfaceCtxWidget = aegisInstance.viewSpecAst.widgets.find(
    (w) => w.widget.contract === 'SurfaceContext'
  );
  assert(surfaceCtxWidget !== undefined, 'Expected SurfaceContext widget in compiled ViewSpec AST');
  assert(
    surfaceCtxWidget.widget.props?.stateToken === 'state.DEMO',
    `Expected state.DEMO on SurfaceContext widget, got ${String(surfaceCtxWidget.widget.props?.stateToken)}`
  );
  assert(aegisInstance.sections.length === 2, 'Expected 2 provenance sections on Aegis response');
  assert(
    aegisInstance.sections.every(
      (s) => s.sourceServerId === undefined && s.runId === undefined && s.digest === undefined
    ),
    'Demo compile drops supplied source/runId/digest from section records'
  );
  assert(
    aegisInstance.sections[0].caption.includes('DEMO · fixture · non-authoritative'),
    'Demo caption is labeled fixture/non-authoritative'
  );

  const liveAegisInstance = compiler.compileQuery(
    'Show me the Aegis State Machine for Governed Director',
    {
      envelope: 'live',
      serverStatus: 'complete',
      themeId: 'theme-solarized',
      sourceServerId: 'real-srv',
      runId: 'real-run',
      digest: 'real-digest',
    }
  );
  assert(liveAegisInstance.envelope === 'live', 'Explicit live envelope passes through');
  assert(liveAegisInstance.sections[0].sourceServerId === 'real-srv', 'Explicit sourceServerId passes through on live');
  assert(liveAegisInstance.sections[0].runId === 'real-run', 'Explicit runId passes through on live');
  assert(liveAegisInstance.sections[0].digest === 'real-digest', 'Explicit digest passes through on live');
  assert(
    liveAegisInstance.sections[0].caption.includes('LIVE · source=real-srv · runId=real-run'),
    'Live caption uses supplied provenance'
  );

  // Default compile (no provenance opts) is honest demo with no fixture anchors.
  const defaultAegis = compiler.compileQuery('Show me the Aegis State Machine for Governed Director', {
    themeId: 'theme-solarized',
  });
  assert(defaultAegis.envelope === 'demo', 'Default compile envelope is demo');
  assert(
    defaultAegis.sections.every((s) => s.sourceServerId === undefined && s.runId === undefined && s.digest === undefined),
    'Default compile invents no source/runId/digest'
  );
  assert(!JSON.stringify(defaultAegis).includes('sha256'), 'Default compile emits no sha256 value');
  assert(!JSON.stringify(defaultAegis).includes('4,892'), 'Default compile claims no explored-state count');
  logs.push('✔ Verified GenerativeViewSpecCompiler Aegis DesignIR -> ViewSpec AST compilation');

  // 5. Verify heterogeneous composite query emits per-section provenance captions & independent stateTokens (F-4)
  const metricsInstance = globalGenerativeCompiler.compileQuery(
    'Inspect storage health gauges and heterogeneous sparkline',
    {
      envelope: 'demo',
      serverStatus: 'complete',
      themeId: 'theme-steel',
      sourceServerId: 'real-srv',
      runId: 'real-run',
      digest: 'real-digest',
    }
  );
  assert(metricsInstance.widgetType === 'metrics-matrix', 'Expected metrics-matrix widgetType');
  assert(metricsInstance.sections.length === 2, 'Expected 2 sections on composite metrics response');
  assert(metricsInstance.sections[0].compiledStateToken === 'state.DEMO', 'Expected Section A state.DEMO');
  assert(metricsInstance.sections[0].caption.includes('DEMO · fixture · non-authoritative'), 'Expected demo caption on Section A');
  assert(metricsInstance.sections[1].compiledStateToken === 'state.DEMO', 'Expected Section B state.DEMO');
  assert(metricsInstance.sections[1].envelope === 'demo', 'Demo metrics sections stay demo even with heterogeneous query');
  assert(
    metricsInstance.sections.every(
      (s) => s.sourceServerId === undefined && s.runId === undefined && s.digest === undefined
    ),
    'Demo metrics sections must not carry supplied source/runId/digest'
  );
  assert(
    metricsInstance.compositeSummary.summaryCaption.includes(
      'COMPOSITE VIEW · 0 live sources · 0 degraded · 2 fixtures · validated'
    ),
    `Unexpected composite summary: ${metricsInstance.compositeSummary.summaryCaption}`
  );
  // With a real source supplied, live/degraded anchors render only supplied values.
  const anchoredCaption = formatSectionProvenanceCaption({
    envelope: 'live',
    serverStatus: 'complete',
    sourceServerId: 'real-srv',
    generatedAt: '2026-10-16T00:00:00Z',
  });
  assert(
    anchoredCaption.includes('LIVE · source=real-srv · anchor=unavailable'),
    `Expected unavailable-anchor live caption, got ${anchoredCaption}`
  );
  const degradedCaption = formatSectionProvenanceCaption({
    envelope: 'degraded',
    serverStatus: 'stale',
    sourceServerId: 'real-srv',
    runId: 'real-run',
    digest: 'real-digest',
    generatedAt: '2026-10-16T00:00:00Z',
  });
  assert(
    degradedCaption.includes('DEGRADED (STALE) · source=real-srv · runId=real-run'),
    `Expected runId to win over digest on degraded caption, got ${degradedCaption}`
  );
  assert(!degradedCaption.includes('digest='), 'runId caption must not also print digest');
  logs.push('✔ Verified heterogeneous composite per-section provenance captions (F-4 / Condition 4)');

  // 6. Verify ungrounded non-demo data without server provenance is deterministically rejected (Condition 1)
  let ungroundedRejected = false;
  try {
    formatSectionProvenanceCaption({
      envelope: 'live',
      serverStatus: 'complete',
      sourceServerId: '',
      generatedAt: '2026-10-16T00:00:00Z',
    });
  } catch (err) {
    ungroundedRejected = String(err).includes('UNGROUNDED_DATA_VIOLATION');
  }
  assert(ungroundedRejected, 'Expected ungrounded live data without sourceServerId to throw UNGROUNDED_DATA_VIOLATION');

  const demoCaption = formatSectionProvenanceCaption({
    envelope: 'demo',
    serverStatus: 'unknown',
    generatedAt: '2026-10-16T00:00:00Z',
  });
  assert(demoCaption.includes('DEMO · fixture · non-authoritative'), 'Demo fixture caption must state DEMO · fixture · non-authoritative');
  logs.push('✔ Verified anti-mock ungrounded data rejection (Condition 1)');

  // 7. Verify B-5 shared surface-family region envelope (B-6 rationale now lives in architecture note ede36408)
  assert(
    SURFACE_FAMILY_REGION_ENVELOPE.includes('max-w-7xl mx-auto w-full'),
    `Expected SURFACE_FAMILY_REGION_ENVELOPE to include 'max-w-7xl mx-auto w-full', got '${SURFACE_FAMILY_REGION_ENVELOPE}'`
  );
  logs.push('✔ Verified B-5 shared surface-family region envelope');

  // 8. Verify build-time Tailwind CSS entry (no runtime CDN, explicit sources, Vite plugin, dev deps)
  const indexHtml = readFileSync(new URL('../../../index.html', import.meta.url), 'utf8');
  const indexTsx = readFileSync(new URL('../../../index.tsx', import.meta.url), 'utf8');
  const indexCss = readFileSync(new URL('../../index.css', import.meta.url), 'utf8');
  const viteConfig = readFileSync(new URL('../../../vite.config.ts', import.meta.url), 'utf8');
  const packageJson = JSON.parse(
    readFileSync(new URL('../../../package.json', import.meta.url), 'utf8')
  ) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  assert(
    !indexHtml.includes('cdn.tailwindcss.com'),
    'index.html must not load the runtime Tailwind CDN'
  );
  assert(
    !indexHtml.includes('<style>'),
    'index.html must not keep the inline style block moved to src/index.css'
  );
  assert(
    indexTsx.includes("import './src/index.css';"),
    'index.tsx must import the Tailwind CSS entry ./src/index.css'
  );
  assert(
    indexCss.includes('@import "tailwindcss" source(none);'),
    'src/index.css must import Tailwind with explicit sources'
  );
  for (const source of ['../index.html', '../index.tsx', '../src']) {
    assert(
      indexCss.includes(`@source "${source}";`),
      `src/index.css must declare @source "${source}";`
    );
  }
  assert(
    !indexCss.includes('@source "../widgets'),
    'src/index.css must not scan the separate widgets/ apps'
  );
  assert(
    indexCss.includes('@theme inline {'),
    'src/index.css must declare @theme inline to wire semantic theme utilities'
  );
  assert(
    !indexCss.match(/@theme inline\s*\{[^}]*var\(--color-background\)/),
    '@theme inline must read --app-background instead of creating a circular --color-background reference'
  );
  for (const token of [
    '--color-background: rgb(var(--app-background));',
    '--color-foreground: rgb(var(--color-text-base));',
    '--color-surface: rgb(var(--color-surface-base));',
    '--color-card: rgb(var(--color-surface-dialog));',
    '--color-muted: rgb(var(--color-surface-muted));',
    '--color-muted-foreground: rgb(var(--color-text-muted));',
    '--color-secondary: rgb(var(--color-surface-hover));',
    '--color-border: rgb(var(--color-border-base));',
    '--color-input: rgb(var(--color-border-input));',
    '--color-primary: rgb(var(--color-accent-text));',
    '--color-primary-foreground: rgb(var(--app-primary-foreground));',
    '--color-accent: rgb(var(--color-accent-text));',
    '--color-destructive: rgb(var(--app-destructive));',
    '--color-ring: rgb(var(--color-accent-text));',
  ]) {
    assert(
      indexCss.includes(token),
      `src/index.css @theme inline must declare ${token}`
    );
  }
  assert(
    viteConfig.includes("from '@tailwindcss/vite'") && viteConfig.includes('tailwindcss()'),
    'vite.config.ts must register the @tailwindcss/vite plugin'
  );
  assert(
    Boolean(packageJson.devDependencies?.tailwindcss) &&
      Boolean(packageJson.devDependencies?.['@tailwindcss/vite']),
    'tailwindcss and @tailwindcss/vite must be devDependencies'
  );
  assert(
    !packageJson.dependencies?.tailwindcss && !packageJson.dependencies?.['@tailwindcss/vite'],
    'tailwindcss and @tailwindcss/vite must not be runtime dependencies'
  );
  logs.push('✔ Verified build-time Tailwind CSS entry, explicit sources, Vite plugin, dev deps, and no runtime CDN');

  return { allPassed: true, logs };
}

// Self-execute when invoked directly via CLI (e.g. `npx tsx src/surface/tests/themeAndGenerative.test.ts`)
const isDirectExecution =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('themeAndGenerative.test.ts');

if (isDirectExecution) {
  const result = runThemeAndGenerativeTests();
  for (const log of result.logs) {
    console.log(log);
  }
  if (!result.allPassed) {
    process.exit(1);
  }
}

