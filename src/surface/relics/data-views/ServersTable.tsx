import React from 'react';

import { StatusBadge, TableBase, type TableColumn } from './shared/TableBase';
import type { EntitySelection, Server } from './types';

const percent = (value: number): string => `${Math.round(value * 100)}%`;

const COLUMNS: readonly TableColumn<Server>[] = [
  { key: 'name', header: 'Server', render: (row) => <span className="font-medium">{row.name}</span> },
  { key: 'type', header: 'Type', render: (row) => row.serverType },
  { key: 'os', header: 'OS', render: (row) => row.operatingSystem },
  { key: 'region', header: 'Region', render: (row) => row.datacenterRegion },
  { key: 'cpu', header: 'CPU', numeric: true, render: (row) => percent(row.cpuUsage) },
  { key: 'memory', header: 'Mem', numeric: true, render: (row) => percent(row.memoryUsage) },
  {
    key: 'services',
    header: 'Services',
    numeric: true,
    render: (row) => row.activeServicesCount,
  },
  { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} /> },
];

export interface ServersTableProps {
  servers: readonly Server[];
  selectedId?: string;
  onSelect?: (selection: EntitySelection) => void;
}

export const ServersTable: React.FC<ServersTableProps> = ({ servers, selectedId, onSelect }) => (
  <TableBase
    domain="server"
    title="Servers"
    rows={servers}
    columns={COLUMNS}
    rowId={(row) => row.id}
    selectedId={selectedId}
    onSelect={onSelect}
  />
);

export default ServersTable;
