/**
 * Headless browser smoke test for the main Unified Canvas and SurfaceBuilder paths.
 *
 * Serves the production build (`dist`) with `vite preview` on a free localhost port,
 * drives a fresh Chromium context through the two primary user paths, and shuts the
 * preview process tree down on every exit path. Run `bun run build` first.
 *
 * Set SMOKE_CHROMIUM_PATH to use a system browser locally (for example
 * `/usr/bin/chromium`); CI uses the Playwright-bundled Chromium.
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium, type Browser, type Page } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PREVIEW_READY_TIMEOUT_MS = 30_000;
const ACTION_TIMEOUT_MS = 20_000;
const LAZY_BUILDER_TIMEOUT_MS = 30_000;

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close();
        reject(new Error('could not allocate a free localhost port'));
        return;
      }
      const { port } = address;
      server.close((error) => {
        if (error) reject(error);
        else resolve(port);
      });
    });
  });
}

function hasExited(child: ChildProcess): boolean {
  return child.exitCode !== null || child.signalCode !== null;
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
  if (hasExited(child)) return Promise.resolve(true);
  return new Promise((resolve) => {
    let settled = false;
    const finish = (exited: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.off('exit', onExit);
      resolve(exited);
    };
    const onExit = (): void => finish(true);
    const timer = setTimeout(() => finish(false), timeoutMs);
    child.once('exit', onExit);
  });
}

async function stopPreview(child: ChildProcess): Promise<void> {
  if (hasExited(child)) return;
  const pid = child.pid;
  const signalTree = (signal: 'SIGTERM' | 'SIGKILL'): void => {
    if (pid !== undefined) {
      try {
        process.kill(-pid, signal);
        return;
      } catch {
        // Fall through to the direct child handle if the process group is already gone.
      }
    }
    try {
      child.kill(signal);
    } catch {
      // The process may have exited between the check and the signal.
    }
  };

  signalTree('SIGTERM');
  if (await waitForExit(child, 5_000)) return;

  signalTree('SIGKILL');
  if (!(await waitForExit(child, 5_000))) {
    throw new Error('vite preview process tree did not shut down');
  }
}

async function startPreview(): Promise<{ child: ChildProcess; url: string }> {
  const distIndex = path.join(ROOT, 'dist', 'index.html');
  if (!existsSync(distIndex)) {
    throw new Error('dist/index.html is missing; run `bun run build` before `bun run smoke`.');
  }
  const distHtml = readFileSync(distIndex, 'utf8');
  assert(
    !distHtml.includes('cdn.tailwindcss.com'),
    'dist/index.html still references the Tailwind CDN',
  );
  const cssLinkMatch = distHtml.match(/<link[^>]*rel="stylesheet"[^>]*href="([^"]+\.css)"/);
  assert(
    cssLinkMatch !== null && /\/assets\/index-[A-Za-z0-9_-]+\.css$/.test(cssLinkMatch[1]),
    `dist/index.html does not link the hashed built CSS asset: ${String(cssLinkMatch?.[1])}`,
  );
  const distAssets = path.join(ROOT, 'dist', 'assets');
  assert(
    existsSync(distAssets),
    'dist/assets is missing; run `bun run build` before `bun run smoke`.',
  );
  const jsAssets = readdirSync(distAssets).filter((file) => file.endsWith('.js'));
  assert(jsAssets.length > 0, 'no built JS asset found in dist/assets');
  for (const asset of jsAssets) {
    const content = readFileSync(path.join(distAssets, asset), 'utf8');
    assert(
      !content.includes('VITE_SURFACE_SRV_AUTH_TOKEN'),
      `built asset ${asset} references VITE_SURFACE_SRV_AUTH_TOKEN`,
    );
    assert(
      !/Bearer\s+\$\{/.test(content),
      `built asset ${asset} embeds a bearer-token template`,
    );
  }
  const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!existsSync(viteBin)) {
    throw new Error('vite binary is missing; run `bun install --frozen-lockfile` first.');
  }

  const port = await getFreePort();
  const url = `http://127.0.0.1:${port}/`;
  let output = '';
  let spawnError: Error | null = null;
  let exitNote: string | null = null;

  const child = spawn(
    process.execPath,
    [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port) },
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: true,
    },
  );
  const appendOutput = (chunk: Buffer): void => {
    output = (output + chunk.toString()).slice(-4_000);
  };
  child.stdout?.on('data', appendOutput);
  child.stderr?.on('data', appendOutput);
  child.once('error', (error) => {
    spawnError = error;
  });
  child.once('exit', (code, signal) => {
    exitNote = `code=${String(code)} signal=${String(signal)}`;
  });

  const startedAt = Date.now();
  while (Date.now() - startedAt < PREVIEW_READY_TIMEOUT_MS) {
    if (spawnError) {
      throw new Error(`failed to start vite preview: ${spawnError.message}`);
    }
    if (exitNote) {
      throw new Error(`vite preview exited before it was ready (${exitNote}):\n${output.trim()}`);
    }
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_000) });
      if (response.ok) return { child, url };
    } catch {
      // Not ready yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  try {
    await stopPreview(child);
  } catch {
    // Report the readiness failure below; cleanup is best-effort here.
  }
  throw new Error(
    `vite preview did not become ready within ${PREVIEW_READY_TIMEOUT_MS}ms at ${url}:\n${output.trim()}`,
  );
}

function attachErrorCollectors(page: Page, baseUrl: string, errors: string[]): void {
  page.on('pageerror', (error) => {
    errors.push(`pageerror: ${error.message}`);
  });
  page.on('crash', () => {
    errors.push('page crashed');
  });
  page.on('request', (request) => {
    const url = request.url();
    if (url.includes('cdn.tailwindcss.com')) {
      errors.push(`unexpected Tailwind CDN request: ${url}`);
    }
  });
  page.on('requestfailed', (request) => {
    const url = request.url();
    if (url.startsWith(baseUrl)) {
      errors.push(`request failed: ${url} (${request.failure()?.errorText ?? 'unknown'})`);
    }
  });
  page.on('response', (response) => {
    const url = response.url();
    if (url.startsWith(baseUrl) && url.endsWith('.css') && response.status() >= 400) {
      errors.push(`built CSS asset returned HTTP ${response.status()}: ${url}`);
    }
  });
}

function assertNoErrors(label: string, errors: string[]): void {
  if (errors.length > 0) {
    throw new Error(`${label} saw browser errors:\n- ${errors.join('\n- ')}`);
  }
}

async function runFlow(page: Page, baseUrl: string, pageErrors: string[]): Promise<void> {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 });
  const root = page.locator('#root');
  await root.waitFor({ state: 'attached' });
  const rootChildCount = await root.evaluate((element) => element.childElementCount);
  assert(rootChildCount > 0, '#root did not hydrate');
  await page.locator('#btn-surface-projection').waitFor({ state: 'visible' });
  assertNoErrors('boot', pageErrors);
  console.log('  PASS  boot and hydrate app');

  const cssHref = await page.locator('link[rel="stylesheet"]').first().getAttribute('href');
  assert(
    cssHref !== null && /\/assets\/index-[A-Za-z0-9_-]+\.css$/.test(cssHref),
    `page does not link the hashed built CSS asset: ${String(cssHref)}`,
  );
  const cssResponse = await page.request.get(new URL(cssHref, baseUrl).toString());
  assert(
    cssResponse.status() === 200,
    `built CSS asset returned HTTP ${cssResponse.status()}: ${cssHref}`,
  );
  assert(
    (await page.locator('script[src*="cdn.tailwindcss.com"]').count()) === 0,
    'page still includes the Tailwind CDN script',
  );
  const layoutStyles = await page.evaluate(() => {
    const rootElement = document.getElementById('root');
    const bodyStyle = getComputedStyle(document.body);
    return {
      rootDisplay: rootElement ? getComputedStyle(rootElement).display : null,
      bodyOverflow: bodyStyle.overflow,
      bodyUserSelect: bodyStyle.userSelect,
    };
  });
  assert(
    layoutStyles.rootDisplay === 'flex',
    `built Tailwind utility .flex did not apply (#root display=${String(layoutStyles.rootDisplay)})`,
  );
  assert(
    layoutStyles.bodyOverflow === 'hidden',
    `built Tailwind utility .overflow-hidden did not apply (body overflow=${layoutStyles.bodyOverflow})`,
  );
  assert(
    layoutStyles.bodyUserSelect === 'none',
    `built Tailwind utility .select-none did not apply (body user-select=${layoutStyles.bodyUserSelect})`,
  );
  assertNoErrors('build-time Tailwind', pageErrors);
  console.log('  PASS  build-time Tailwind stylesheet loaded, utilities apply, no CDN');

  await page.locator('#btn-surface-projection').click();
  await page.locator('#tab-unified-toolspace').waitFor({ state: 'visible' });
  assertNoErrors('enter Surface UI', pageErrors);
  console.log('  PASS  enter Surface UI');

  await page.locator('#tab-unified-toolspace').click();
  await page.getByText('Unified Canvas Engine', { exact: true }).first().waitFor({ state: 'visible' });
  assertNoErrors('Unified Canvas', pageErrors);
  console.log('  PASS  open Unified Canvas');

  await page.locator('#tab-canvas2d-guards').click();
  const guardSurface = page.locator('[data-canvas2d-guard-surface="true"]');
  await guardSurface.waitFor({ state: 'visible' });
  await guardSurface
    .and(
      page.locator(
        '[data-governance-state="ready"][data-status="ready"][data-guard-outcome="pass"]',
      ),
    )
    .waitFor({ state: 'visible' });
  const digest = await guardSurface.getAttribute('data-digest');
  assert(
    digest !== null && /^sha256:[0-9a-f]{64}$/.test(digest),
    `guard surface digest is not a real sha256 digest: ${String(digest)}`,
  );
  assert(
    digest !== 'sha256:0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    'guard surface still exposes the old demo digest',
  );
  assert(
    (await guardSurface.getAttribute('data-path')) === 'Local Session/Documents',
    `unexpected guard read-set path: ${String(await guardSurface.getAttribute('data-path'))}`,
  );
  assert(
    (await guardSurface.getAttribute('data-guard-id')) === 'canvas2d.nodes-read',
    'guard surface does not name the slots guard',
  );
  const provenanceText = await guardSurface
    .locator('[data-governance-provenance="true"]')
    .textContent();
  assert(
    provenanceText?.includes('governance read-set') ?? false,
    `guard surface does not show governance provenance: ${String(provenanceText)}`,
  );
  assert(
    (await guardSurface.getByText('demo read-set').count()) === 0,
    'guard surface still claims a demo read-set',
  );
  const summaryText = await guardSurface.locator('[data-governance-summary="true"]').textContent();
  assert(
    summaryText?.includes('Local Session/Documents') && summaryText?.includes('guard:target_exists passed'),
    `guard surface summary does not show real path/guard pass: ${String(summaryText)}`,
  );

  const assertCanvas2dSlot = async (slotId: 'nodes' | 'edges'): Promise<void> => {
    const filledSlot = guardSurface.locator(
      `[data-slot="${slotId}"][data-status="filled"][data-envelope="demo"]`,
    );
    await filledSlot.waitFor({ state: 'visible' });
    assert(
      (await filledSlot.locator('[data-occupant]').count()) >= 1,
      `${slotId} slot rendered no occupant`,
    );
    const wired = filledSlot.locator(
      '[data-renderer-wired="true"][data-renderer-mount="diagram-surface-canvas2d"][data-renderer-kind="canvas2d"]',
    );
    await wired.waitFor({ state: 'visible' });
    const slotCanvas = wired.locator('canvas');
    await slotCanvas.waitFor({ state: 'attached' });
    assert((await slotCanvas.count()) === 1, `${slotId} slot did not mount exactly one canvas`);
    const canvasSize = await slotCanvas.evaluate((element) => {
      const node = element as HTMLCanvasElement;
      return { width: node.width, height: node.height };
    });
    assert(
      canvasSize.width > 0 && canvasSize.height > 0,
      `${slotId} canvas has an empty backing store (${canvasSize.width}x${canvasSize.height})`,
    );
  };

  await assertCanvas2dSlot('nodes');
  await assertCanvas2dSlot('edges');
  assertNoErrors('Canvas2d + Slot Guards', pageErrors);
  console.log('  PASS  Canvas2d + Slot Guards uses real governance read-set and mounts both canvases');

  await page.getByRole('button', { name: /ViewSpec Switchboard/i }).first().click();
  await page.locator('[data-surface-builder]').waitFor({
    state: 'visible',
    timeout: LAZY_BUILDER_TIMEOUT_MS,
  });
  assert(
    (await page.locator('[data-surface-builder-loading]').count()) === 0,
    'SurfaceBuilder loading marker is still visible after lazy load',
  );
  await page.locator('[data-builder-palette]').waitFor({ state: 'visible' });
  const paletteEntries = page.locator('[data-builder-palette] [data-palette-entry]');
  assert((await paletteEntries.count()) > 0, 'SurfaceBuilder palette has no entries');
  const regions = page.locator('[data-builder-regions] [data-builder-region]');
  await regions.first().waitFor({ state: 'visible' });
  assert((await regions.count()) > 0, 'SurfaceBuilder has no regions');
  assertNoErrors('SurfaceBuilder lazy load', pageErrors);
  console.log('  PASS  lazy-load SurfaceBuilder with palette and regions');

  const mainRegion = page.locator('[data-builder-region="main"]');
  await mainRegion.waitFor({ state: 'visible' });
  await mainRegion.locator('strong').click();
  await page.locator('[data-builder-region="main"][data-active="true"]').waitFor({ state: 'visible' });
  await paletteEntries.first().click();
  await mainRegion.locator('[data-placed-role]').first().waitFor({ state: 'visible' });
  assert(
    (await mainRegion.locator('[data-placed-role]').count()) >= 1,
    'placing a palette relic did not add a placed role',
  );
  assert(
    (await page.locator('[data-builder-error]').count()) === 0,
    'placing a palette relic produced a builder error',
  );
  assertNoErrors('SurfaceBuilder placement', pageErrors);
  console.log('  PASS  select region and place a palette relic');

  // Grid-split rendering: layoutTree splits drive real CSS grid tracks in the
  // builder preview, and clear restores the non-grid fallback.
  const previewGrid = mainRegion.locator('[data-region-grid]');
  const readPreviewGrid = (locator: typeof previewGrid) =>
    locator.evaluate((element) => {
      const gridElement = element as HTMLElement;
      const computed = getComputedStyle(gridElement);
      return {
        inlineDisplay: gridElement.style.display,
        inlineColumns: gridElement.style.gridTemplateColumns,
        inlineRows: gridElement.style.gridTemplateRows,
        inlineGap: gridElement.style.gap,
        computedDisplay: computed.display,
        computedColumns: computed.gridTemplateColumns,
        computedRows: computed.gridTemplateRows,
        placedCells: gridElement.querySelectorAll('[data-placed-role]').length,
      };
    });
  await mainRegion.locator('[data-split-columns]').click();
  await previewGrid.waitFor({ state: 'visible' });
  const columnsPreview = await readPreviewGrid(previewGrid);
  assert(
    columnsPreview.inlineDisplay === 'grid',
    `preview columns split does not set inline display:grid (${columnsPreview.inlineDisplay})`,
  );
  assert(
    columnsPreview.inlineColumns === '0.5fr 0.5fr',
    `preview columns split template is wrong: ${columnsPreview.inlineColumns}`,
  );
  assert(
    columnsPreview.inlineRows === '',
    `preview columns split unexpectedly sets rows: ${columnsPreview.inlineRows}`,
  );
  assert(
    columnsPreview.inlineGap === '8px',
    `preview split gap is wrong: ${columnsPreview.inlineGap}`,
  );
  assert(
    columnsPreview.computedDisplay === 'grid',
    `preview columns split computed display is not grid: ${columnsPreview.computedDisplay}`,
  );
  assert(
    columnsPreview.computedColumns !== 'none' &&
      columnsPreview.computedColumns.trim().split(/\s+/).length === 2,
    `preview columns split computed tracks are wrong: ${columnsPreview.computedColumns}`,
  );
  assert(
    columnsPreview.placedCells >= 1,
    'preview split grid rendered no placed-role cell',
  );

  await mainRegion.locator('[data-split-rows]').click();
  await mainRegion.locator('[data-region-split="rows:0.5/0.5"]').waitFor({ state: 'visible' });
  const rowsPreview = await readPreviewGrid(previewGrid);
  assert(
    rowsPreview.inlineDisplay === 'grid' && rowsPreview.computedDisplay === 'grid',
    `preview rows split is not grid (inline=${rowsPreview.inlineDisplay}, computed=${rowsPreview.computedDisplay})`,
  );
  assert(
    rowsPreview.inlineRows === '0.5fr 0.5fr',
    `preview rows split template is wrong: ${rowsPreview.inlineRows}`,
  );
  assert(
    rowsPreview.inlineColumns === '',
    `preview rows split unexpectedly sets columns: ${rowsPreview.inlineColumns}`,
  );
  assert(
    rowsPreview.computedRows !== 'none' && rowsPreview.computedRows.trim().split(/\s+/).length === 2,
    `preview rows split computed tracks are wrong: ${rowsPreview.computedRows}`,
  );

  await mainRegion.locator('[data-split-clear]').click();
  await mainRegion.locator('[data-region-split="none"]').waitFor({ state: 'visible' });
  assert(
    (await mainRegion.locator('[data-region-grid]').count()) === 0,
    'clear split left a preview grid container behind',
  );
  const clearedPreview = await mainRegion.locator('ul').first().evaluate((element) => {
    const computed = getComputedStyle(element);
    return { display: computed.display, columns: computed.gridTemplateColumns, rows: computed.gridTemplateRows };
  });
  assert(
    clearedPreview.display !== 'grid' &&
      clearedPreview.columns === 'none' &&
      clearedPreview.rows === 'none',
    `clear split did not restore the preview fallback: ${JSON.stringify(clearedPreview)}`,
  );
  assertNoErrors('SurfaceBuilder grid-split preview', pageErrors);
  console.log('  PASS  SurfaceBuilder grid-split preview renders CSS grid tracks and clears to fallback');

  await mainRegion.locator('[data-split-columns]').click();
  await previewGrid.waitFor({ state: 'visible' });

  const persistenceStatus = page.locator('[data-viewspec-status]');
  await page.locator('[data-viewspec-save]').click();
  const savedStatus = persistenceStatus.filter({ hasText: /^Saved / });
  await savedStatus.waitFor({ state: 'visible', timeout: ACTION_TIMEOUT_MS });
  const savedText = (await savedStatus.textContent())?.trim() ?? '';
  const savedMatch = /^Saved (\d+) widget\(s\) and (\d+) node\(s\)/.exec(savedText);
  assert(savedMatch, `unexpected save status: ${savedText}`);
  const savedCounts = { widgets: Number(savedMatch[1]), nodes: Number(savedMatch[2]) };
  await page.locator('[data-mount-status="complete"]').first().waitFor({ state: 'visible' });
  const storedViewSpec = await page.evaluate(() =>
    window.localStorage.getItem('nexus.surface-builder.viewspec.v1'),
  );
  assert(
    storedViewSpec !== null && storedViewSpec.length > 0,
    'saved ViewSpec was not persisted to localStorage',
  );

  await page.locator('[data-viewspec-load]').click();
  const loadedStatus = persistenceStatus.filter({ hasText: /^Loaded saved ViewSpec / });
  await loadedStatus.waitFor({ state: 'visible', timeout: ACTION_TIMEOUT_MS });
  const loadedText = (await loadedStatus.textContent())?.trim() ?? '';
  const loadedMatch =
    /^Loaded saved ViewSpec \((\d+) widget\(s\), (\d+) node\(s\)\)/.exec(loadedText);
  assert(loadedMatch, `unexpected load status: ${loadedText}`);
  assert(
    Number(loadedMatch[1]) === savedCounts.widgets && Number(loadedMatch[2]) === savedCounts.nodes,
    `loaded counts (${loadedMatch[1]} widgets, ${loadedMatch[2]} nodes) do not match saved counts (${savedCounts.widgets} widgets, ${savedCounts.nodes} nodes)`,
  );
  await page.locator('[data-mount-status="complete"]').first().waitFor({ state: 'visible' });
  await previewGrid.waitFor({ state: 'visible' });
  const reloadedColumns = await readPreviewGrid(previewGrid);
  assert(
    reloadedColumns.inlineColumns === '0.5fr 0.5fr',
    `saved ViewSpec load lost the preview split grid: ${reloadedColumns.inlineColumns}`,
  );
  assertNoErrors('ViewSpec save and load', pageErrors);
  console.log('  PASS  save and load browser-local ViewSpec JSON');

  // Mounted full view renders the split tracks as CSS grid through the host layoutModel option.
  await page.locator('[data-mount-view-open]').click();
  const mountedView = page.locator('[data-mount-view]');
  await mountedView.waitFor({ state: 'visible' });
  await page.locator('[data-mount-view-status]').filter({ hasText: /^Mounted / }).waitFor({
    state: 'visible',
    timeout: ACTION_TIMEOUT_MS,
  });
  const mountedRegions = await page.locator('[data-mount-view-container]').evaluate((container) => {
    const result: Record<
      string,
      {
        inlineDisplay: string;
        inlineColumns: string;
        inlineRows: string;
        inlineGap: string;
        computedDisplay: string;
        computedColumns: string;
      } | null
    > = {};
    for (const kind of ['main', 'sidebar', 'header', 'footer', 'overlay']) {
      const element = container.querySelector(`.runtime-region-${kind}`) as HTMLElement | null;
      if (!element) {
        result[kind] = null;
        continue;
      }
      const computed = getComputedStyle(element);
      result[kind] = {
        inlineDisplay: element.style.display,
        inlineColumns: element.style.gridTemplateColumns,
        inlineRows: element.style.gridTemplateRows,
        inlineGap: element.style.gap,
        computedDisplay: computed.display,
        computedColumns: computed.gridTemplateColumns,
      };
    }
    return result;
  });
  for (const kind of ['main', 'sidebar', 'header', 'footer', 'overlay'] as const) {
    assert(mountedRegions[kind] !== null, `mounted full view lost runtime-region-${kind}`);
  }
  assert(
    mountedRegions.main!.inlineDisplay === 'grid' && mountedRegions.main!.computedDisplay === 'grid',
    `mounted split main region is not grid: ${JSON.stringify(mountedRegions.main)}`,
  );
  assert(
    mountedRegions.main!.inlineColumns === '0.5fr 0.5fr',
    `mounted split main region columns are wrong: ${mountedRegions.main!.inlineColumns}`,
  );
  assert(
    mountedRegions.main!.inlineRows === '' && mountedRegions.main!.inlineGap === '8px',
    `mounted split main region has wrong rows/gap: ${JSON.stringify(mountedRegions.main)}`,
  );
  assert(
    mountedRegions.main!.computedColumns !== 'none' &&
      mountedRegions.main!.computedColumns.trim().split(/\s+/).length === 2,
    `mounted split main computed columns are wrong: ${mountedRegions.main!.computedColumns}`,
  );
  assert(
    mountedRegions.sidebar!.inlineDisplay !== 'grid' && mountedRegions.sidebar!.inlineColumns === '',
    `unsplit mounted sidebar unexpectedly became a grid: ${JSON.stringify(mountedRegions.sidebar)}`,
  );
  for (const kind of ['header', 'footer', 'overlay'] as const) {
    assert(
      mountedRegions[kind]!.inlineDisplay !== 'grid' && mountedRegions[kind]!.inlineColumns === '',
      `unsplit mounted ${kind} unexpectedly became a grid`,
    );
  }
  await page.locator('[data-mount-view-exit]').click();
  await mountedView.waitFor({ state: 'detached' });
  assertNoErrors('SurfaceBuilder mounted grid-split view', pageErrors);
  console.log('  PASS  mounted full view renders layoutModel split tracks as CSS grid');

  // Real refusal path: remove README.md from the persisted VFS and reload.
  await page.evaluate(() => {
    const root = {
      name: 'Local Session',
      type: 'folder',
      modified: '2024-05-20T10:00:00Z',
      childrenLoaded: true,
      children: [
        {
          name: 'Documents',
          type: 'folder',
          modified: '2024-05-20T09:00:00Z',
          childrenLoaded: true,
          children: [
            {
              name: 'project-brief.docx',
              type: 'file',
              content: 'Project brief and design specifications for Throttler.',
              modified: '2024-05-19T10:00:00Z',
              size: 14200,
            },
            {
              name: 'quarterly-results.xlsx',
              type: 'file',
              content: 'Q1 and Q2 metrics data.',
              modified: '2024-05-18T14:30:00Z',
              size: 5120,
            },
          ],
        },
      ],
    };
    window.localStorage.setItem('file-explorer-session-fs', JSON.stringify(root));
  });
  await page.reload({ waitUntil: 'domcontentloaded', timeout: 30_000 });
  const reloadedRoot = page.locator('#root');
  await reloadedRoot.waitFor({ state: 'attached' });
  assert(
    (await reloadedRoot.evaluate((element) => element.childElementCount)) > 0,
    '#root did not hydrate after VFS refusal reload',
  );
  await page.locator('#btn-surface-projection').waitFor({ state: 'visible' });
  await page.locator('#btn-surface-projection').click();
  await page.locator('#tab-unified-toolspace').waitFor({ state: 'visible' });
  await page.locator('#tab-unified-toolspace').click();
  await page.getByText('Unified Canvas Engine', { exact: true }).first().waitFor({ state: 'visible' });
  await page.locator('#tab-canvas2d-guards').click();
  const refusedSurface = page.locator('[data-canvas2d-guard-surface="true"]');
  await refusedSurface.waitFor({ state: 'visible' });
  await refusedSurface
    .and(
      page.locator(
        '[data-governance-state="ready"][data-status="refused"][data-guard-outcome="refuse"]',
      ),
    )
    .waitFor({ state: 'visible' });
  const refusedDigest = await refusedSurface.getAttribute('data-digest');
  assert(
    refusedDigest !== null && /^sha256:[0-9a-f]{64}$/.test(refusedDigest),
    `refused guard surface digest is not a real sha256 digest: ${String(refusedDigest)}`,
  );
  assert(
    refusedDigest !== digest,
    'refusal digest did not change after README.md was removed from the VFS',
  );
  assert(
    (await refusedSurface.getAttribute('data-path')) === 'Local Session/Documents',
    'refusal surface lost the real governance path',
  );
  const refusedNodes = refusedSurface.locator(
    '[data-slot="nodes"][data-status="refused"][data-refusal="true"][data-refusal-guard="canvas2d.nodes-read"][data-envelope="demo"]',
  );
  await refusedNodes.waitFor({ state: 'visible' });
  const refusalReason = (await refusedNodes.getAttribute('data-refusal-reason')) ?? '';
  assert(
    refusalReason.includes("Target item 'README.md' does not exist"),
    `refusal did not carry the real Aegis target_exists reason: ${refusalReason}`,
  );
  assert(
    (await refusedNodes.getAttribute('data-stroke-pattern')) === 'double',
    'refusal did not carry the double stroke pattern',
  );
  assert(
    (await refusedNodes.locator('[data-occupant]').count()) === 0,
    'refused nodes slot rendered an occupant',
  );
  assert(
    (await refusedNodes.locator('canvas').count()) === 0,
    'refused nodes slot rendered a canvas',
  );
  const refusedEdges = refusedSurface.locator(
    '[data-slot="edges"][data-status="filled"][data-envelope="demo"]',
  );
  await refusedEdges.waitFor({ state: 'visible' });
  const refusedEdgesCanvas = refusedEdges.locator(
    '[data-renderer-wired="true"][data-renderer-mount="diagram-surface-canvas2d"] canvas',
  );
  await refusedEdgesCanvas.waitFor({ state: 'attached' });
  assert((await refusedEdgesCanvas.count()) === 1, 'edges did not mount exactly one canvas on refusal');
  assertNoErrors('Canvas2d + Slot Guards refusal', pageErrors);
  console.log('  PASS  Canvas2d + Slot Guards refuses nodes with real Aegis reason and mounts edges canvas');

  const finalUrl = new URL(page.url());
  const base = new URL(baseUrl);
  assert(
    finalUrl.origin === base.origin && finalUrl.pathname === base.pathname,
    `unexpected navigation during smoke flow: ${page.url()}`,
  );
  assertNoErrors('final', pageErrors);
  console.log('  PASS  no page errors or navigation crash');
}

async function main(): Promise<void> {
  console.log('[ui-smoke] starting production preview of dist...');
  const preview = await startPreview();
  console.log(`[ui-smoke] preview ready at ${preview.url}`);
  console.log('  PASS  built assets contain no client auth token env reference');

  let browser: Browser | undefined;
  let failure: unknown = null;
  const pageErrors: string[] = [];
  try {
    const executablePath = process.env.SMOKE_CHROMIUM_PATH || undefined;
    if (executablePath) console.log(`[ui-smoke] using browser executable: ${executablePath}`);
    browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {}),
    });
    const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await context.addInitScript(() => {
      try {
        if (!window.sessionStorage.getItem('ui-smoke-cleared')) {
          window.localStorage.clear();
          window.sessionStorage.setItem('ui-smoke-cleared', '1');
        }
      } catch {
        // Storage may be unavailable on an early origin; the fresh context is still clean.
      }
    });
    const page = await context.newPage();
    page.setDefaultTimeout(ACTION_TIMEOUT_MS);
    page.setDefaultNavigationTimeout(30_000);
    attachErrorCollectors(page, preview.url, pageErrors);
    await runFlow(page, preview.url, pageErrors);
    await context.close();
  } catch (error) {
    failure = error;
  } finally {
    if (browser) {
      try {
        await browser.close();
      } catch (error) {
        if (failure === null) failure = error;
        else console.error(`[ui-smoke] browser close error: ${String(error)}`);
      }
    }
    try {
      await stopPreview(preview.child);
    } catch (error) {
      if (failure === null) failure = error;
      else console.error(`[ui-smoke] preview cleanup error: ${String(error)}`);
    }
  }

  if (failure !== null) throw failure;
  console.log('[ui-smoke] all checks passed');
}

void main().catch((error: unknown) => {
  const message = error instanceof Error ? error.stack ?? error.message : String(error);
  console.error(`[ui-smoke] FAILED: ${message}`);
  process.exitCode = 1;
});
