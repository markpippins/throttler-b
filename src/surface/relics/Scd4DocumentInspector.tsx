import React from 'react';

import { globalThemeRegistry, type ThemeId } from '../core/themeRegistry';

/**
 * Read-only system document inspector (item 5 #3, ratifying note `f5167bf5`,
 * implementer corrections `6f69d2ff`).
 *
 * Ported from the Angular `system-info.component`. The display half survives:
 * the system header, seven-tab strip, artifacts table, source badges, the
 * harvest auto-generated marker and a deterministic markdown block renderer.
 * The edit/save half is explicitly dropped: no Edit toggle, no textarea, no
 * debounced persistence, no disk/API fetch and no unlink action.
 *
 * Data is props-only: no Angular `DataService`, no network, no mount-time
 * effects. Tabs and content are supplied by the host; the relic never fetches
 * or writes. `activeTabId` may be controlled; otherwise the relic owns the
 * active tab locally.
 */

export type Scd4TabId =
  | 'artifacts'
  | 'architecture'
  | 'readme'
  | 'specification'
  | 'reference-guide'
  | 'notes'
  | 'harvest_context';

export type Scd4TabSource = 'disk' | 'api' | 'generated' | 'default';

export type Scd4ArtifactKind = 'Subsystem' | 'Feature' | 'Workspace';

export interface Scd4SystemSummary {
  id: string;
  name: string;
  description?: string;
}

export interface Scd4DocumentTab {
  id: Scd4TabId;
  label?: string;
  content?: string;
  source?: Scd4TabSource;
  /**
   * Accepted for caller compatibility and ignored: the inspector provides no
   * edit affordance, so every tab is read-only regardless of what a host
   * claims. The resolved tab always reports `readOnly: true`.
   */
  readOnly?: boolean;
}

export interface Scd4ArtifactRow {
  kind: Scd4ArtifactKind;
  name: string;
  description?: string;
  featureCount?: number;
  workspacePath?: string;
}

export interface Scd4SystemDocument {
  system: Scd4SystemSummary;
  tabs?: readonly Scd4DocumentTab[];
  artifacts?: readonly Scd4ArtifactRow[];
}

export interface Scd4DocumentInspectorProps {
  /** The system document to display. Absent renders the "select a system" state. */
  document?: Scd4SystemDocument;
  /** Controlled active tab. Omit to let the relic own it. */
  activeTabId?: Scd4TabId;
  onTabChange?: (id: Scd4TabId) => void;
  /** Theme used for chrome colours; defaults to theme-dark. */
  themeId?: ThemeId;
  title?: string;
  className?: string;
}

export interface Scd4ResolvedTab {
  id: Scd4TabId;
  label: string;
  content: string;
  source: Scd4TabSource;
  readOnly: true;
}

export interface Scd4TabResolution {
  tabs: Scd4ResolvedTab[];
  duplicateIds: Scd4TabId[];
  unknownIds: string[];
}

/**
 * Every tab is read-only: the port dropped the edit/save half of the upstream
 * component, so a per-tab editable flag would advertise an affordance that
 * does not exist. The marker is therefore uniform across the strip.
 */
export const SCD4_TAB_DEFINITIONS: readonly {
  id: Scd4TabId;
  label: string;
  source: Scd4TabSource;
  readOnly: true;
}[] = [
  { id: 'artifacts', label: 'Artifacts', source: 'disk', readOnly: true },
  { id: 'architecture', label: 'Architecture', source: 'disk', readOnly: true },
  { id: 'readme', label: 'Readme', source: 'disk', readOnly: true },
  { id: 'specification', label: 'Specification', source: 'disk', readOnly: true },
  { id: 'reference-guide', label: 'Reference Guide', source: 'disk', readOnly: true },
  { id: 'notes', label: 'Notes', source: 'api', readOnly: true },
  { id: 'harvest_context', label: 'Harvest Context', source: 'generated', readOnly: true },
];

const SCD4_TAB_IDS = SCD4_TAB_DEFINITIONS.map((tab) => tab.id);

export function isScd4TabId(value: string): value is Scd4TabId {
  return (SCD4_TAB_IDS as readonly string[]).includes(value);
}

