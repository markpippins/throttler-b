export interface ContractCorpusSummary {
  corpusCases: string[];
  logs: string[];
}

export function normalizeGuardReport(report: unknown): unknown;

export function runContractCorpus(
  projectionCore: typeof import('@nexus/projection-core'),
  casesDir: string,
): ContractCorpusSummary;
