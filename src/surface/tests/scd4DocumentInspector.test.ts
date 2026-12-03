/**
 * Scd4DocumentInspector conformance (item 5 #3, note `f5167bf5`, corrections
 * `6f69d2ff`).
 *
 * Probeable without pixels or a DOM: SSR structure/attributes, the fixed tab
 * strip, the artifacts table, the deterministic markdown block renderer, link
 * scheme safety, read-only absence of edit controls, and theme token output.
 */

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import {
  SCD4_TAB_DEFINITIONS,
  Scd4DocumentInspector,
  nextScd4TabId,
  parseScd4Markdown,
  resolveScd4Tabs,
  safeScd4Href,
  type Scd4DocumentInspectorProps,
  type Scd4SystemDocument,
  type Scd4TabId,
} from '../relics/Scd4DocumentInspector';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

function render(props: Scd4DocumentInspectorProps = {}): string {
  return renderToStaticMarkup(createElement(Scd4DocumentInspector, props));
}

function panel(markup: string, id: Scd4TabId): string {
  const marker = `data-tabpanel-id="${id}"`;
  const start = markup.indexOf(marker);
  if (start < 0) return '';
  const open = markup.lastIndexOf('<div', start);
  const next = markup.indexOf('data-tabpanel-id="', start + 1);
  return markup.slice(open, next > 0 ? next : markup.length);
}

const architecture = [
  '# Atlas — Architecture',
  '',
  '## Overview',
  'Architecture documentation for **Atlas**.',
  '',
  '- intake',
  '- parse',
  '',
  '```ts',
  'const x = 1;',
  '```',
  '',
  '> quoted line',
  '',
  '---',
  '',
  'See [docs](https://example.com/docs) and `inline`.',
].join('\n');

const documentFixture: Scd4SystemDocument = {
  system: { id: 'sys-1', name: 'Atlas', description: 'Ingest platform' },
  tabs: [
    { id: 'architecture', content: architecture },
    { id: 'readme', content: '# Atlas\n\nReadme body.' },
    { id: 'specification', content: '## Specification\n\n- one requirement' },
    { id: 'reference-guide', content: '## Reference\n\n`atlas --help`' },
    { id: 'notes', content: '## Notes\n\nOperator note.' },
    { id: 'harvest_context', content: '## Harvest\n\nLinked candidate.' },
  ],
  artifacts: [
    {
      kind: 'Subsystem',
      name: 'Ingest',
      description: 'Intake path',
      featureCount: 2,
      workspacePath: '/ws/ingest',
    },
    { kind: 'Feature', name: 'Intake', description: 'Accepts events' },
    { kind: 'Workspace', name: 'scratch', workspacePath: '/ws/scratch' },
  ],
};

