/**
 * Provenance honesty: no fabricated lineage digests, sha256 strings, gauges, or
 * telemetry in SurfaceRecomposedView and DockableTelemetryDrawer.
 *
 * The suite mounts the shell and the drawer in a happy-dom window and drives
 * them with real events:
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
 *    Copy JSON payload, while an absent prop keeps the empty state.
 *
 * Scoping: assertions read the mounted container, not the document, and the
 * out-of-scope Aegis relic and ViewSpecStudioView content is never asserted on.
 */

import { createElement } from 'react';
import { Window } from 'happy-dom';

import { SurfaceRecomposedView } from '../SurfaceRecomposedView';
import {
  DockableTelemetryDrawer,
  type ReadParityTelemetry,
} from '../../components/bottom-pane/DockableTelemetryDrawer';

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
  });

  return { allPassed: true, logs };
}
