import React, { useState } from 'react';

/**
 * WorkRequest reducer board (Tier 5 #4, fixture-first).
 *
 * A read-only board derived from the canonical WorkRequest model
 * (`nexus/python/conduit/work_request.py`): the `WorkRequestExecutionState`
 * statuses (`pending|decomposed|in_progress|blocked|validating|completed|failed`)
 * plus the decomposition steps and their dependency edges.
 *
 * Reduction framing (per `nexus/docs/cross-subsystem-event-bus-analysis.md`):
 * work-request events are emitted, reduced into the seven canonical statuses,
 * and distributed as the board columns. "Reduced" here means grouping each
 * request by its execution status and summarising step progress — not a
 * live DCO fetch. Data is props-only: no endpoint, no network I/O, no
 * mount-time effects; SSR output is a pure function of the props.
 *
 * Plain relic, never a host: declares no `CompositionSchema` and binds no
 * `SlotHost` slots.
 */

export type WorkRequestStatus =
  | 'pending'
  | 'decomposed'
  | 'in_progress'
  | 'blocked'
  | 'validating'
  | 'completed'
  | 'failed';

export const WORK_REQUEST_STATUSES: readonly WorkRequestStatus[] = [
  'pending',
  'decomposed',
  'in_progress',
  'blocked',
  'validating',
  'completed',
  'failed',
] as const;

export interface WorkRequestStepSummary {
  id: string;
  description: string;
  dependencies: readonly string[];
  type: 'analysis' | 'generation' | 'transformation' | 'validation' | 'execution';
}

export interface WorkRequestSummary {
  id: string;
  title: string;
  status: WorkRequestStatus;
  currentStep?: string | null;
  progress?: number | null;
  retries?: number | null;
  errorState?: string | null;
  steps: readonly WorkRequestStepSummary[];
}

export interface WorkRequestColumn {
  status: WorkRequestStatus;
  requests: readonly WorkRequestSummary[];
  count: number;
}

export interface WorkRequestReduction {
  columns: readonly WorkRequestColumn[];
  total: number;
  byStatus: Readonly<Record<WorkRequestStatus, number>>;
  blockedIds: readonly string[];
  failedIds: readonly string[];
  averageProgress: number;
}

/** Group requests by canonical status and summarise step progress. Pure. */
export function reduceWorkRequests(
  requests: readonly WorkRequestSummary[],
): WorkRequestReduction {
  const byStatus: Record<WorkRequestStatus, number> = {
    pending: 0,
    decomposed: 0,
    in_progress: 0,
    blocked: 0,
    validating: 0,
    completed: 0,
    failed: 0,
  };
  for (const request of requests) byStatus[request.status] += 1;

  const columns = WORK_REQUEST_STATUSES.map((status) => {
    const columnRequests = requests.filter((request) => request.status === status);
    return { status, requests: columnRequests, count: columnRequests.length } as WorkRequestColumn;
  });

  const progresses = requests
    .map((request) => request.progress ?? 0)
    .filter((value) => Number.isFinite(value));
  const averageProgress = progresses.length
    ? Math.round((progresses.reduce((sum, value) => sum + value, 0) / progresses.length) * 100) / 100
    : 0;

  return {
    columns,
    total: requests.length,
    byStatus,
    blockedIds: requests.filter((request) => request.status === 'blocked').map((request) => request.id),
    failedIds: requests.filter((request) => request.status === 'failed').map((request) => request.id),
    averageProgress,
  };
}

const STATUS_LABELS: Readonly<Record<WorkRequestStatus, string>> = {
  pending: 'Pending',
  decomposed: 'Decomposed',
  in_progress: 'In progress',
  blocked: 'Blocked',
  validating: 'Validating',
  completed: 'Completed',
  failed: 'Failed',
};

export interface WorkRequestReducerBoardProps {
  /** Work requests to reduce, in caller-supplied order. */
  requests?: readonly WorkRequestSummary[];
  /** Selected request id; controlled. Omit for no selection. */
  selection?: string | null;
  onSelectionChange?: (id: string | null) => void;
  envelope?: 'live' | 'degraded' | 'refusal' | 'unknown' | 'demo';
  title?: string;
  className?: string;
}

