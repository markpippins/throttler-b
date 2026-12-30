import { useState } from 'react';
import { UniversalContextInspector } from '../../components/inspector/UniversalContextInspector';
import { useFleetReleaseContext } from '../core/fleetReleaseContext';
import { FleetReleaseBoard, type FleetSelection } from '../relics/FleetReleaseBoard';

export function FleetReleaseContextMount({ onClose }: { onClose?: () => void }) {
  const controller = useFleetReleaseContext();
  const { snapshot } = controller;
  const [selection, select] = useState<FleetSelection | null>(null);
  const service = snapshot.status?.services.find((s) => s.name === selection?.service);
  const row = service?.hosts.find((h) => h.host === selection?.host);
  return (
    <section
      data-selected-relic='relic-fleet-release-board'
      aria-label='Fleet Release Board detail'
      className='rounded-xl border border-primary/40 bg-surface'
    >
      {onClose && (
        <button type='button' className='float-right p-3 text-xs' onClick={onClose}>
          Close detail
        </button>
      )}
      <FleetReleaseBoard snapshot={snapshot} controller={controller} onSelect={select} />
      {selection && service && (
        <UniversalContextInspector
          entity={{
            id: JSON.stringify([snapshot.status?.release?.id, selection.host, selection.service]),
            type: 'generic',
            name: selection.host + ' / ' + selection.service,
            envelope: snapshot.envelope,
            properties: {
              ...selection,
              ...row,
              desiredSha: service.desiredSha,
              mergedSha: snapshot.mergedSha,
              wave: service.wave,
              releaseId: snapshot.status?.release?.id,
              generatedAt: snapshot.status?.generatedAt,
            },
          }}
        />
      )}
    </section>
  );
}
