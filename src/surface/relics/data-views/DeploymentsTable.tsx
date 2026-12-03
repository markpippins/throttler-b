import React from 'react';

import { StatusBadge, TableBase, type TableColumn } from './shared/TableBase';
import type { Deployment, EntitySelection } from './types';

const COLUMNS: readonly TableColumn<Deployment>[] = [
  {
    key: 'service',
    header: 'Service',
    render: (row) => <span className="font-medium">{row.serviceName}</span>,
  },
  { key: 'version', header: 'Version', render: (row) => row.version },
  { key: 'environment', header: 'Env', render: (row) => row.environment },
  { key: 'deployedAt', header: 'Deployed', render: (row) => row.deployedAt.slice(0, 10) },
  { key: 'sha', header: 'Commit', render: (row) => <span className="font-mono">{row.commitShortSha}</span> },
  {
    key: 'replicas',
    header: 'Replicas',
    numeric: true,
    render: (row) => `${row.replicasReady}/${row.replicasTarget}`,
  },
  { key: 'actor', header: 'By', render: (row) => row.deployedBy },
  { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} /> },
];

export interface DeploymentsTableProps {
  deployments: readonly Deployment[];
  selectedId?: string;
  onSelect?: (selection: EntitySelection) => void;
}

export const DeploymentsTable: React.FC<DeploymentsTableProps> = ({
  deployments,
  selectedId,
  onSelect,
}) => (
  <TableBase
    domain="deployment"
    title="Deployments"
    rows={deployments}
    columns={COLUMNS}
    rowId={(row) => row.id}
    selectedId={selectedId}
    onSelect={onSelect}
  />
);

export default DeploymentsTable;