/**
 * Merges supplied tab overrides onto the fixed seven-tab strip. The strip is
 * intrinsic to the upstream component, so a partial or empty `tabs` array
 * still renders all seven tabs (empty content where none was supplied).
 * Duplicates keep the first occurrence; unknown ids are ignored and reported.
 */
export function resolveScd4Tabs(
  tabs: readonly Scd4DocumentTab[] = [],
): Scd4TabResolution {
  const supplied = new Map<Scd4TabId, Scd4DocumentTab>();
  const duplicateIds: Scd4TabId[] = [];
  const unknownIds: string[] = [];

  for (const tab of tabs) {
    if (!tab || !isScd4TabId(tab.id)) {
      if (tab && tab.id !== undefined) unknownIds.push(String(tab.id));
      continue;
    }
    if (supplied.has(tab.id)) {
      duplicateIds.push(tab.id);
      continue;
    }
    supplied.set(tab.id, tab);
  }

  return {
    tabs: SCD4_TAB_DEFINITIONS.map((definition) => {
      const override = supplied.get(definition.id);
      return {
        id: definition.id,
        label: override?.label ?? definition.label,
        content: override?.content ?? '',
        source: override?.source ?? definition.source,
        readOnly: true,
      };
    }),
    duplicateIds,
    unknownIds,
  };
}

/** Left/Right/Home/End order for the tab strip (wrapping at the ends). */
export function nextScd4TabId(
  ids: readonly Scd4TabId[],
  current: Scd4TabId,
  key: string,
): Scd4TabId {
  if (ids.length === 0) return current;
  const index = ids.indexOf(current);
  if (index < 0) return ids[0]!;
  if (key === 'Home') return ids[0]!;
  if (key === 'End') return ids[ids.length - 1]!;
  if (key === 'ArrowRight') return ids[(index + 1) % ids.length]!;
  if (key === 'ArrowLeft') return ids[(index - 1 + ids.length) % ids.length]!;
  return current;
}