export function runScd4DocumentInspectorConformance(): { allPassed: boolean; logs: string[] } {
  const logs: string[] = [];

  // ── Group A: structure ──
  {
    const markup = render({ document: documentFixture });
    ok(markup.includes('role="region"'), 'root is a labelled region');
    ok(markup.includes('data-relic="Scd4DocumentInspector"'), 'relic hook present');
    ok(markup.includes('data-readonly="true"'), 'root is explicitly read-only');
    ok(markup.includes('data-theme="theme-dark"'), 'default theme surfaced');
    ok(
      markup.includes('data-system-name="Atlas"') && markup.includes('data-system-id="sys-1"'),
      'system name/id surfaced',
    );
    ok(markup.includes('data-system-desc') && markup.includes('Ingest platform'), 'description surfaced');

    const absent = render({});
    ok(absent.includes('data-system-absent="true"'), 'absent document is surfaced');
    ok(absent.includes('data-empty="true"') && absent.includes('Select a system'), 'absent caption');
    ok(!absent.includes('role="tablist"'), 'absent document has no tab strip');
    logs.push('structure: labelled region, system header, explicit absent state');
  }

  // ── Group B: fixed tabs and active panel ──
  {
    const markup = render({ document: documentFixture });
    const tabIds = [...markup.matchAll(/data-tab-id="([^"]+)"/g)].map((m) => m[1]);
    equal(
      tabIds.join(','),
      'artifacts,architecture,readme,specification,reference-guide,notes,harvest_context',
      'seven tabs in fixed order',
    );
    equal((markup.match(/role="tab"/g) ?? []).length, 7, 'seven tab buttons');
    equal((markup.match(/role="tabpanel"/g) ?? []).length, 7, 'seven tab panels');
    equal((markup.match(/data-active="true"/g) ?? []).length, 2, 'one active tab and one active panel');
    ok(markup.includes('aria-controls="scd4-panel-readme"'), 'tab points at its panel');
    ok(markup.includes('aria-labelledby="scd4-tab-readme"'), 'panel points at its tab');

    const readme = render({ document: documentFixture, activeTabId: 'readme' });
    ok(
      readme.includes('data-tab-id="readme" data-active="true"'),
      'controlled active tab is honoured',
    );
    ok(
      !readme.includes('data-tab-id="artifacts" data-active="true"'),
      'previous active tab is not active',
    );
    const activePanel = panel(readme, 'readme');
    ok(activePanel.includes('data-active="true"'), 'readme panel is active');
    ok(
      !/\shidden(=|\s|>)/.test(activePanel.slice(0, activePanel.indexOf('>'))),
      'active panel is visible',
    );
    ok(panel(readme, 'notes').includes('aria-hidden="true"'), 'inactive panel is hidden');
    logs.push('tabs: fixed seven-tab strip, controlled active tab, one visible panel');
  }

  // ── Group C: artifacts table ──
  {
    const markup = render({ document: documentFixture });
    const artifacts = panel(markup, 'artifacts');
    ok(artifacts.includes('data-block="artifacts"'), 'artifacts table present');
    equal((artifacts.match(/data-artifact-kind=/g) ?? []).length, 3, 'three artifact rows');
    ok(artifacts.includes('data-artifact-kind="subsystem"'), 'subsystem row marked');
    ok(artifacts.includes('data-artifact-kind="feature"'), 'feature row marked');
    ok(artifacts.includes('data-artifact-kind="workspace"'), 'workspace row marked');
    ok(artifacts.includes('data-artifact-name="Ingest"'), 'artifact name surfaced');
    ok(artifacts.includes('>2<'), 'subsystem feature count rendered');
    ok(artifacts.includes('/ws/ingest'), 'workspace path rendered');

    const empty = render({
      document: { ...documentFixture, artifacts: [] },
    });
    const emptyArtifacts = panel(empty, 'artifacts');
    ok(emptyArtifacts.includes('data-artifact-empty="true"'), 'empty table marked');
    ok(emptyArtifacts.includes('data-empty="true"'), 'empty row marked');
    ok(emptyArtifacts.includes('No artifacts recorded'), 'empty caption');
    logs.push('artifacts: typed rows, feature counts, paths, explicit empty row');
  }

  // ── Group D: markdown block rendering ──
  {
    const markup = render({ document: documentFixture, activeTabId: 'architecture' });
    const content = panel(markup, 'architecture');
    ok(content.includes('data-content-format="markdown"'), 'markdown format surfaced');
    ok(content.includes('data-block="heading" data-level="2"'), 'level-2 heading block');
    ok(content.includes('Overview'), 'heading text preserved');
    ok(
      content.includes('data-block="paragraph"') && content.includes('Architecture documentation for'),
      'paragraph rendered',
    );
    ok(content.includes('<strong>Atlas</strong>'), 'bold inline rendered');
    ok(content.includes('data-block="list"'), 'list block rendered');
    equal((content.match(/data-block="list-item"/g) ?? []).length, 2, 'two list items');
    ok(content.includes('data-block="code" data-language="ts"'), 'fenced code language');
    ok(content.includes('const x = 1;'), 'code text preserved');
    ok(content.includes('data-block="quote"') && content.includes('quoted line'), 'quote rendered');
    ok(content.includes('data-block="rule"'), 'rule rendered');
    ok(
      content.includes('href="https://example.com/docs" data-block="link"'),
      'safe link rendered',
    );
    ok(content.includes('data-inline-code="true">inline</code>'), 'inline code rendered');

    equal(parseScd4Markdown('').length, 0, 'empty source has no blocks');
    equal(parseScd4Markdown('a\n\nb').length, 2, 'blank line separates paragraphs');
    ok(
      parseScd4Markdown('# h\n\n- a\n- b').some((b) => b.kind === 'list' && b.items.length === 2),
      'list parser preserves items',
    );
    logs.push('content: headings, paragraphs, bold, lists, code, quote, rule, links');
  }

  // ── Group E: read-only absence ──
  {
    const markup = render({ document: documentFixture });
    ok(!markup.includes('<textarea'), 'no editable textarea');
    ok(!markup.includes('<input'), 'no input control');
    ok(!markup.includes('<select'), 'no select control');
    ok(!/contenteditable/i.test(markup), 'no contenteditable region');
    ok(!markup.includes('data-action='), 'no mutation action advertised');
    ok(!/>\s*Edit\s*</.test(markup), 'no Edit control');
    ok(!/>\s*(Save|Delete|Unlink)\s*</.test(markup), 'no Save/Delete/Unlink control');
    equal(
      (markup.match(/data-readonly-marker="true"/g) ?? []).length,
      7,
      'every tab carries the read-only marker',
    );
    equal(
      (markup.match(/data-readonly="true"/g) ?? []).length,
      15,
      'read-only surfaced on root, all seven tabs and all seven panels',
    );
    ok(!markup.includes('data-readonly="false"'), 'no tab claims to be editable');
    equal(
      SCD4_TAB_DEFINITIONS.filter((tab) => tab.readOnly === true).length,
      7,
      'every tab definition is read-only',
    );
    const coerced = resolveScd4Tabs([{ id: 'notes', content: 'x', readOnly: false }]);
    equal(
      coerced.tabs.every((tab) => tab.readOnly === true),
      true,
      'caller readOnly:false cannot make a display-only tab editable',
    );
    logs.push('read-only: no textarea/input/select/edit/save/delete; marker uniform on all tabs');
  }

  // ── Group F: source badges and harvest marker ──
  {
    const markup = render({ document: documentFixture, activeTabId: 'harvest_context' });
    ok(markup.includes('data-tab-id="notes" data-active="false" data-source="api"'), 'api source surfaced');
    ok(
      markup.includes('data-tab-id="harvest_context" data-active="true" data-source="generated"'),
      'generated source surfaced',
    );
    const harvest = panel(markup, 'harvest_context');
    ok(harvest.includes('data-harvest-generated="true"'), 'harvest generated marker');
    ok(harvest.includes('Auto-generated'), 'auto-generated badge text');
    ok(harvest.includes('data-readonly="true"'), 'harvest panel read-only');

    const overridden = render({
      document: {
        ...documentFixture,
        tabs: [{ id: 'readme', content: 'x', source: 'default' }],
      },
    });
    ok(
      overridden.includes('data-tab-id="readme" data-active="false" data-source="default"'),
      'caller source override honoured',
    );
    logs.push('sources: disk/api/generated/default and the harvest read-only marker');
  }

  // ── Group G: keyboard and ARIA ──
  {
    const markup = render({ document: documentFixture });
    equal((markup.match(/tabindex="0"/g) ?? []).length, 1, 'exactly one roving tab stop');
    equal((markup.match(/tabindex="-1"/g) ?? []).length, 6, 'other tabs are not tab stops');

    const ids: Scd4TabId[] = ['artifacts', 'readme', 'notes'];
    equal(nextScd4TabId(ids, 'artifacts', 'ArrowRight'), 'readme', 'right moves forward');
    equal(nextScd4TabId(ids, 'artifacts', 'ArrowLeft'), 'notes', 'left wraps');
    equal(nextScd4TabId(ids, 'notes', 'ArrowRight'), 'artifacts', 'right wraps');
    equal(nextScd4TabId(ids, 'notes', 'Home'), 'artifacts', 'Home goes first');
    equal(nextScd4TabId(ids, 'artifacts', 'End'), 'notes', 'End goes last');
    equal(nextScd4TabId([], 'notes', 'Home'), 'notes', 'empty strip keeps current');

    ok(panel(markup, 'artifacts').includes('aria-hidden="false"'), 'active panel aria-hidden false');
    ok(panel(markup, 'readme').includes('aria-hidden="true"'), 'inactive panel aria-hidden true');
    logs.push('a11y: one tab stop, wrapping arrows, Home/End, panel aria wiring');
  }

  // ── Group H: empty and failure semantics ──
  {
    const emptyContent = render({
      document: { ...documentFixture, tabs: [{ id: 'readme', content: '' }] },
      activeTabId: 'readme',
    });
    const readme = panel(emptyContent, 'readme');
    ok(readme.includes('data-content-format="none"'), 'empty content format');
    ok(readme.includes('data-block="empty" data-empty="true"'), 'empty content block');

    const absentHarvest = render({
      document: { ...documentFixture, tabs: [{ id: 'harvest_context', content: '' }] },
      activeTabId: 'harvest_context',
    });
    const harvest = panel(absentHarvest, 'harvest_context');
    ok(harvest.includes('data-harvest-absent="true"'), 'absent harvest surfaced');
    ok(harvest.includes('No harvest context'), 'absent harvest caption');

    const duplicate = render({
      document: {
        ...documentFixture,
        tabs: [
          { id: 'readme', content: 'first' },
          { id: 'readme', content: 'second' },
        ],
      },
    });
    ok(duplicate.includes('data-warning="duplicate-tab-id"'), 'duplicate tab id surfaced');
    const resolution = resolveScd4Tabs([
      { id: 'readme', content: 'first' },
      { id: 'readme', content: 'second' },
    ]);
    equal(resolution.duplicateIds.join(','), 'readme', 'duplicate id reported');
    equal(resolution.tabs.find((tab) => tab.id === 'readme')?.content, 'first', 'first wins');

    const unknown = resolveScd4Tabs([
      { id: 'not-a-tab' as Scd4TabId, content: 'x' },
    ]);
    equal(unknown.unknownIds.join(','), 'not-a-tab', 'unknown id reported');
    const unknownMarkup = render({
      document: {
        ...documentFixture,
        tabs: [{ id: 'not-a-tab' as Scd4TabId, content: 'x' }],
      },
    });
    ok(unknownMarkup.includes('data-warning="unknown-tab-id"'), 'unknown tab id surfaced');

    const partial = render({
      document: { ...documentFixture, tabs: [] },
    });
    ok(partial.includes('data-tab-fallback="fixed-seven"'), 'empty tabs fall back to fixed strip');
    equal((partial.match(/role="tab"/g) ?? []).length, 7, 'fallback still renders seven tabs');
    logs.push('failure: empty content/harvest, duplicate and unknown tab ids, fixed fallback');
  }

  // ── Group I: determinism and theme tokens ──
  {
    const props: Scd4DocumentInspectorProps = {
      document: documentFixture,
      activeTabId: 'readme',
    };
    equal(render(props), render(props), 'identical props render identical markup');

    const light = render({ document: documentFixture, themeId: 'theme-light' });
    const steel = render({ document: documentFixture, themeId: 'theme-steel' });
    ok(light !== steel, 'theme change alters markup');
    ok(light.includes('data-theme="theme-light"'), 'light theme surfaced');
    ok(steel.includes('data-theme="theme-steel"'), 'steel theme surfaced');
    ok(/style="[^"]*rgb\(/.test(light), 'chrome colours derive from theme tokens');
    ok(!render(props).includes('@angular'), 'no Angular import leaks into markup');
    logs.push('determinism: repeat SSR identical; theme tokens drive inline chrome colours');
  }

  // ── Group J: link scheme safety ──
  {
    ok(safeScd4Href('https://example.com'), 'https allowed');
    ok(safeScd4Href('http://example.com'), 'http allowed');
    ok(safeScd4Href('mailto:ops@example.com'), 'mailto allowed');
    ok(safeScd4Href('#section'), 'fragment allowed');
    ok(safeScd4Href('/docs/readme'), 'root-relative allowed');
    ok(safeScd4Href('docs/readme'), 'relative allowed');
    ok(!safeScd4Href('javascript:alert(1)'), 'javascript blocked');
    ok(!safeScd4Href('data:text/html,<script>'), 'data URL blocked');
    ok(!safeScd4Href('//evil.example/path'), 'protocol-relative blocked');
    ok(!safeScd4Href('  //evil.example  '), 'protocol-relative blocked after trim');
    ok(!safeScd4Href('\\\\evil.example/path'), 'backslash network path blocked');
    ok(!safeScd4Href('/\\evil.example/path'), 'mixed-slash network path blocked');
    ok(!safeScd4Href('java\tscript:alert(1)'), 'control-character scheme blocked');
    ok(!safeScd4Href('java\nscript:alert(1)'), 'newline scheme blocked');

    const markup = render({
      document: {
        ...documentFixture,
        tabs: [
          {
            id: 'notes',
            content:
              '[bad](javascript:alert(1)) [good](https://example.com) [rel](/docs) [mail](mailto:a@b.c) [net](//evil.example/x)',
          },
        ],
      },
      activeTabId: 'notes',
    });
    const notes = panel(markup, 'notes');
    ok(!notes.includes('href="javascript:'), 'no javascript href rendered');
    ok(!notes.includes('href="//evil.example'), 'no protocol-relative href rendered');
    ok(notes.includes('data-link-blocked="true"'), 'blocked link is surfaced');
    ok(notes.includes('href="https://example.com"'), 'good link rendered');
    ok(notes.includes('href="/docs"'), 'relative link rendered');
    ok(notes.includes('href="mailto:a@b.c"'), 'mailto link rendered');
    logs.push(
      'links: http(s)/mailto/fragment/relative allowed; javascript/data/protocol-relative blocked and marked',
    );
  }

  return { allPassed: true, logs };
}
