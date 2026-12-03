import React from 'react';

import { StatusBadge, TableBase, type TableColumn } from './shared/TableBase';
import type { EntitySelection, Service } from './types';

const COLUMNS: readonly TableColumn<Service>[] = [
  { key: 'name', header: 'Service', render: (row) => <span className="font-medium">{row.name}</span> },
  { key: 'system', header: 'System', render: (row) => row.systemName },
  { key: 'type', header: 'Type', render: (row) => row.type },
  { key: 'version', header: 'Version', render: (row) => row.version },
  { key: 'rps', header: 'RPS', numeric: true, render: (row) => row.rps },
  { key: 'latency', header: 'p50 ms', numeric: true, render: (row) => row.latencyMs },
  {
    key: 'errorRate',
    header: 'Err %',
    numeric: true,
    render: (row) => (row.errorRate * 100).toFixed(2),
  },
  { key: 'status', header: 'Status', render: (row) => <StatusBadge status={row.status} /> },
];

export interface ServicesTableProps {
  services: readonly Service[];
  selectedId?: string;
  onSelect?: (selection: EntitySelection) => void;
}

export const ServicesTable: React.FC<ServicesTableProps> = ({ services, selectedId, onSelect }) => (
  <TableBase
    domain="service"
    title="Services"
    rows={services}
    columns={COLUMNS}
    rowId={(row) => row.id}
    selectedId={selectedId}
    onSelect={onSelect}
  />
);

export default ServicesTable;
