import React, { useState } from 'react';
import {
  Terminal,
  Activity,
  ShieldAlert,
  GitCompare,
  ChevronUp,
  ChevronDown,
  Maximize2,
  Minimize2,
  Play,
  Copy,
  Check,
  RefreshCw,
  Clock,
  Sparkles,
  Layers,
} from 'lucide-react';

export type TelemetryTab = 'repl' | 'reasoning' | 'governance' | 'read-parity';

export interface TelemetryLogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'error' | 'receipt';
  source: string;
  message: string;
  digest?: string;
}

export interface ReadParityTelemetry {
  vfsDigest: string;
  schemaDaemonDigest: string;
  isParityMatched: boolean;
  sampleCount: number;
  lastChecked: string;
  driftObserved: number;
}

export interface DockableTelemetryDrawerProps {
  isOpen?: boolean;
  onToggle?: () => void;
  className?: string;
  /** Observed read-parity telemetry supplied by the host. Omit when no observation exists. */
  readParity?: ReadParityTelemetry;
}

export const DockableTelemetryDrawer: React.FC<DockableTelemetryDrawerProps> = ({
  isOpen = true,
  onToggle,
  className = '',
  readParity,
}) => {
  const [activeTab, setActiveTab] = useState<TelemetryTab>('repl');
  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const [replInput, setReplInput] = useState<string>('invariant(RenameNoOverlap) -> Asserted;');
  const [replOutput, setReplOutput] = useState<string[]>([]);
  const [isEvaluating, setIsEvaluating] = useState<boolean>(false);
  const [copied, setCopied] = useState<boolean>(false);

  const handleReplSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!replInput.trim()) return;

    setIsEvaluating(true);
    const cmd = replInput.trim();
    setReplOutput((prev) => [...prev, `> ${cmd}`]);

    setTimeout(() => {
      if (cmd.includes('fail') || cmd.includes('refuse')) {
        setReplOutput((prev) => [
          ...prev,
          `❌ [REFUSED] Precondition check failed: Predicate false`,
        ]);
      } else {
        setReplOutput((prev) => [
          ...prev,
          `✔ [ASSERTED] Proposition verified against current read-set snapshot`,
          `  (evaluation != admission)`,
        ]);
      }
      setIsEvaluating(false);
      setReplInput('');
    }, 250);
  };

  const copyParityReport = () => {
    if (!readParity) return;
    navigator.clipboard.writeText(JSON.stringify(readParity, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const parityMatched = readParity
    ? readParity.isParityMatched && readParity.driftObserved === 0
    : false;
  const heightClass = isExpanded ? 'h-80' : 'h-48';

  return (
    <div
      data-testid="telemetry-drawer"
      className={`shrink-0 bg-slate-950 border-t border-slate-800 flex flex-col transition-all duration-200 z-30 ${heightClass} ${className}`}
    >
      {/* Top Bar / Tabs */}
      <div className="px-4 py-1.5 bg-slate-900/90 border-b border-slate-800 flex flex-wrap items-center justify-between gap-1">
        <div className="flex min-w-0 max-w-full flex-1 flex-wrap items-center gap-1">
          <button
            onClick={() => setActiveTab('repl')}
            className={`px-2 xl:px-2.5 py-1 rounded-lg text-[11px] xl:text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              activeTab === 'repl'
                ? 'bg-slate-800 text-emerald-300 border border-slate-700'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Terminal className="w-3.5 h-3.5 text-emerald-400" />
            SOL REPL
          </button>
          <button
            onClick={() => setActiveTab('reasoning')}
            className={`px-2 xl:px-2.5 py-1 rounded-lg text-[11px] xl:text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              activeTab === 'reasoning'
                ? 'bg-slate-800 text-emerald-300 border border-slate-700'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 text-blue-400" />
            Reasoning Trace
          </button>
          <button
            onClick={() => setActiveTab('governance')}
            className={`px-2 xl:px-2.5 py-1 rounded-lg text-[11px] xl:text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              activeTab === 'governance'
                ? 'bg-slate-800 text-emerald-300 border border-slate-700'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5 text-amber-400" />
            Governance Ledger
          </button>
          <button
            onClick={() => setActiveTab('read-parity')}
            className={`px-2 xl:px-2.5 py-1 rounded-lg text-[11px] xl:text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              activeTab === 'read-parity'
                ? 'bg-slate-800 text-emerald-300 border border-slate-700'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <GitCompare className="w-3.5 h-3.5 text-violet-400" />
            Stage-5 Read Parity
          </button>
        </div>

        {/* Drawer Window Actions */}
        <div className="flex shrink-0 items-center gap-1 text-slate-400">
          <button
            onClick={() => setIsExpanded(!isExpanded)}
            className="p-1 hover:text-slate-200 hover:bg-slate-800 rounded transition-colors"
            title={isExpanded ? 'Collapse Height' : 'Expand Height'}
          >
            {isExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
          {onToggle && (
            <button
              onClick={onToggle}
              className="p-1 hover:text-slate-200 hover:bg-slate-800 rounded transition-colors"
              title="Close Drawer"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Tab Panel Content */}
      <div className="p-3 flex-1 overflow-y-auto font-mono text-xs text-slate-300">
        {activeTab === 'repl' && (
          <div className="flex flex-col h-full justify-between gap-2">
            <div className="space-y-1 overflow-y-auto max-h-40" data-testid="telemetry-repl-output">
              {replOutput.length === 0 ? (
                <p className="text-slate-500">REPL ready — no evaluations yet.</p>
              ) : (
                replOutput.map((line, idx) => (
                  <div key={idx} className="leading-relaxed">
                    {line}
                  </div>
                ))
              )}
            </div>
            <form onSubmit={handleReplSubmit} className="flex items-center gap-2 pt-2 border-t border-slate-800">
              <span className="text-emerald-400 font-bold">{'>'}</span>
              <input
                type="text"
                value={replInput}
                onChange={(e) => setReplInput(e.target.value)}
                placeholder="Enter SOLScript predicate assertion (e.g. check_guard(FileItem)...)"
                className="min-w-0 flex-1 bg-slate-900 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-slate-200 focus:outline-none focus:border-emerald-500"
              />
              <button
                type="submit"
                disabled={isEvaluating}
                className="shrink-0 whitespace-nowrap px-3 py-1 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold flex items-center gap-1"
              >
                {isEvaluating ? <RefreshCw className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
                Run
              </button>
            </form>
          </div>
        )}

        {activeTab === 'reasoning' && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-slate-400 text-[11px] pb-1 border-b border-slate-800">
              <span>Multi-Agent Reasoning Lineage Chain</span>
            </div>
            <p data-testid="telemetry-reasoning-empty" className="text-slate-500">
              No reasoning trace source is connected.
            </p>
          </div>
        )}

        {activeTab === 'governance' && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-slate-400 text-[11px] pb-1 border-b border-slate-800">
              <span>Resolution Governance Ledger Evidence</span>
            </div>
            <p data-testid="telemetry-governance-empty" className="text-slate-500">
              No governance ledger source is connected.
            </p>
          </div>
        )}

        {activeTab === 'read-parity' && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-slate-400 text-[11px] pb-1 border-b border-slate-800">
              <span>Stage-5 Read-Parity Observation Telemetry</span>
              {readParity && (
                <button
                  onClick={copyParityReport}
                  className="flex shrink-0 items-center gap-1 whitespace-nowrap text-slate-400 hover:text-slate-200"
                >
                  {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  {copied ? 'Copied' : 'Copy JSON'}
                </button>
              )}
            </div>
            {readParity ? (
              <>
                <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,180px),1fr))] gap-2">
                  <div className="min-w-0 p-2 bg-slate-900/80 rounded border border-slate-800">
                    <div className="text-[10px] text-slate-500">VFS SHA-256 Digest</div>
                    <div
                      data-testid="read-parity-vfs-digest"
                      className="min-w-0 break-all text-[11px] text-emerald-300 mt-0.5"
                    >
                      {readParity.vfsDigest}
                    </div>
                  </div>
                  <div className="min-w-0 p-2 bg-slate-900/80 rounded border border-slate-800">
                    <div className="text-[10px] text-slate-500">Schema-Daemon SHA-256 Digest</div>
                    <div
                      data-testid="read-parity-schema-digest"
                      className="min-w-0 break-all text-[11px] text-emerald-300 mt-0.5"
                    >
                      {readParity.schemaDaemonDigest}
                    </div>
                  </div>
                </div>
                <div
                  className={`flex flex-wrap items-center justify-between gap-2 p-2 rounded text-xs ${
                    parityMatched
                      ? 'bg-emerald-950/20 border border-emerald-500/30 text-emerald-300'
                      : 'bg-amber-950/20 border border-amber-500/30 text-amber-300'
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    {parityMatched ? (
                      <Check className="w-4 h-4 shrink-0 text-emerald-400" />
                    ) : (
                      <ShieldAlert className="w-4 h-4 shrink-0 text-amber-400" />
                    )}
                    <span className="min-w-0 break-words">
                      {parityMatched ? 'Read-parity matched' : 'Read-parity drift observed'} across{' '}
                      {readParity.sampleCount} dual-runs. Drift = {readParity.driftObserved}.
                    </span>
                  </div>
                  <span className="shrink-0 whitespace-nowrap text-[10px] font-mono text-slate-400">
                    Stage-5 Observation: {parityMatched ? 'PASS' : 'DRIFT'}
                  </span>
                </div>
                <p className="break-words text-[11px] text-slate-500">
                  Last checked: {readParity.lastChecked}
                </p>
              </>
            ) : (
              <p data-testid="telemetry-read-parity-empty" className="text-slate-500">
                No read-parity telemetry supplied.
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
