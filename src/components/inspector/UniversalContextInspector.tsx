import React, { useEffect, useState } from 'react';
import {
  FileText,
  Shield,
  Layers,
  Database,
  Fingerprint,
  Edit3,
  ExternalLink,
  CheckCircle,
  AlertCircle,
  Copy,
  Check,
  Code,
  Tag,
  Clock,
  Key,
  Save,
} from 'lucide-react';
import { EpistemicEnvelope } from '../../surface/types';
import type {
  SurfaceFeedKind,
  SurfaceFeedProvenance,
} from '../../surface/core/surfaceFeed';
import {
  InspectorStorageError,
  saveInspectorRecord,
  type InspectorRecordStorage,
} from '../../surface/core/surfaceInspectorRecords';
import { GovernedMutationAffordance } from '../dialogs/GovernedMutationAffordance';

export interface UniversalInspectorEntity {
  id: string;
  name: string;
  type: 'vfs-file' | 'vfs-dir' | 'sol-concept' | 'aegis-state' | 'shrapnel-entity' | 'tla-state' | 'tla-invariant' | 'tla-transition' | 'uml-class' | 'generic';
  envelope?: EpistemicEnvelope;
  properties: Record<string, unknown>;
  lineageDigest?: string;
  sourceServerId?: string;
  runId?: string;
  digest?: string;
}

export interface UniversalContextInspectorProps {
  entity?: UniversalInspectorEntity | null;
  onMutationCommitted?: (entityId: string, newName: string) => void;
  className?: string;
  /** Active live-feed kind, recorded for traceability when saving a live record. */
  feedKind?: SurfaceFeedKind | null;
  /** Test seam for record persistence; production omits it and uses window.localStorage. */
  recordStorage?: InspectorRecordStorage;
}

type SaveNotice =
  | { kind: 'saved'; message: string }
  | { kind: 'error'; message: string };