export const WorkRequestReducerBoard: React.FC<WorkRequestReducerBoardProps> = ({
  requests,
  selection: selectionProp,
  onSelectionChange,
  envelope = 'demo',
  title = 'WorkRequest Reducer Board',
  className,
}) => {
  const source = requests ?? sampleWorkRequests();
  const reduction = reduceWorkRequests(source);

  // Uncontrolled fallback (visual QA 2026-12-03): the catalog host renders
  // this relic without a change handler, which used to make every click a
  // silent no-op. When a handler is supplied the component stays controlled;
  // when it is absent, selection is owned internally so rows respond.
  const controlled = onSelectionChange !== undefined;
  const [internalSelection, setInternalSelection] = useState<string | null>(selectionProp ?? null);
  const selection = controlled ? (selectionProp ?? null) : internalSelection;

  const select = (id: string) => {
    const next = selection === id ? null : id;
    if (controlled) {
      onSelectionChange?.(next);
    } else {
      setInternalSelection(next);
    }
  };

  return (
    <div
      data-relic="WorkRequestReducerBoard"
      data-envelope={envelope}
      data-selection={selection ?? 'none'}
      data-total={reduction.total}
      className={`flex w-full flex-col gap-2 ${className ?? ''}`}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-surface/60 px-2 py-1.5">
        <span className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
          {title}
        </span>
        <div className="flex items-center gap-3 font-mono text-[10px] text-muted-foreground">
          <span data-metric="pending">{reduction.byStatus.pending} pending</span>
          <span data-metric="in-progress">{reduction.byStatus.in_progress} in progress</span>
          <span data-metric="blocked">{reduction.byStatus.blocked} blocked</span>
          <span data-metric="completed">{reduction.byStatus.completed} completed</span>
          <span data-metric="failed">{reduction.byStatus.failed} failed</span>
        </div>
      </header>

      {reduction.total === 0 ? (
        <p data-empty="true" className="rounded border border-border/60 px-2 py-1.5 text-[11px] text-muted-foreground">
          No work requests to reduce.
        </p>
      ) : (
        <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(170px,100%),1fr))]">
          {reduction.columns.map((column) => (
            <section
              key={column.status}
              data-column={column.status}
              data-count={column.count}
              aria-label={STATUS_LABELS[column.status]}
              className="rounded-lg border border-border/60 bg-surface/40 p-2"
            >
              <h3 className="font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
                {STATUS_LABELS[column.status]} ({column.count})
              </h3>
              <ul className="mt-1 flex flex-col gap-1">
                {column.requests.map((request) => {
                  const isSelected = selection === request.id;
                  return (
                    <li key={request.id}>
                      <button
                        type="button"
                        data-request-id={request.id}
                        data-selected={isSelected ? 'true' : 'false'}
                        onClick={() => select(request.id)}
                        className="w-full rounded border border-border/60 px-1.5 py-1 text-left text-[11px] hover:border-foreground/40"
                      >
                        <span className="block font-medium">{request.title}</span>
                        <span className="block font-mono text-[10px] text-muted-foreground">
                          {request.steps.length} steps
                          {request.progress != null ? ` · ${Math.round(request.progress * 100)}%` : ''}
                          {request.currentStep ? ` · at ${request.currentStep}` : ''}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};

/** Fixture-first sample: canonical statuses with step dependencies, no live DCO. */
export function sampleWorkRequests(): WorkRequestSummary[] {
  return [
    {
      id: 'wr-1',
      title: 'Nested occupant emission',
      status: 'completed',
      progress: 1,
      steps: [
        { id: 's1', description: 'Canonical nests field', dependencies: [], type: 'analysis' },
        { id: 's2', description: 'Emit nested occupants', dependencies: ['s1'], type: 'generation' },
      ],
    },
    {
      id: 'wr-2',
      title: 'Slot guards pinned read-set',
      status: 'completed',
      progress: 1,
      steps: [{ id: 's1', description: 'Pin the read-set', dependencies: [], type: 'analysis' }],
    },
    {
      id: 'wr-3',
      title: 'WorkRequest reducer board',
      status: 'in_progress',
      progress: 0.5,
      currentStep: 's2',
      steps: [
        { id: 's1', description: 'Canonical status set', dependencies: [], type: 'analysis' },
        { id: 's2', description: 'Fixture-first board', dependencies: ['s1'], type: 'generation' },
        { id: 's3', description: 'Reachability proof', dependencies: ['s2'], type: 'validation' },
      ],
    },
    {
      id: 'wr-4',
      title: 'Gestalt pressure tables port',
      status: 'pending',
      progress: 0,
      steps: [{ id: 's1', description: 'Port three tables', dependencies: [], type: 'execution' }],
    },
    {
      id: 'wr-5',
      title: 'Awaiting KPI contract',
      status: 'blocked',
      progress: 0,
      errorState: 'no named KPI source',
      steps: [{ id: 's1', description: 'Name KPI and disagreement feeds', dependencies: [], type: 'analysis' }],
    },
    {
      id: 'wr-6',
      title: 'Legacy hover intent',
      status: 'failed',
      progress: 0,
      retries: 2,
      errorState: 'superseded by pointer events',
      steps: [{ id: 's1', description: 'Hover-only entry', dependencies: [], type: 'execution' }],
    },
  ];
}
