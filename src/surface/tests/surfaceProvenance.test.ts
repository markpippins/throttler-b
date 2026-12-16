/**
 * Provenance honesty across the Throttler surface:
 *
 *  - the default Unified Toolspace renders no `sha256:` value, no lineage
 *    digest card, and no fabricated "live"/"witnessed" badges;
 *  - selecting a navigator item and a diagram node updates the inspector with
 *    a demo envelope and no lineage digest;
 *  - the VFS Projection tab shows no fabricated gauges/telemetry and renders
 *    the real node count (including 0) with an honest unavailable state when
 *    the count is absent;
 *  - the telemetry drawer starts empty (REPL, reasoning, governance, read
 *    parity) with no fake digests or counts;
 *  - a supplied `readParity` prop drives every value, the verdict, and the
 *    Copy JSON payload, while an absent prop keeps the empty state;
 *  - GovernanceWorkbenchView starts with no result, no digest, and no unbacked
 *    claims, while an optional `result` prop drives all rendered values;
 *  - ViewSpecStudioView's VFS preset shows an honest empty state, not fake
 *    gauges, schema counts, inventory, or sparkline data;
 *  - AegisStateMachineRelic defaults to a demo envelope, symbolic values,
 *    neutral invariants, and an honest empty TLC tab, while optional
 *    `tlcResult` data drives the displayed TLC statistics;
 *  - UniversalNavigator's Aegis fixture carries no fabricated TLC results;
 *  - GenerativeViewSpecCompiler compile output carries no fake receipt/readset,
 *    invariants, digests, runIds, or fixture sources, and explicit provenance
 *    options pass through without substitution.
 *
 * Scoping: assertions read the mounted container, not the document.
 */

import { createElement } from 'react';
import { Window } from 'happy-dom';

import { SurfaceRecomposedView } from '../SurfaceRecomposedView';
import {
  DockableTelemetryDrawer,
  type ReadParityTelemetry,
} from '../../components/bottom-pane/DockableTelemetryDrawer';
import {
  GovernanceWorkbenchView,
  type GovernanceResult,
} from '../components/GovernanceWorkbenchView';
import { ViewSpecStudioView } from '../components/ViewSpecStudioView';
import { GenerativeResponseViewer } from '../components/GenerativeResponseViewer';
import {
  GenerativeViewSpecCompiler,
  formatSectionProvenanceCaption,
} from '../compiler/generativeCompiler';
import { AegisStateMachineRelic } from '../relics/AegisStateMachineRelic';
import { UniversalNavigator } from '../../components/navigation/UniversalNavigator';

function ok(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}