export const UniversalContextInspector: React.FC<UniversalContextInspectorProps> = ({
  entity,
  onMutationCommitted,
  className = '',
  feedKind = null,
  recordStorage,
}) => {
  const [isRenameOpen, setIsRenameOpen] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [saveNotice, setSaveNotice] = useState<SaveNotice | null>(null);

  useEffect(() => {
    setSaveNotice(null);
  }, [entity]);

  if (!entity) {
    return (
      <div className={`bg-slate-900 border border-slate-800 rounded-2xl p-6 flex flex-col items-center justify-center text-center text-slate-500 font-mono text-xs ${className}`}>
        <Layers className="w-8 h-8 opacity-30 mb-2 text-slate-400" />
        <span className="font-semibold text-slate-400">Universal Context Inspector</span>
        <span className="text-[11px] text-slate-600 mt-1">Select an item in VFS, SOL, Aegis State Machine, or Shrapnel to inspect properties</span>
      </div>
    );
  }

  const envelope = entity.envelope ?? 'unknown';
  const liveProvenance: SurfaceFeedProvenance = {};
  if (envelope === 'live') {
    if (typeof entity.sourceServerId === 'string' && entity.sourceServerId.trim() !== '') {
      liveProvenance.sourceServerId = entity.sourceServerId;
    }
    if (typeof entity.runId === 'string' && entity.runId.trim() !== '') {
      liveProvenance.runId = entity.runId;
    }
    if (typeof entity.digest === 'string' && entity.digest.trim() !== '') {
      liveProvenance.digest = entity.digest;
    }
  }
  const provenanceRows: Array<{
    key: 'sourceServerId' | 'runId' | 'digest';
    label: string;
    value: string;
  }> = [];
  if (liveProvenance.sourceServerId !== undefined) {
    provenanceRows.push({
      key: 'sourceServerId',
      label: 'Source Server ID',
      value: liveProvenance.sourceServerId,
    });
  }
  if (liveProvenance.runId !== undefined) {
    provenanceRows.push({ key: 'runId', label: 'Run ID', value: liveProvenance.runId });
  }
  if (liveProvenance.digest !== undefined) {
    provenanceRows.push({
      key: 'digest',
      label: 'Digest (SHA-256)',
      value: liveProvenance.digest,
    });
  }

  const copyValue = (val: string, keyName: string) => {
    navigator.clipboard.writeText(val);
    setCopiedKey(keyName);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const handleSaveRecord = () => {
    const storage = recordStorage ?? window.localStorage;
    const savedAt = new Date().toISOString();
    const recordEnvelope = entity.envelope === 'live' ? 'live' : 'demo';
    try {
      const saved = saveInspectorRecord(
        storage,
        {
          name: `${entity.name} ${savedAt}`,
          type: entity.type,
          envelope: recordEnvelope,
          properties: { ...entity.properties },
          provenance: recordEnvelope === 'live' ? liveProvenance : {},
          ...(entity.lineageDigest ? { lineageDigest: entity.lineageDigest } : {}),
          feedKind: recordEnvelope === 'live' ? feedKind : null,
        },
        savedAt,
      );
      setSaveNotice({ kind: 'saved', message: `Saved. Record id: ${saved.id}` });
    } catch (error) {
      const message =
        error instanceof InspectorStorageError
          ? `${error.code}: ${error.message}`
          : error instanceof Error
            ? error.message
            : String(error);
      setSaveNotice({ kind: 'error', message });
    }
  };

  return (
    <div
      data-testid="universal-context-inspector"
      className={`bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden flex flex-col ${className}`}
    >
      {/* Header */}
      <div className="p-4 bg-slate-950/80 border-b border-slate-800 flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-[180px] space-y-1">
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 font-bold">
              {entity.type}
            </span>
            <span
              data-testid="inspector-envelope"
              className={`text-[9px] font-mono px-1.5 py-0.5 rounded uppercase font-bold border ${
                envelope === 'live'
                  ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                  : 'bg-violet-950/60 border-violet-500/40 text-violet-300'
              }`}
            >
              {envelope}
            </span>
          </div>
          <h3 className="break-words text-sm font-semibold text-slate-100 font-mono">
            {entity.name}
          </h3>
          <p className="break-all text-[11px] font-mono text-slate-500">
            ID: {entity.id}
          </p>
        </div>

        {/* Governed Action Trigger (Category B Mutation) + Saved Record */}
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <button
            onClick={handleSaveRecord}
            aria-label="Save Inspector Record"
            data-testid="inspector-save-record"
            className="flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-semibold transition-colors border border-slate-700"
            title="Save this inspector selection as a browser-local record"
          >
            <Save className="w-3.5 h-3.5 text-sky-400" />
            <span>Save Record</span>
          </button>
          <button
            onClick={() => setIsRenameOpen(true)}
            className="flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-semibold transition-colors border border-slate-700"
            title="Trigger Governed Rename (Category B)"
          >
            <Edit3 className="w-3.5 h-3.5 text-emerald-400" />
            <span>Rename</span>
          </button>
        </div>
      </div>

      {saveNotice && (
        <div
          data-testid={
            saveNotice.kind === 'error' ? 'inspector-save-error' : 'inspector-save-status'
          }
          role={saveNotice.kind === 'error' ? 'alert' : 'status'}
          className={`px-4 py-2 font-mono text-[11px] border-b ${
            saveNotice.kind === 'error'
              ? 'bg-rose-950/40 border-rose-500/40 text-rose-200'
              : 'bg-emerald-950/40 border-emerald-500/40 text-emerald-200'
          }`}
        >
          {saveNotice.message}
        </div>
      )}

      {/* Property Cards */}
      <div className="p-4 space-y-3 flex-1 overflow-visible max-h-none xl:overflow-y-auto xl:max-h-[500px]">
        {/* Lineage Digest Card */}
        {entity.lineageDigest && (
          <div className="p-3 bg-slate-950/80 rounded-xl border border-slate-800 space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs font-mono text-slate-400">
              <span className="flex min-w-0 items-center gap-1.5">
                <Fingerprint className="w-3.5 h-3.5 text-slate-400" />
                Lineage Digest (SHA-256)
              </span>
              <button
                onClick={() => copyValue(entity.lineageDigest!, 'digest')}
                className="shrink-0 text-[10px] text-slate-400 hover:text-slate-200"
              >
                {copiedKey === 'digest' ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              </button>
            </div>
            <p className="text-[11px] font-mono text-slate-300 break-all">
              {entity.lineageDigest}
            </p>
          </div>
        )}

        {/* Feed Provenance Card (live entities with real provenance only) */}
        {provenanceRows.length > 0 && (
          <div
            data-testid="inspector-feed-provenance"
            className="p-3 bg-slate-950/80 rounded-xl border border-slate-800 space-y-2"
          >
            <div className="flex items-center gap-1.5 text-xs font-mono text-slate-300 font-semibold">
              <Database className="w-3.5 h-3.5 text-sky-400" />
              <span>Feed Provenance</span>
            </div>
            {provenanceRows.map((row) => (
              <div key={row.key} className="space-y-0.5">
                <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] font-mono text-slate-400">
                  <span className="min-w-0 break-words">{row.label}</span>
                  <button
                    onClick={() => copyValue(row.value, `provenance-${row.key}`)}
                    className="shrink-0 text-slate-400 hover:text-slate-200"
                    title={`Copy ${row.label}`}
                  >
                    {copiedKey === `provenance-${row.key}` ? (
                      <Check className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                  </button>
                </div>
                <p className="text-[11px] font-mono text-slate-200 break-all">{row.value}</p>
              </div>
            ))}
          </div>
        )}

        {/* Polymorphic Properties Card */}
        <div className="space-y-1.5">
          <label className="text-xs font-semibold text-slate-400 font-mono uppercase tracking-wider">
            Entity Properties
          </label>
          <div className="bg-slate-950/80 rounded-xl border border-slate-800 divide-y divide-slate-800/80 text-xs font-mono">
            {Object.entries(entity.properties).map(([k, v]) => {
              const valStr = typeof v === 'object' ? JSON.stringify(v) : String(v);
              return (
                <div key={k} className="p-2.5 flex flex-wrap items-start justify-between gap-1.5">
                  <span className="min-w-0 break-words text-slate-400 text-[11px]">{k}</span>
                  <div className="flex min-w-0 max-w-full items-start justify-end gap-1.5">
                    <span className="min-w-0 break-words text-right text-slate-200 text-[11px] font-medium">
                      {valStr}
                    </span>
                    <button
                      onClick={() => copyValue(valStr, k)}
                      className="shrink-0 text-slate-500 hover:text-slate-300"
                      title="Copy"
                    >
                      {copiedKey === k ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Epistemic Provenance Card */}
        <div className="p-3 bg-slate-950/60 rounded-xl border border-slate-800/80 space-y-1 text-xs font-mono text-slate-400">
          <div className="flex items-center gap-1.5 font-semibold text-slate-300">
            <Shield className="w-3.5 h-3.5 text-emerald-400" />
            <span>Epistemic Authority Model</span>
          </div>
          <p className="text-[11px] text-slate-500">
            Status: {envelope === 'live'
              ? 'Witnessed by server daemon'
              : envelope === 'demo'
                ? 'Demo / local fixture'
                : envelope === 'degraded'
                  ? 'Degraded — partial data'
                  : 'Envelope unknown — not witnessed'}
          </p>
        </div>
      </div>

      {/* Governed Mutation Affordance Modal */}
      <GovernedMutationAffordance
        isOpen={isRenameOpen}
        onClose={() => setIsRenameOpen(false)}
        title={`Governed Rename: ${entity.name}`}
        actionType="rename"
        targetId={entity.id}
        targetName={entity.name}
        targetType={entity.type}
        envelope={envelope}
        onCommit={async (req, receipt) => {
          const newName = String(req.parameters.targetName || entity.name);
          onMutationCommitted?.(entity.id, newName);
          return { success: true };
        }}
      />
    </div>
  );
};