export type Scd4MarkdownBlock =
  | { kind: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
  | { kind: 'paragraph'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  | { kind: 'code'; language: string; text: string }
  | { kind: 'quote'; text: string }
  | { kind: 'rule' };

/**
 * Deterministic block parser for the display subset the inspector needs:
 * headings, paragraphs, flat lists, fenced code, blockquotes and rules.
 * Text is preserved verbatim inside a block (no trimming or reflowing).
 */
export function parseScd4Markdown(source: string): Scd4MarkdownBlock[] {
  const lines = source.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Scd4MarkdownBlock[] = [];
  let index = 0;

  const isBlank = (line: string) => /^\s*$/.test(line);
  const isFence = (line: string) => /^```([\w-]*)\s*$/.test(line);
  const heading = (line: string) => /^(#{1,6})\s+(.*)$/.exec(line);
  const unordered = (line: string) => /^\s*[-*]\s+(.*)$/.exec(line);
  const ordered = (line: string) => /^\s*\d+\.\s+(.*)$/.exec(line);
  const quote = (line: string) => /^\s*>\s?(.*)$/.exec(line);
  const rule = (line: string) => /^\s*(---+|\*\*\*+|___+)\s*$/.test(line);

  while (index < lines.length) {
    const line = lines[index]!;
    if (isBlank(line)) {
      index += 1;
      continue;
    }

    const fence = /^```([\w-]*)\s*$/.exec(line);
    if (fence) {
      const language = fence[1] || 'text';
      index += 1;
      const body: string[] = [];
      while (index < lines.length && !/^```\s*$/.test(lines[index]!)) {
        body.push(lines[index]!);
        index += 1;
      }
      if (index < lines.length) index += 1;
      blocks.push({ kind: 'code', language, text: body.join('\n') });
      continue;
    }

    const headingMatch = heading(line);
    if (headingMatch) {
      blocks.push({
        kind: 'heading',
        level: headingMatch[1]!.length as 1 | 2 | 3 | 4 | 5 | 6,
        text: headingMatch[2]!,
      });
      index += 1;
      continue;
    }

    const isOrdered = ordered(line) !== null;
    if (isOrdered || unordered(line)) {
      const items: string[] = [];
      while (index < lines.length) {
        const match = isOrdered ? ordered(lines[index]!) : unordered(lines[index]!);
        if (!match) break;
        items.push(match[1]!);
        index += 1;
      }
      blocks.push({ kind: 'list', ordered: isOrdered, items });
      continue;
    }

    if (quote(line)) {
      const body: string[] = [];
      while (index < lines.length) {
        const match = quote(lines[index]!);
        if (!match) break;
        body.push(match[1]!);
        index += 1;
      }
      blocks.push({ kind: 'quote', text: body.join('\n') });
      continue;
    }

    if (rule(line)) {
      blocks.push({ kind: 'rule' });
      index += 1;
      continue;
    }

    const body: string[] = [];
    while (index < lines.length) {
      const candidate = lines[index]!;
      if (
        isBlank(candidate) ||
        isFence(candidate) ||
        heading(candidate) ||
        unordered(candidate) ||
        ordered(candidate) ||
        quote(candidate) ||
        rule(candidate)
      ) {
        break;
      }
      body.push(candidate);
      index += 1;
    }
    blocks.push({ kind: 'paragraph', text: body.join('\n') });
  }

  return blocks;
}

/**
 * Only http(s), mailto, fragment and relative URLs are turned into links.
 *
 * Network-path references (`//host/path`, and the backslash spellings browsers
 * normalise to the same thing) are blocked: they look relative but resolve
 * off-origin under the page's own scheme. ASCII controls and spaces are
 * stripped before the scheme test because the URL parser drops them too, so
 * `java\tscript:` must not slip past as scheme-less text.
 */
export function safeScd4Href(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/^[\\/]{2}/.test(trimmed)) return false;
  const normalised = trimmed.replace(/[\u0000-\u0020]/g, '');
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(normalised);
  if (!scheme) return true;
  return ['http', 'https', 'mailto'].includes(scheme[1]!.toLowerCase());
}

const INLINE_TOKEN = /(\[[^\]]*\]\([^)]*\)|`[^`]*`|\*\*[^*]+\*\*|\*[^*]+\*)/g;

function renderInline(text: string): React.ReactNode[] {
  const parts = text.split(INLINE_TOKEN).filter((part) => part.length > 0);
  return parts.map((part, index) => {
    const link = /^\[([^\]]*)\]\(([^)]*)\)$/.exec(part);
    if (link) {
      const label = link[1]!;
      const href = link[2]!.trim();
      if (safeScd4Href(href)) {
        return (
          <a key={index} href={href} data-block="link">
            {label}
          </a>
        );
      }
      return (
        <span key={index} data-link-blocked="true">
          {label}
        </span>
      );
    }
    if (part.startsWith('`') && part.endsWith('`') && part.length >= 2) {
      return (
        <code key={index} data-inline-code="true">
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length >= 4) {
      return <strong key={index}>{part.slice(2, -2)}</strong>;
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length >= 2) {
      return <em key={index}>{part.slice(1, -1)}</em>;
    }
    return <React.Fragment key={index}>{part}</React.Fragment>;
  });
}

const SOURCE_LABEL: Record<Scd4TabSource, string> = {
  disk: 'From disk',
  api: 'API',
  generated: 'Auto-generated',
  default: 'Default',
};

const Scd4Markdown: React.FC<{ source: string }> = ({ source }) => {
  const blocks = parseScd4Markdown(source);
  if (blocks.length === 0) {
    return (
      <div data-content-format="none">
        <p data-block="empty" data-empty="true">
          No content
        </p>
      </div>
    );
  }

  return (
    <div data-content-format="markdown" className="space-y-2">
      {blocks.map((block, index) => {
        if (block.kind === 'heading') {
          const Tag = `h${block.level}` as 'h1';
          return (
            <Tag key={index} data-block="heading" data-level={block.level}>
              {renderInline(block.text)}
            </Tag>
          );
        }
        if (block.kind === 'paragraph') {
          return (
            <p key={index} data-block="paragraph" className="whitespace-pre-wrap">
              {renderInline(block.text)}
            </p>
          );
        }
        if (block.kind === 'list') {
          const Tag = block.ordered ? 'ol' : 'ul';
          return (
            <Tag key={index} data-block="list" data-ordered={block.ordered ? 'true' : 'false'}>
              {block.items.map((item, itemIndex) => (
                <li key={itemIndex} data-block="list-item" className="whitespace-pre-wrap">
                  {renderInline(item)}
                </li>
              ))}
            </Tag>
          );
        }
        if (block.kind === 'code') {
          return (
            <pre key={index} data-block="code" data-language={block.language} className="whitespace-pre-wrap">
              <code>{block.text}</code>
            </pre>
          );
        }
        if (block.kind === 'quote') {
          return (
            <blockquote key={index} data-block="quote" className="whitespace-pre-wrap">
              {renderInline(block.text)}
            </blockquote>
          );
        }
        return <hr key={index} data-block="rule" />;
      })}
    </div>
  );
};

const Scd4Artifacts: React.FC<{ rows: readonly Scd4ArtifactRow[] }> = ({ rows }) => (
  <div data-artifact-empty={rows.length === 0 ? 'true' : undefined}>
    <table data-block="artifacts" className="w-full text-left text-xs">
      <thead>
        <tr>
          <th>Type</th>
          <th>Name</th>
          <th>Description</th>
          <th>Features</th>
          <th>Workspace Path</th>
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr data-empty="true">
            <td colSpan={5}>No artifacts recorded</td>
          </tr>
        ) : (
          rows.map((row, index) => (
            <tr key={`${row.kind}:${row.name}:${index}`} data-artifact-kind={row.kind.toLowerCase()} data-artifact-type={row.kind}>
              <td>
                <span data-artifact-badge={row.kind.toLowerCase()}>{row.kind}</span>
              </td>
              <td data-artifact-name={row.name}>{row.name}</td>
              <td>{row.description ?? '—'}</td>
              <td>{row.kind === 'Subsystem' ? (row.featureCount ?? 0) : ''}</td>
              <td>{row.workspacePath ?? ''}</td>
            </tr>
          ))
        )}
      </tbody>
    </table>
  </div>
);

export const Scd4DocumentInspector: React.FC<Scd4DocumentInspectorProps> = ({
  document,
  activeTabId,
  onTabChange,
  themeId = 'theme-dark',
  title = 'System documentation',
  className = '',
}) => {
  const theme = globalThemeRegistry.getTheme(themeId);
  const tokens = theme.tokens;
  const chrome = {
    background: `rgb(${tokens.background})`,
    surface: `rgb(${tokens.surfaceMuted})`,
    text: `rgb(${tokens.textBase})`,
    muted: `rgb(${tokens.textMuted})`,
    border: `rgb(${tokens.borderBase})`,
    accent: `rgb(${tokens.accentText})`,
  };

  const resolved = resolveScd4Tabs(document?.tabs ?? []);
  const tabs = resolved.tabs;
  const tabIds = tabs.map((tab) => tab.id);
  const [internalActive, setInternalActive] = React.useState<Scd4TabId>('artifacts');
  const requestedActive =
    activeTabId && isScd4TabId(activeTabId) ? activeTabId : undefined;
  const activeId = requestedActive ?? internalActive;
  const activeTab = tabs.find((tab) => tab.id === activeId) ?? tabs[0]!;
  const controlled = requestedActive !== undefined;
  const tabRefs = React.useRef(new Map<Scd4TabId, HTMLButtonElement>());

  const changeTab = (id: Scd4TabId) => {
    if (controlled) onTabChange?.(id);
    else setInternalActive(id);
  };

  const focusTab = (id: Scd4TabId) => {
    tabRefs.current.get(id)?.focus();
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>, id: Scd4TabId) => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const next = nextScd4TabId(tabIds, id, event.key);
    changeTab(next);
    focusTab(next);
  };

  const warning =
    resolved.duplicateIds.length > 0
      ? 'duplicate-tab-id'
      : resolved.unknownIds.length > 0
        ? 'unknown-tab-id'
        : undefined;

  return (
    <div
      role="region"
      aria-label={title}
      data-relic="Scd4DocumentInspector"
      data-readonly="true"
      data-theme={themeId}
      data-system-absent={document ? undefined : 'true'}
      className={`flex w-full flex-col overflow-hidden rounded-lg border ${className}`}
      style={{ backgroundColor: chrome.background, color: chrome.text, borderColor: chrome.border }}
    >
      {!document ? (
        <div data-empty="true" className="p-6 text-center text-xs" style={{ color: chrome.muted }}>
          Select a system to view its documentation.
        </div>
      ) : (
        <>
          <header
            data-system-id={document.system.id}
            className="flex flex-col gap-0.5 border-b px-3 py-2"
            style={{ backgroundColor: chrome.surface, borderColor: chrome.border }}
          >
            <h1 data-system-name={document.system.name} className="text-base font-bold">
              {document.system.name}
            </h1>
            <p data-system-desc className="text-xs" style={{ color: chrome.muted }}>
              {document.system.description ?? ''}
            </p>
          </header>

          <div
            role="tablist"
            data-tab-strip="true"
            data-warning={warning}
            data-tab-fallback={(document.tabs?.length ?? 0) === 0 ? 'fixed-seven' : undefined}
            className="flex gap-1 overflow-x-auto border-b px-2"
            style={{ borderColor: chrome.border }}
          >
            {tabs.map((tab) => {
              const active = tab.id === activeTab.id;
              return (
                <button
                  key={tab.id}
                  ref={(element) => {
                    if (element) tabRefs.current.set(tab.id, element);
                    else tabRefs.current.delete(tab.id);
                  }}
                  type="button"
                  role="tab"
                  id={`scd4-tab-${tab.id}`}
                  aria-selected={active}
                  aria-controls={`scd4-panel-${tab.id}`}
                  tabIndex={active ? 0 : -1}
                  data-tab-id={tab.id}
                  data-active={active ? 'true' : 'false'}
                  data-source={tab.source}
                  data-readonly={tab.readOnly ? 'true' : 'false'}
                  onClick={() => changeTab(tab.id)}
                  onKeyDown={(event) => handleTabKeyDown(event, tab.id)}
                  className="whitespace-nowrap border-b-2 px-2 py-1.5 text-xs font-medium"
                  style={{
                    color: active ? chrome.accent : chrome.muted,
                    borderBottomColor: active ? chrome.accent : 'transparent',
                    backgroundColor: active ? chrome.surface : 'transparent',
                  }}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {tabs.map((tab) => {
            const active = tab.id === activeTab.id;
            return (
              <div
                key={tab.id}
                role="tabpanel"
                id={`scd4-panel-${tab.id}`}
                aria-labelledby={`scd4-tab-${tab.id}`}
                aria-hidden={!active}
                hidden={!active}
                data-tabpanel-id={tab.id}
                data-active={active ? 'true' : 'false'}
                data-readonly={tab.readOnly ? 'true' : 'false'}
                data-harvest-generated={
                  tab.id === 'harvest_context' && tab.source === 'generated' ? 'true' : undefined
                }
              >
                <div
                  data-toolbar="true"
                  className="flex flex-wrap items-center gap-2 border-b px-3 py-1.5 text-[10px]"
                  style={{ backgroundColor: chrome.surface, borderColor: chrome.border }}
                >
                  <span data-tab-label={tab.id} className="font-semibold uppercase tracking-wide">
                    {tab.label}
                  </span>
                  <span
                    data-source={tab.source}
                    className="rounded border px-1.5 py-0.5"
                    style={{ color: chrome.muted, borderColor: chrome.border }}
                  >
                    {SOURCE_LABEL[tab.source]}
                  </span>
                  <span data-readonly-marker="true" className="px-1.5 py-0.5" style={{ color: chrome.muted }}>
                    Read-only
                  </span>
                </div>

                <div className="p-3">
                  {tab.id === 'artifacts' ? (
                    <Scd4Artifacts rows={document.artifacts ?? []} />
                  ) : tab.id === 'harvest_context' && tab.content.length === 0 ? (
                    <div data-harvest-absent="true">
                      <p data-block="empty" data-empty="true">
                        No harvest context
                      </p>
                    </div>
                  ) : (
                    <Scd4Markdown source={tab.content} />
                  )}
                </div>
              </div>
            );
          })}
        </>
      )}
    </div>
  );
};

export default Scd4DocumentInspector;