function equal(actual: unknown, expected: unknown, message: string): void {
  if (actual !== expected) {
    throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

/** Globals React DOM reaches for as bare identifiers inside the render. */
const DOM_GLOBALS = [
  'window',
  'document',
  'navigator',
  'HTMLElement',
  'HTMLButtonElement',
  'HTMLInputElement',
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

async function withDom(run: (window: Window, copied: string[]) => Promise<void>): Promise<void> {
  const window = new Window({ url: 'http://localhost/' });
  const scope = globalThis as unknown as GlobalBag;
  const previousDescriptors = new Map<string, PropertyDescriptor | undefined>();

  Object.defineProperty(window.navigator, 'clipboard', {
    value: {
      writeText: async (text: string) => {
        copied.push(text);
      },
    },
    configurable: true,
  });
  const copied: string[] = [];

  for (const key of DOM_GLOBALS) {
    previousDescriptors.set(key, Object.getOwnPropertyDescriptor(scope, key));
    Object.defineProperty(scope, key, {
      value: (window as unknown as GlobalBag)[key] ?? window,
      configurable: true,
      writable: true,
    });
  }
  try {
    await run(window, copied);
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

function buttons(root: ParentNode): HTMLButtonElement[] {
  return Array.from(root.querySelectorAll<HTMLButtonElement>('button'));
}

function buttonWithText(root: ParentNode, text: string): HTMLButtonElement | undefined {
  return buttons(root).find((button) => (button.textContent ?? '').trim() === text);
}

function exactTextDiv(root: ParentNode, text: string): HTMLElement | undefined {
  // The deepest div with this exact text is the clickable row / node label;
  // outer wrappers share the same textContent and must not swallow the click.
  const matches = Array.from(root.querySelectorAll<HTMLElement>('div')).filter(
    (element) => (element.textContent ?? '').trim() === text,
  );
  return matches[matches.length - 1];
}

function setInputValue(window: Window, input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
  setter.call(input, value);
  input.dispatchEvent(new window.Event('input', { bubbles: true }) as unknown as Event);
}

function setSelectValue(window: Window, select: HTMLSelectElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value')!.set!;
  setter.call(select, value);
  select.dispatchEvent(new window.Event('change', { bubbles: true }) as unknown as Event);
}

export async function runSurfaceProvenanceConformance(): Promise<{
  allPassed: boolean;
  logs: string[];
}> {
  const logs: string[] = [];

  await withDom(async (window, copied) => {
    const document = window.document as unknown as Document;
    const { createRoot } = await import('react-dom/client');
    const { flushSync } = await import('react-dom');

    const settle = async (ms = 0): Promise<void> => {
      await new Promise<void>((resolve) => setTimeout(resolve, ms));
      for (let tick = 0; tick < 3; tick += 1) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    };

    // ── Group A: Unified Toolspace shell, no fake provenance ──
    {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        flushSync(() => {
          root.render(createElement(SurfaceRecomposedView, {}));
        });
        const text = () => container.textContent ?? '';

        ok(text().includes('Unified Canvas Engine'), 'unified toolspace mounted by default');
        ok(!/sha256/i.test(text()), 'unified toolspace renders no sha256 value');
        ok(!text().includes('Lineage Digest'), 'no lineage digest card on the initial entity');
        ok(!text().includes('Witnessed by server daemon'), 'no fabricated live witness status');
        ok(text().includes('demo'), 'initial entity carries the demo envelope');
        ok(!text().includes('LIVE WITNESSED'), 'the LIVE WITNESSED badge is gone');
        ok(!text().includes('PROJECTION-CORE COMPILED'), 'the compiled badge is gone');
        ok(!text().includes('PARITY 100%'), 'no fabricated parity badge on the diagram');
        ok(!text().includes('readSet'), 'no fabricated read-set property on the diagram');
        ok(!text().includes('block_108'), 'no fabricated keychain block property');

        // Navigator selection: no random lineage digest appears in the inspector.
        const navItem = exactTextDiv(container, 'App.tsx');
        ok(navItem, 'navigator leaf rendered');
        flushSync(() => {
          navItem!.click();
        });
        ok(text().includes('vfs-file'), 'inspector updated to the selected navigator item');
        ok(!text().includes('Lineage Digest'), 'navigator selection has no lineage digest');
        ok(!/sha256/i.test(text()), 'navigator selection renders no sha256');

        // Diagram node selection: selected via the node's mouse-down handler.
        const nodeLabel = exactTextDiv(container, 'KeychainsRegistry');
        ok(nodeLabel, 'diagram sample node rendered');
        flushSync(() => {
          nodeLabel!.dispatchEvent(
            new window.MouseEvent('mousedown', {
              bubbles: true,
              cancelable: true,
              button: 0,
              clientX: 0,
              clientY: 0,
            }) as unknown as Event,
          );
        });
        ok(text().includes('gov-2'), 'inspector updated to the selected diagram node');
        ok(!text().includes('Lineage Digest'), 'diagram selection has no lineage digest');
        ok(!text().includes('PEB Admitted'), 'diagram selection claims no admitted witness');
        ok(!/sha256/i.test(text()), 'diagram selection renders no sha256');

        // VFS Projection: honest unavailable state when no count is supplied.
        const vfsTab = buttonWithText(container, 'VFS Projection');
        ok(vfsTab, 'VFS Projection tab present');
        flushSync(() => {
          vfsTab!.click();
        });
        const vfsText = container.textContent ?? '';
        ok(
          vfsText.includes('Root entry count unavailable'),
          'absent VFS count renders the unavailable state',
        );
        ok(!vfsText.includes('Filesystem Artifacts'), 'no fabricated artifact count label');
        ok(!vfsText.includes('VFS Inodes'), 'the invented inode gauge is gone');
        ok(!vfsText.includes('Integrity'), 'the Integrity gauge is gone');
        ok(!vfsText.includes('Freshness'), 'the Freshness gauge is gone');
        ok(!vfsText.includes('Active Schema Matrix'), 'the hard-coded schema matrix is gone');
        ok(!vfsText.includes('Real-time I/O Telemetry'), 'the real-time I/O claim is gone');
        ok(!vfsText.includes('Live reflection'), 'the live reflection claim is gone');
        ok(!/sha256/i.test(vfsText), 'VFS tab renders no sha256');

        // Real count 0 must render 0 (never fall back to 42).
        flushSync(() => {
          root.render(createElement(SurfaceRecomposedView, { vfsNodeCount: 0 }));
        });
        ok(
          (container.textContent ?? '').includes('0 root entries (direct children)'),
          'vfsNodeCount={0} renders zero root entries',
        );
        ok(
          !(container.textContent ?? '').includes('42 root entries'),
          'zero count never falls back to 42',
        );

        flushSync(() => {
          root.render(createElement(SurfaceRecomposedView, { vfsNodeCount: 7 }));
        });
        ok(
          (container.textContent ?? '').includes('7 root entries (direct children)'),
          'vfsNodeCount={7} renders seven root entries',
        );

        flushSync(() => {
          root.unmount();
        });
        logs.push(
          'dom: unified toolspace renders no fake digests/provenance; VFS tab is honest for undefined/0/7',
        );
      } finally {
        container.remove();
      }
    }

    // ── Group B: telemetry drawer with no telemetry supplied ──
    {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        flushSync(() => {
          root.render(createElement(DockableTelemetryDrawer, {}));
        });
        const text = () => container.textContent ?? '';
        ok(text().includes('SOL REPL'), 'drawer mounted on the REPL tab');
        ok(text().includes('no evaluations yet'), 'REPL starts empty');
        ok(!text().includes('SOLScript evaluation kernel'), 'no fabricated kernel version line');
        ok(!text().includes('Pinned read-set loaded'), 'no fabricated initial read-set line');
        ok(!text().includes('42 nodes registered'), 'no fabricated node count in the REPL');
        ok(!/sha256/i.test(text()), 'empty REPL renders no sha256');

        const reasoningTab = buttonWithText(container, 'Reasoning Trace');
        ok(reasoningTab, 'Reasoning Trace tab present');
        flushSync(() => {
          reasoningTab!.click();
        });
        ok(
          text().includes('No reasoning trace source is connected'),
          'reasoning tab shows its honest empty state',
        );
        ok(!text().includes('Tokens: 342'), 'no fabricated token count');
        ok(!/sha256/i.test(text()), 'reasoning tab renders no sha256');

        const governanceTab = buttonWithText(container, 'Governance Ledger');
        ok(governanceTab, 'Governance Ledger tab present');
        flushSync(() => {
          governanceTab!.click();
        });
        ok(
          text().includes('No governance ledger source is connected'),
          'governance tab shows its honest empty state',
        );
        ok(!text().includes('Block #108'), 'no fabricated ledger head');
        ok(!text().includes('chk_live_alpha'), 'no fabricated checkpoint id');
        ok(!text().includes('pol_peb_canonical_v1'), 'no fabricated policy id');
        ok(!/sha256/i.test(text()), 'governance tab renders no sha256');

        const parityTab = buttonWithText(container, 'Stage-5 Read Parity');
        ok(parityTab, 'Stage-5 Read Parity tab present');
        flushSync(() => {
          parityTab!.click();
        });
        ok(
          text().includes('No read-parity telemetry supplied'),
          'read-parity tab shows its honest empty state',
        );
        ok(!text().includes('Copy JSON'), 'no Copy JSON without real telemetry');
        ok(!text().includes('100% Read-Parity Match'), 'no fabricated 100% match verdict');
        ok(!text().includes('Drift = 0'), 'no fabricated zero drift');
        ok(!text().includes('Stage-5 Observation: PASS'), 'no fabricated PASS verdict');
        ok(!text().includes('e3b0c442'), 'the empty-string sha256 digest is gone');
        ok(!/sha256/i.test(text()), 'read-parity tab renders no sha256 without a prop');

        // REPL submission: assertion output carries no random digest.
        const replTab = buttonWithText(container, 'SOL REPL');
        ok(replTab, 'SOL REPL tab present');
        flushSync(() => {
          replTab!.click();
        });
        const input = container.querySelector<HTMLInputElement>('input[type="text"]');
        const form = container.querySelector<HTMLFormElement>('form');
        ok(input && form, 'REPL form rendered');
        flushSync(() => {
          setInputValue(window, input!, 'check_guard(FileItem)');
        });
        flushSync(() => {
          form!.dispatchEvent(
            new window.Event('submit', { bubbles: true, cancelable: true }) as unknown as Event,
          );
        });
        await settle(300);
        ok(text().includes('ASSERTED'), 'REPL submit appends the assertion line');
        ok(text().includes('evaluation != admission'), 'the evaluation != admission note remains');
        ok(!/sha256/i.test(text()), 'REPL output carries no random sha256 digest');
        logs.push(
          'dom: telemetry drawer starts empty, all four tabs honest, REPL emits no random digest',
        );

        // ── Group C: supplied readParity prop drives all values and Copy JSON ──
        const parity: ReadParityTelemetry = {
          vfsDigest: `sha256:${'a'.repeat(64)}`,
          schemaDaemonDigest: `sha256:${'b'.repeat(64)}`,
          isParityMatched: true,
          sampleCount: 9,
          lastChecked: '2026-12-16T00:00:00.000Z',
          driftObserved: 0,
        };
        flushSync(() => {
          root.render(createElement(DockableTelemetryDrawer, { readParity: parity }));
        });
        const suppliedParityTab = buttonWithText(container, 'Stage-5 Read Parity');
        ok(suppliedParityTab, 'Stage-5 Read Parity tab present with supplied telemetry');
        flushSync(() => {
          suppliedParityTab!.click();
        });
        ok(text().includes(parity.vfsDigest), 'supplied VFS digest is rendered');
        ok(text().includes(parity.schemaDaemonDigest), 'supplied schema digest is rendered');
        ok(text().includes('Read-parity matched'), 'matched verdict comes from the prop');
        ok(text().includes('across 9 dual-runs. Drift = 0.'), 'count and drift come from the prop');
        ok(
          text().includes('Last checked: 2026-12-16T00:00:00.000Z'),
          'lastChecked comes from the prop',
        );
        ok(text().includes('Stage-5 Observation: PASS'), 'PASS verdict comes from the prop');
        ok(!text().includes('e3b0c442'), 'the fabricated empty-string digest is absent');

        const copyButton = buttonWithText(container, 'Copy JSON');
        ok(copyButton, 'Copy JSON present when telemetry is supplied');
        flushSync(() => {
          copyButton!.click();
        });
        equal(copied.length, 1, 'Copy JSON wrote once');
        equal(
          JSON.stringify(JSON.parse(copied[0]!)),
          JSON.stringify(parity),
          'Copy JSON payload matches the supplied telemetry',
        );

        const drift: ReadParityTelemetry = {
          ...parity,
          isParityMatched: false,
          driftObserved: 2,
        };
        flushSync(() => {
          root.render(createElement(DockableTelemetryDrawer, { readParity: drift }));
        });
        ok(text().includes('Read-parity drift observed'), 'drift verdict comes from the prop');
        ok(text().includes('across 9 dual-runs. Drift = 2.'), 'observed drift comes from the prop');
        ok(text().includes('Stage-5 Observation: DRIFT'), 'DRIFT verdict comes from the prop');
        ok(!text().includes('Stage-5 Observation: PASS'), 'PASS is not hard-coded');
        // Let the Copy JSON feedback timer fire while the DOM globals still exist.
        await settle(2100);
        logs.push('dom: supplied readParity drives digests, verdict, counts, and Copy JSON');
      } finally {
        container.remove();
      }
    }
    // ── Group D: GovernanceWorkbenchView empty state and supplied result ──
    {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        flushSync(() => {
          root.render(createElement(GovernanceWorkbenchView, {}));
        });
        const text = () => container.textContent ?? '';

        ok(text().includes('Runtime Mode · DEMO'), 'governance view defaults to DEMO mode');
        ok(
          text().includes('No governance assessment result available'),
          'governance view shows the neutral empty-state reason',
        );
        ok(text().includes('Unknown context'), 'absent result uses the unknown status');
        ok(text().includes('Not available'), 'absent fingerprint shows Not available');
        ok(text().includes('No receipt'), 'absent receipts show No receipt');
        ok(text().includes('Not reported'), 'absent evaluator/determinism show Not reported');
        ok(text().includes('Not provided'), 'absent provenance fields show Not provided');
        ok(
          !container.querySelector('button[title="Copy Fingerprint"]'),
          'no Copy Fingerprint button without a result',
        );
        ok(!/sha256/i.test(text()), 'governance view renders no sha256');
        ok(!text().includes('e3b0c442'), 'the empty-string digest is gone');
        ok(!text().includes('Aegis Governed'), 'the Aegis Governed badge is gone');
        ok(!text().includes('CONTRACT VER 3.2'), 'the fabricated contract version is gone');
        ok(!text().includes('SolScript AST Kernel v2.4'), 'the fabricated kernel version is gone');
        ok(!text().includes('Verified Yes (0ms jitter)'), 'the fabricated determinism claim is gone');
        ok(!text().includes('Receipt-Backed'), 'no receipt-backed badge without a result');
        ok(!text().includes('env-throttler-0042'), 'the fabricated envelope id is gone');
        ok(!text().includes('peb-receipt-vfs-admitted-0042'), 'the fabricated admission receipt is gone');
        ok(!text().includes('conduit-receipt-transition-0042'), 'the fabricated transition receipt is gone');
        ok(!text().includes('evidence-solscript-ast'), 'the fabricated evidence ids are gone');
        ok(!text().includes('replay_verified_deterministic'), 'the fabricated replay status is gone');

        const supplied: GovernanceResult = {
          status: 'admitted',
          reason: 'Test assessment reason',
          envelopeId: 'env-test-1',
          evaluationFingerprint: `sha256:${'c'.repeat(64)}`,
          admissionReceiptId: 'peb-receipt-test-1',
          transitionReceiptId: 'conduit-receipt-test-2',
          evidenceIds: ['evidence-test-1', 'evidence-test-2'],
          replayStatus: 'replay_test_verified',
          evaluator: 'Test Kernel v9',
          deterministic: true,
        };
        flushSync(() => {
          root.render(createElement(GovernanceWorkbenchView, { result: supplied }));
        });
        ok(text().includes('Test assessment reason'), 'supplied reason renders');
        ok(text().includes('Admitted by authority'), 'supplied status renders');
        ok(text().includes(supplied.envelopeId!), 'supplied envelope id renders');
        ok(text().includes(supplied.evaluationFingerprint!), 'supplied fingerprint renders');
        ok(text().includes(supplied.admissionReceiptId!), 'supplied admission receipt renders');
        ok(text().includes(supplied.transitionReceiptId!), 'supplied transition receipt renders');
        ok(text().includes('evidence-test-1, evidence-test-2'), 'supplied evidence renders');
        ok(text().includes('replay_test_verified'), 'supplied replay status renders');
        ok(text().includes('Test Kernel v9'), 'supplied evaluator renders');
        ok(text().includes('Receipt-Backed'), 'receipt badge appears when receipts exist');
        ok(!text().includes('Not reported'), 'supplied evaluator/determinism are reported');
        ok(!text().includes('e3b0c442'), 'supplied result carries no fabricated digest');

        const beforeFingerprintCopy = copied.length;
        const copyButton = container.querySelector<HTMLButtonElement>(
          'button[title="Copy Fingerprint"]',
        );
        ok(copyButton, 'Copy Fingerprint button appears when a fingerprint is supplied');
        flushSync(() => {
          copyButton!.click();
        });
        await settle();
        equal(copied.length, beforeFingerprintCopy + 1, 'Copy Fingerprint wrote once');
        equal(
          copied[beforeFingerprintCopy],
          supplied.evaluationFingerprint,
          'Copy Fingerprint copies the supplied digest',
        );

        flushSync(() => {
          root.render(
            createElement(GovernanceWorkbenchView, {
              result: { status: 'refused', reason: 'Guard refused' },
            }),
          );
        });
        ok(text().includes('Refused by guard'), 'supplied refused status renders');
        ok(text().includes('Guard refused'), 'supplied refusal reason renders');
        ok(text().includes('No receipt'), 'absent receipts with a result show No receipt');
        ok(!text().includes('Receipt-Backed'), 'no receipt badge without receipts');
        ok(text().includes('Not reported'), 'absent optional fields show Not reported');
        ok(text().includes('Not available'), 'absent fingerprint shows Not available');
        ok(
          !container.querySelector('button[title="Copy Fingerprint"]'),
          'no Copy Fingerprint button when the supplied result has no fingerprint',
        );
        await settle(1600);
        flushSync(() => {
          root.unmount();
        });
        logs.push(
          'dom: GovernanceWorkbenchView is empty by default and renders supplied result fields faithfully',
        );
      } finally {
        container.remove();
      }
    }

    // ── Group E: ViewSpecStudioView VFS tab has no fabricated gauges/charts ──
    {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        flushSync(() => {
          root.render(createElement(ViewSpecStudioView, {}));
        });
        const text = () => container.textContent ?? '';
        const vfsPreset = buttonWithText(container, 'VFS Projection Surface');
        ok(vfsPreset, 'VFS Projection Surface preset button present');
        flushSync(() => {
          vfsPreset!.click();
        });
        ok(
          container.querySelector('[data-testid="viewspec-vfs-empty-state"]') !== null,
          'VFS preset renders the honest empty-state card',
        );
        ok(
          text().includes('No VFS projection data source connected.'),
          'VFS preset empty state names the missing data source',
        );
        ok(!text().includes('VFS Buffer'), 'the fabricated VFS Buffer gauge is gone');
        ok(!text().includes('Safety Quota'), 'the fabricated Safety Quota gauge is gone');
        ok(!text().includes('Checkpoint Fill'), 'the fabricated Checkpoint Fill gauge is gone');
        ok(!text().includes('82%'), 'the fabricated 82 gauge value is gone');
        ok(!text().includes('96%'), 'the fabricated 96 gauge value is gone');
        ok(!text().includes('64%'), 'the fabricated 64 gauge value is gone');
        ok(
          !text().includes('VFS Ontological Node Schema Matrix'),
          'the hard-coded schema matrix is gone',
        );
        ok(!text().includes('REL-001'), 'the sample inventory stock is gone');
        ok(!text().includes('AST Syntax Tokenizer'), 'the sample inventory artifact is gone');
        ok(
          !text().includes('Filesystem Mutation Velocity'),
          'the hard-coded mutation velocity chart is gone',
        );
        ok(!text().includes('Rolling 60s window'), 'the rolling window claim is gone');

        const astTab = buttonWithText(container, 'ViewSpec AST');
        ok(astTab, 'ViewSpec AST tab still present');
        flushSync(() => {
          astTab!.click();
        });
        ok(!text().includes('No VFS projection data source connected.'), 'ViewSpec AST tab renders');
        const irTab = buttonWithText(container, 'DesignIR');
        ok(irTab, 'DesignIR tab still present');
        flushSync(() => {
          irTab!.click();
        });
        ok(text().includes('Throttler VFS Projection Surface'), 'DesignIR tab still compiles the VFS IR');
        flushSync(() => {
          root.unmount();
        });
        logs.push(
          'dom: ViewSpecStudioView VFS preset shows the honest empty state and no fake gauges/charts',
        );
      } finally {
        container.remove();
      }
    }

    // ── Group F: AegisStateMachineRelic provenance and TLC honesty ──
    {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        flushSync(() => {
          root.render(createElement(AegisStateMachineRelic, {}));
        });
        const text = () => container.textContent ?? '';
        ok(text().includes('demo'), 'Aegis defaults to the demo envelope');
        ok(text().includes('UNSET'), 'Aegis default state values are symbolic UNSET');
        ok(!/sha256:/i.test(text()), 'Aegis renders no sha256 digest');
        ok(!text().includes('4f9e'), 'the hard-coded receipt digest is gone');
        ok(!text().includes('Ref(0x89ab'), 'the fabricated read-set reference is gone');
        ok(!text().includes('TLA+ / TLC VERIFIED'), 'the TLC verified header badge is gone');
        ok(!text().includes('TLC Model Checker: PASSED'), 'the default TLC PASSED banner is gone');
        ok(!text().includes('4,892'), 'the hard-coded explored-state count is gone');
        ok(!text().includes('BFS Depth: 14'), 'the hard-coded BFS depth is gone');
        ok(!text().includes('6/6 Satisfied'), 'the hard-coded invariant tally is gone');
        ok(!text().includes('✔'), 'default invariants show no pass checkmark');
        ok(text().includes('• Inv_TypeOK'), 'default invariants render with a neutral marker');

        const tlcTab = buttonWithText(container, 'TLC Model Checker');
        ok(tlcTab, 'TLC Model Checker sub-view button present');
        flushSync(() => {
          tlcTab!.click();
        });
        ok(
          container.querySelector('[data-testid="aegis-tlc-empty-state"]') !== null,
          'TLC tab shows the honest empty state without a result',
        );
        ok(
          text().includes('No TLC model-checker result available.'),
          'TLC empty state names the absent result',
        );
        ok(!text().includes('Verification Succeeded'), 'no hard-coded TLC success heading');
        ok(!text().includes('12,410'), 'no hard-coded transition count');
        ok(!text().includes('0.42s'), 'no hard-coded duration');
        ok(!text().includes('SATISFIED'), 'no hard-coded SATISFIED verdict');
        ok(!text().includes('ZERO GAPS'), 'no hard-coded ZERO GAPS verdict');

        const tlcResult = {
          verdict: 'PASSED',
          statesExplored: 7,
          transitions: 11,
          bfsDepth: 3,
          deadlocks: 0,
          durationSeconds: 0.5,
          invariantsChecked: 2,
          invariantsSatisfied: 2,
          properties: [{ name: 'Deadlock Freedom', status: 'SATISFIED' }],
        };
        flushSync(() => {
          root.render(createElement(AegisStateMachineRelic, { tlcResult }));
        });
        const results = container.querySelector('[data-testid="aegis-tlc-results"]');
        ok(results, 'TLC tab renders supplied result statistics');
        const resultsText = results!.textContent ?? '';
        ok(resultsText.includes('PASSED'), 'supplied TLC verdict renders');
        ok(resultsText.includes('7'), 'supplied states explored renders');
        ok(resultsText.includes('11'), 'supplied transitions render');
        ok(resultsText.includes('3'), 'supplied BFS depth renders');
        ok(resultsText.includes('0.5s'), 'supplied duration renders');
        ok(resultsText.includes('2/2 Satisfied'), 'supplied invariant tally renders');
        ok(resultsText.includes('Deadlock Freedom'), 'supplied property name renders');
        ok(resultsText.includes('SATISFIED'), 'supplied property status renders');
        ok(text().includes('TLC Model Checker: PASSED'), 'banner verdict comes from the supplied result');

        const customStates = [
          {
            id: 's_custom',
            name: 'custom',
            label: 'State: Custom',
            nodeType: 'state' as const,
            x: 0,
            y: 0,
            variables: [{ name: 'active_receipt', type: 'String', value: 'UNSET' }],
            invariants: [
              { id: 'i_true', name: 'Inv_True', formula: 'x = 1', satisfied: true },
              { id: 'i_false', name: 'Inv_False', formula: 'x = 2', satisfied: false },
            ],
          },
          {
            id: 's_custom_unknown',
            name: 'custom_unknown',
            label: 'State: Custom Unknown',
            nodeType: 'state' as const,
            x: 0,
            y: 300,
            variables: [{ name: 'active_receipt', type: 'String', value: 'UNSET' }],
            invariants: [
              { id: 'i_unknown', name: 'Inv_Unknown', formula: 'x = 3' },
            ],
          },
        ];
        flushSync(() => {
          root.render(createElement(AegisStateMachineRelic, { states: customStates }));
        });
        const canvasTab = buttonWithText(container, 'State Canvas');
        ok(canvasTab, 'State Canvas tab present');
        flushSync(() => {
          canvasTab!.click();
        });
        ok(text().includes('✔ Inv_True'), 'explicit satisfied=true renders a pass marker');
        ok(text().includes('✕ Inv_False'), 'explicit satisfied=false renders a fail marker');
        ok(text().includes('• Inv_Unknown'), 'absent satisfied renders a neutral marker');
        flushSync(() => {
          root.unmount();
        });
        logs.push(
          'dom: AegisStateMachineRelic has honest defaults, neutral invariants, and tlcResult-driven stats',
        );
      } finally {
        container.remove();
      }
    }

    // ── Group G: UniversalNavigator Aegis fixture has no fake TLC results ──
    {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        flushSync(() => {
          root.render(createElement(UniversalNavigator, {}));
        });
        const text = () => container.textContent ?? '';
        const aegisLens = buttonWithText(container, 'Aegis (TLA+)');
        ok(aegisLens, 'Aegis lens button present');
        flushSync(() => {
          aegisLens!.click();
        });
        ok(text().includes('State Set (ValidStates)'), 'Aegis fixture states render');

        const invariantsRow = exactTextDiv(container, 'TLA+ Invariants & Constitutional Rules');
        ok(invariantsRow, 'invariants category row present');
        const invariantsToggle = invariantsRow!.querySelector('button');
        ok(invariantsToggle, 'invariants category expand button present');
        flushSync(() => {
          invariantsToggle!.click();
        });
        ok(text().includes('Inv_TypeOK'), 'invariant items render after expanding');
        ok(!text().includes('TLC-OK'), 'fabricated TLC-OK badges are gone');

        const tlcRow = exactTextDiv(container, 'TLC Model Checker');
        ok(tlcRow, 'TLC category row present');
        const tlcToggle = tlcRow!.querySelector('button');
        ok(tlcToggle, 'TLC category expand button present');
        flushSync(() => {
          tlcToggle!.click();
        });
        ok(
          text().includes('No verification result available'),
          'neutral TLC status entry renders',
        );
        ok(text().includes('TLC Property: Deadlock-Free'), 'neutral TLC property entry renders');
        ok(text().includes('TLC Property: Liveness <>[](committed)'), 'neutral liveness entry renders');
        ok(!text().includes('4,892'), 'no fabricated explored-state count');
        ok(!text().includes('BFS depth 14'), 'no fabricated BFS depth');
        ok(!text().includes('PASSED'), 'no fabricated PASSED badge');
        ok(!text().includes('SATISFIED'), 'no fabricated SATISFIED badge');
        ok(!text().includes('TLC-OK'), 'no fabricated TLC-OK badge');
        flushSync(() => {
          root.unmount();
        });
        logs.push(
          'dom: UniversalNavigator Aegis lens shows neutral navigation entries with no fake TLC results',
        );
      } finally {
        container.remove();
      }
    }
    // ── Group H: generative compiler carries no fake provenance ──
    {
      const compiler = new GenerativeViewSpecCompiler();
      const defaultInstance = compiler.compileQuery(
        'Show me the Aegis State Machine for Governed Director',
        { themeId: 'theme-dark' },
      );
      equal(defaultInstance.envelope, 'demo', 'default compile envelope is demo');
      equal(defaultInstance.widgetType, 'aegis-state-machine', 'Aegis query still compiles');
      ok(
        defaultInstance.sections.every(
          (s) => s.sourceServerId === undefined && s.runId === undefined && s.digest === undefined,
        ),
        'default compile invents no source/runId/digest',
      );
      ok(
        defaultInstance.sections.every((s) =>
          s.caption.includes('DEMO · fixture · non-authoritative'),
        ),
        'default compile captions are labeled demo fixtures',
      );
      const defaultJson = JSON.stringify(defaultInstance);
      for (const fake of [
        'sha256',
        '4f9e',
        '0x89ab',
        '4,892',
        'wr-aegis-4892',
        'tlc-run-901',
        'e3b0c442',
        'sha256-4f9e20b1',
        'sha256-89ab1029',
        'sha256-e3b0c442',
        'sha256-4b8a991c',
        'sha256-7c9e1102',
        'sha256-91ab440e',
        'sha256-pending',
        'sha256-4b8a',
        'wr-9821',
        'wr-9822',
        'wr-conduit-104',
        'wr-nebula-3102',
        'peb-governance-srv',
        'aegis-tlc-verifier',
        'node-agent-01',
        'topology-telemetry-srv',
        'conduit-wrp-srv',
        'nebula-mcp-srv',
        'satisfied',
        'zero deadlocks',
        'dual-run verification',
        'witnessed agent record',
      ]) {
        ok(!defaultJson.includes(fake), `default Aegis compile has no ${fake}`);
      }

      const states = defaultInstance.stateMachinePayload?.states ?? [];
      equal(states.length, 4, 'Aegis state machine still has four states');
      for (const state of states) {
        for (const invariant of state.invariants ?? []) {
          ok(!('satisfied' in invariant), 'default invariants carry no satisfied claim');
        }
      }
      const variableValue = (stateId: string, name: string) =>
        states
          .find((s) => s.id === stateId)
          ?.variables?.find((v) => v.name === name)?.value;
      equal(variableValue('s_admitted', 'active_receipt'), 'UNSET', 'active_receipt is symbolic');
      equal(variableValue('s_evaluating', 'vision_readset'), 'UNSET', 'vision_readset is symbolic');
      equal(
        variableValue('s_evaluating', 'guard_evals'),
        '{g1: UNSET, g2: UNSET, g3: UNSET}',
        'guard evals are symbolic',
      );
      equal(variableValue('s_admitted', 'admission_nonce'), 'UNSET', 'admission nonce is symbolic');
      ok(!defaultInstance.explanation.includes('4,892'), 'Aegis explanation makes no TLC count claim');

      const supplied = compiler.compileQuery(
        'Show me the Aegis State Machine for Governed Director',
        {
          envelope: 'live',
          serverStatus: 'complete',
          themeId: 'theme-dark',
          sourceServerId: 'real-srv',
          runId: 'real-run',
          digest: 'real-digest',
        },
      );
      equal(supplied.envelope, 'live', 'explicit live envelope passes through');
      ok(
        supplied.sections.every(
          (s) =>
            s.sourceServerId === 'real-srv' && s.runId === 'real-run' && s.digest === 'real-digest',
        ),
        'explicit source/runId/digest pass through unchanged',
      );
      ok(
        supplied.sections[0]!.caption.includes('LIVE · source=real-srv · runId=real-run'),
        'live caption uses supplied runId',
      );

      const demoWithProvenance = compiler.compileQuery(
        'Inspect storage health gauges and heterogeneous sparkline',
        {
          envelope: 'demo',
          serverStatus: 'complete',
          themeId: 'theme-dark',
          sourceServerId: 'real-srv',
          runId: 'real-run',
          digest: 'real-digest',
        },
      );
      equal(demoWithProvenance.envelope, 'demo', 'explicit demo envelope stays demo');
      ok(
        demoWithProvenance.sections.every(
          (s) => s.sourceServerId === undefined && s.runId === undefined && s.digest === undefined,
        ),
        'demo compile drops supplied source/runId/digest from section records',
      );
      ok(
        demoWithProvenance.sections.every((s) =>
          s.caption.includes('DEMO · fixture · non-authoritative'),
        ),
        'demo compile keeps the fixture caption with provenance options supplied',
      );
      const demoWithProvenanceJson = JSON.stringify(demoWithProvenance);
      for (const value of ['real-srv', 'real-run', 'real-digest']) {
        ok(!demoWithProvenanceJson.includes(value), `demo compile serializes no ${value}`);
      }

      const anchored = formatSectionProvenanceCaption({
        envelope: 'live',
        serverStatus: 'complete',
        sourceServerId: 'real-srv',
        generatedAt: '2026-10-16T00:00:00Z',
      });
      ok(
        anchored.includes('LIVE · source=real-srv · anchor=unavailable'),
        'live caption without runId/digest shows unavailable anchor',
      );
      const anchoredDigest = formatSectionProvenanceCaption({
        envelope: 'degraded',
        serverStatus: 'stale',
        sourceServerId: 'real-srv',
        digest: 'real-digest',
        generatedAt: '2026-10-16T00:00:00Z',
      });
      ok(
        anchoredDigest.includes('DEGRADED (STALE) · source=real-srv · digest=real-digest'),
        'degraded caption uses supplied digest',
      );

      const defaultMetrics = compiler.compileQuery(
        'Inspect storage health gauges and heterogeneous sparkline',
        { themeId: 'theme-dark' },
      );
      equal(defaultMetrics.envelope, 'demo', 'default metrics compile is demo');
      ok(
        defaultMetrics.sections.every((s) => s.digest === undefined && s.runId === undefined),
        'default metrics compile invents no digest/runId',
      );
      const metricsJson = JSON.stringify(defaultMetrics);
      for (const fake of ['sha256', 'wr-9821', 'wr-9822', 'e3b0c442', 'node-agent-01', 'topology-telemetry-srv']) {
        ok(!metricsJson.includes(fake), `default metrics compile has no ${fake}`);
      }

      for (const query of [
        'Show me conduit plan kanban',
        'Show me agent record audit stream',
      ]) {
        const instance = compiler.compileQuery(query, { themeId: 'theme-dark' });
        equal(instance.envelope, 'demo', `${query} defaults to demo`);
        const json = JSON.stringify(instance);
        for (const fake of ['sha256', 'wr-conduit-104', 'wr-nebula-3102', 'conduit-wrp-srv', 'nebula-mcp-srv']) {
          ok(!json.includes(fake), `${query} has no ${fake}`);
        }
      }

      let ungroundedRejected = false;
      try {
        compiler.compileQuery('Show me the Aegis State Machine for Governed Director', {
          envelope: 'live',
          serverStatus: 'complete',
          themeId: 'theme-dark',
        });
      } catch (err) {
        ungroundedRejected = String(err).includes('UNGROUNDED_DATA_VIOLATION');
      }
      ok(ungroundedRejected, 'live without source still throws UNGROUNDED_DATA_VIOLATION');

      // Generative viewer mounted: defaults are demo and relabeled presets.
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      try {
        flushSync(() => {
          root.render(createElement(GenerativeResponseViewer, {}));
        });
        const viewerText = () => container.textContent ?? '';
        ok(viewerText().includes('Aegis State Machine (DEMO)'), 'viewer preset is relabeled DEMO');
        ok(viewerText().includes('Refusal Demo (F-1)'), 'viewer refusal preset is relabeled');
        ok(
          !viewerText().includes('Aegis State Machine (LIVE)'),
          'viewer shows no LIVE preset label',
        );
        ok(
          viewerText().includes('DEMO · fixture · non-authoritative'),
          'viewer default render is labeled demo',
        );
        ok(!/sha256:/i.test(viewerText()), 'viewer renders no sha256 digest');
        ok(!viewerText().includes('4f9e'), 'viewer renders no fixture receipt digest');
        ok(!viewerText().includes('0x89ab'), 'viewer renders no fixture read-set ref');
        ok(!viewerText().includes('4,892'), 'viewer renders no explored-state count');
        ok(!viewerText().includes('wr-aegis-4892'), 'viewer renders no fixture runId');
        ok(!viewerText().includes('UNSET') === false, 'viewer shows symbolic UNSET values');
        flushSync(() => {
          root.unmount();
        });
        logs.push(
          'compile: generative compiler honesty, viewer demo defaults, supplied provenance pass-through',
        );
      } finally {
        container.remove();
      }
    }

    // ── Group I: viewer passes real provenance or renders ungrounded state ──
    {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      const setSelectedEnvelope = (value: string) => {
        const select = container.querySelector<HTMLSelectElement>('[aria-label="Epistemic Envelope"]');
        ok(select, 'envelope select present');
        flushSync(() => setSelectValue(window, select!, value));
      };
      try {
        flushSync(() => {
          root.render(
            createElement(GenerativeResponseViewer, {
              sourceServerId: 'feed-source-srv',
              runId: 'feed-run-1',
              digest: 'sha256:feeddigest',
            }),
          );
        });
        await settle();
        const demoSection = container.querySelector<HTMLElement>(
          '[data-testid="section-provenance-sec_aegis_authority"]',
        );
        ok(demoSection, 'viewer default demo section renders with provenance props supplied');
        ok(
          (demoSection!.textContent ?? '').includes('DEMO · fixture · non-authoritative'),
          'viewer demo caption stays a fixture caption',
        );
        const demoViewerText = container.textContent ?? '';
        for (const value of ['feed-source-srv', 'feed-run-1', 'sha256:feeddigest']) {
          ok(
            !demoViewerText.includes(value),
            `viewer demo mode does not display supplied provenance ${value}`,
          );
        }
        setSelectedEnvelope('live:complete');
        await settle();
        const liveSection = container.querySelector<HTMLElement>(
          '[data-testid="section-provenance-sec_aegis_authority"]',
        );
        ok(liveSection, 'viewer renders a live section provenance footer');
        const liveText = liveSection!.textContent ?? '';
        ok(
          liveText.includes('LIVE · source=feed-source-srv · runId=feed-run-1'),
          'viewer live section uses supplied source and runId',
        );
        ok(!liveText.includes('anchor=unavailable'), 'supplied provenance has no unavailable anchor');
        ok(
          container.querySelector('[data-testid="ungrounded-provenance"]') === null,
          'sourced live mode is not ungrounded',
        );

        setSelectedEnvelope('degraded:stale');
        await settle();
        const degradedSection = container.querySelector<HTMLElement>(
          '[data-testid="section-provenance-sec_aegis_authority"]',
        );
        ok(degradedSection, 'viewer renders a degraded section provenance footer');
        const degradedText = degradedSection!.textContent ?? '';
        ok(
          degradedText.includes('DEGRADED (STALE) · source=feed-source-srv · runId=feed-run-1'),
          'viewer degraded section uses supplied source and runId',
        );
        ok(!degradedText.includes('digest='), 'viewer runId wins over digest on degraded caption');
      } finally {
        flushSync(() => {
          root.unmount();
        });
        container.remove();
      }

      const digestContainer = document.createElement('div');
      document.body.appendChild(digestContainer);
      const digestRoot = createRoot(digestContainer);
      try {
        flushSync(() => {
          digestRoot.render(
            createElement(GenerativeResponseViewer, {
              sourceServerId: 'feed-source-srv',
              digest: 'sha256:feeddigest',
            }),
          );
        });
        const select = digestContainer.querySelector<HTMLSelectElement>(
          '[aria-label="Epistemic Envelope"]',
        );
        ok(select, 'digest viewer envelope select present');
        flushSync(() => setSelectValue(window, select!, 'degraded:drift'));
        await settle();
        const digestSection = digestContainer.querySelector<HTMLElement>(
          '[data-testid="section-provenance-sec_aegis_authority"]',
        );
        ok(digestSection, 'digest viewer renders a degraded section footer');
        const digestText = digestSection!.textContent ?? '';
        ok(
          digestText.includes('DEGRADED (DRIFT) · source=feed-source-srv · digest=sha256:feeddigest'),
          'viewer degraded section uses supplied source and digest',
        );
        ok(!digestText.includes('anchor=unavailable'), 'supplied digest has no unavailable anchor');
      } finally {
        flushSync(() => {
          digestRoot.unmount();
        });
        digestContainer.remove();
      }
      logs.push('viewer: supplied provenance renders real live/degraded captions');
    }

    // ── Group J: missing or blank provenance renders coded ungrounded state ──
    {
      const container = document.createElement('div');
      document.body.appendChild(container);
      const root = createRoot(container);
      const setSelectedEnvelope = (value: string) => {
        const select = container.querySelector<HTMLSelectElement>('[aria-label="Epistemic Envelope"]');
        ok(select, 'envelope select present');
        flushSync(() => setSelectValue(window, select!, value));
      };
      try {
        flushSync(() => {
          root.render(createElement(GenerativeResponseViewer, {}));
        });
        setSelectedEnvelope('live:complete');
        await settle();
        const ungrounded = container.querySelector<HTMLElement>(
          '[data-testid="ungrounded-provenance"]',
        );
        ok(ungrounded, 'live without provenance renders the ungrounded state');
        const ungroundedText = ungrounded!.textContent ?? '';
        ok(ungroundedText.includes('UNGROUNDED'), 'ungrounded badge present');
        ok(
          ungroundedText.includes('source=unavailable') &&
            ungroundedText.includes('anchor=unavailable'),
          'ungrounded state names unavailable source and anchor',
        );
        equal(ungrounded!.getAttribute('data-envelope'), 'live', 'ungrounded state names live envelope');
        equal(
          container.querySelectorAll('[data-testid^="section-provenance-"]').length,
          0,
          'no section provenance renders while ungrounded',
        );
        equal(
          container.querySelector('[data-testid="composite-provenance-summary"]'),
          null,
          'no stale composite summary renders while ungrounded',
        );
        ok(
          !(container.textContent ?? '').includes('LIVE · source='),
          'no fabricated live caption renders while ungrounded',
        );

        setSelectedEnvelope('degraded:stale');
        await settle();
        const degraded = container.querySelector<HTMLElement>(
          '[data-testid="ungrounded-provenance"]',
        );
        ok(degraded, 'degraded without provenance stays ungrounded');
        equal(degraded!.getAttribute('data-status'), 'stale', 'ungrounded state names degraded status');

        setSelectedEnvelope('demo:unknown');
        await settle();
        equal(
          container.querySelector('[data-testid="ungrounded-provenance"]'),
          null,
          'ungrounded state clears when returning to demo',
        );
        const demoSection = container.querySelector<HTMLElement>(
          '[data-testid="section-provenance-sec_aegis_authority"]',
        );
        ok(demoSection, 'demo section renders again');
        ok(
          (demoSection!.textContent ?? '').includes('DEMO · fixture · non-authoritative'),
          'demo caption remains honest after leaving ungrounded state',
        );
      } finally {
        flushSync(() => {
          root.unmount();
        });
        container.remove();
      }

      const blankContainer = document.createElement('div');
      document.body.appendChild(blankContainer);
      const blankRoot = createRoot(blankContainer);
      try {
        flushSync(() => {
          blankRoot.render(
            createElement(GenerativeResponseViewer, { sourceServerId: '   ' }),
          );
        });
        const select = blankContainer.querySelector<HTMLSelectElement>(
          '[aria-label="Epistemic Envelope"]',
        );
        ok(select, 'blank-source viewer envelope select present');
        flushSync(() => setSelectValue(window, select!, 'live:complete'));
        await settle();
        ok(
          blankContainer.querySelector('[data-testid="ungrounded-provenance"]') !== null,
          'whitespace-only source is treated as missing provenance',
        );
      } finally {
        flushSync(() => {
          blankRoot.unmount();
        });
        blankContainer.remove();
      }
      logs.push('viewer: missing or blank provenance renders coded ungrounded state, demo recovers');
    }
  });

  return { allPassed: true, logs };
}
