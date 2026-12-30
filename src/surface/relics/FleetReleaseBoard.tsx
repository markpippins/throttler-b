import { useState } from 'react';
import type { FleetReleaseController } from '../core/fleetReleaseContext';
import { type FleetReleaseSnapshot, reduceFleetReleaseSnapshot } from '../core/fleetReleaseClient';

const blank = reduceFleetReleaseSnapshot(null, null);
const labels = {
  canCreate: 'Create Candidate',
  canPromote: 'Promote',
  canHalt: 'Halt',
  canRollback: 'Rollback',
};
type Gate = keyof typeof labels;
const button = 'rounded border border-border px-3 py-1 hover:bg-primary/10 disabled:opacity-40';
export type FleetSelection = { service: string; host: string };
export interface FleetReleaseBoardProps {
  snapshot?: FleetReleaseSnapshot;
  controller?: Omit<FleetReleaseController, 'snapshot'>;
  onSelect?: (selection: FleetSelection) => void;
}
function OperatorActions(
  { snapshot, controller }: FleetReleaseBoardProps & { snapshot: FleetReleaseSnapshot },
) {
  const [gate, choose] = useState<Gate | null>(null);
  const { actions, status } = snapshot;
  const allowed = (key: Gate) =>
    !!controller && !controller.busy && actions[key] &&
    (snapshot.envelope === 'live' || snapshot.envelope === 'degraded');
  return (
    <footer className='space-y-2'>
      <div className='flex flex-wrap gap-2'>
        {(Object.keys(labels) as Gate[]).map((key) => (
          <button
            type='button'
            className={button}
            key={key}
            disabled={!allowed(key)}
            onClick={() => {
              controller?.clearActionError();
              choose(key);
            }}
          >
            {labels[key]}
          </button>
        ))}
      </div>
      {actions.disabledReasons.map((reason) => <p key={reason}>{reason}</p>)}
      {gate && controller && actions[gate] && (
        <form
          key={gate}
          className='flex flex-wrap items-end gap-2'
          onSubmit={async (event) => {
            event.preventDefault();
            if (!allowed(gate)) return;
            const field = (name: string) =>
              (event.currentTarget.elements.namedItem(name) as HTMLInputElement).value.trim();
            const ok = await (gate === 'canCreate'
              ? controller.createRelease({
                mergedSha: field('mergedSha'),
                requestedBy: field('requestedBy'),
              })
              : gate === 'canPromote'
              ? controller.promoteRelease({
                approvedBy: field('approvedBy'),
                expectedSourceSha: status?.release?.sourceSha,
              })
              : gate === 'canHalt'
              ? controller.haltRelease({ reason: field('reason') })
              : controller.rollbackRelease({
                reason: field('reason'),
                requestedBy: field('requestedBy'),
              }));
            if (ok) choose(null);
          }}
        >
          {(gate === 'canCreate'
            ? ['mergedSha', 'requestedBy']
            : gate === 'canPromote'
            ? ['approvedBy']
            : gate === 'canHalt'
            ? ['reason']
            : ['reason', 'requestedBy']).map((name) => (
              <label key={name}>
                {name}
                <input
                  className='block rounded border border-border bg-background p-1'
                  name={name}
                  required
                  pattern={name === 'mergedSha' ? '[a-f0-9]{7,64}' : '.*\\S.*'}
                  disabled={controller.busy}
                />
              </label>
            ))}
          <button className={button} disabled={!allowed(gate)}>Confirm {labels[gate]}</button>
          <button
            className={button}
            type='button'
            disabled={controller.busy}
            onClick={() => choose(null)}
          >
            Cancel
          </button>
        </form>
      )}
      {controller?.actionError && (
        <div role='alert'>
          {controller.actionError.code} · {controller.actionError.message}{' '}
          <button type='button' onClick={controller.clearActionError}>Dismiss</button>
        </div>
      )}
    </footer>
  );
}
export function FleetReleaseBoard(
  { snapshot = blank, controller, onSelect }: FleetReleaseBoardProps,
) {
  const { status, drain, counts } = snapshot;
  const hosts = [...snapshot.byHost.keys()];
  return (
    <section aria-label='Fleet Release Board' className='space-y-3 p-4 text-xs'>
      <header className='flex flex-wrap items-center gap-3'>
        <strong className='font-mono text-primary'>
          {(snapshot.envelope ?? 'unknown').toUpperCase()}
        </strong>
        {controller?.loading
          ? 'Loading fleet status'
          : status
          ? status.release?.releaseKey ?? 'No release'
          : 'Fleet Release Board'}
        <span>{status?.release?.status} {status?.generatedAt}</span>
        {controller && (
          <button className={button} type='button' onClick={controller.refresh}>Refresh</button>
        )}
      </header>
      {controller?.error && (
        <div role='alert'>{controller.error.code} · {controller.error.message}</div>
      )}
      {status?.halt.active && (
        <div role='alert' className='bg-red-500/15 p-2'>HALTED · {status.halt.reason}</div>
      )}
      <dl className='grid gap-2 sm:grid-cols-3'>
        {Object.entries({
          'Merged': snapshot.mergedSha,
          'Approved / Desired': snapshot.desiredSha,
          'Running across hosts': snapshot.runningShas.join(', '),
        }).map(([label, value]) => (
          <div key={label} className='rounded border border-border p-2'>
            <dt>{label}</dt>
            <dd className='break-all font-mono'>{value || 'Unknown'}</dd>
            <dd>
              {label === 'Merged'
                ? status?.merged.state
                : label === 'Approved / Desired'
                ? status?.approved.state
                : status?.running.state}
            </dd>
          </div>
        ))}
      </dl>
      {status && (
        <>
          <p>{Object.entries(counts).map(([key, n]) => key + ' ' + n).join(' · ')}</p>
          {status.waves.map((wave) => (
            <div key={wave.number} className='overflow-auto'>
              <h4 className='font-semibold'>Wave {wave.number} · {wave.purpose} · {wave.state}</h4>
              <table className='w-full text-left'>
                <thead>
                  <tr>
                    <th>Service</th>
                    {hosts.map((host) => (
                      <th key={host}>{host} {wave.hosts.find((h) => h.hostId === host)?.state}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {status.services.filter((s) => s.wave === wave.number).map((service) => (
                    <tr key={service.name} className='border-t border-border'>
                      <th>{service.name} · {service.health}</th>
                      {hosts.map((host) => {
                        const { row, receipts = [] } =
                          snapshot.matrix.get(service.name)?.get(host) ?? {};
                        return (
                          <td key={host}>
                            <button
                              type='button'
                              className='p-2 text-left hover:text-primary'
                              disabled={!onSelect}
                              onClick={() => onSelect?.({ host, service: service.name })}
                            >
                              {row?.status ?? 'unverified'} · {row?.runningSha ?? 'Unknown'}
                              <br />
                              {receipts.map((r) =>
                                '#' + r.attempt + ' ' + r.outcome
                              ).join(', ') ||
                                row?.latestOutcome || 'No receipt'}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </>
      )}
      <div className='rounded bg-muted/40 p-2'>
        <strong>Safe to drain · {snapshot.safeToDrain ? 'Yes' : 'No'}</strong>
        {drain && 'checkedAt' in drain
          ? (
            <>
              · Active jobs {drain.activeHarnessJobs} · Attempts {drain.activeAttempts} · Leases
              {' '}
              {drain.activeLeases} · Stale leases {drain.staleLeases}
              <p>Blockers ({drain.totalBlockers}) {drain.blockers.join(' · ')}</p>
            </>
          )
          : <>· {controller?.drainError?.message ?? drain?.message ?? 'Unknown'}</>}
      </div>
      <OperatorActions
        key={status?.release?.id ?? 'none'}
        snapshot={snapshot}
        controller={controller}
      />
    </section>
  );
}
