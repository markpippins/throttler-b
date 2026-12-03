import React from 'react';

import { StatusBadge, TableBase, type TableColumn } from './shared/TableBase';
import type { EntitySelection, System } from './types';

const COLUMNS: readonly TableColumn<System>[] = [
  { key: 'name', header: 'System', render: (row) => <span className="font-medium">{row.name}</span> },
  { key: 'tier', header: 'Tier', render: (row) => row.tier },
  { key: 'environment', header: 'Env', render: (row) => row.environment },
  {
    key: 'services',
    header: 'Services',
    numeric: true,
    render: (row) => row.servicesCount,
  },
  { key: 'owner', header: 'Owner', render: (row) => row.owner },
  { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} /> },
];

export interface SystemsTableProps {
  systems: readonly System[];
  selectedId?: string;
  onSelect?: (selection: EntitySelection) => void;
}

export const SystemsTable: React.FC<SystemsTableProps> = ({ systems, selectedId, onSelect }) => (
  <TableBase
    domain="system"
    title="Systems"
    rows={systems}
    columns={COLUMNS}
    rowId={(row) => row.id}
    selectedId={selectedId}
    onSelect={onSelect}
  />
);

export default SystemsTable;
