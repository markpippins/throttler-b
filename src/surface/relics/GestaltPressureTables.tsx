import React, { useState } from 'react';

/**
 * Gestalt pressure tables (Tier 5 #2, read-only port).
 *
 * "Pressure" is the operational-signal family of the barbie `DataViews` set —
 * the three tables that report load and health rather than reference data:
 *
 *   - `BallerinaTable`   → package catalog + deployed service health
 *   - `JenkinsTable`     → CI job/build pressure
 *   - `SonarQubeTable`   → quality-gate pressure
 *
 * `FrameworksLibrariesTable` and `LookupTablesView` are deliberately excluded:
 * they are catalog/reference data and belong to `UnifiedAssetCatalogTables`
 * (the C slice already absorbed the four platform tables).
 *
 * The port is read-only by construction: the Angular sources fetch from
 * `registryApi`, poll on a refresh trigger, and own their filters/expansion in
 * local state. Here data arrives through props from a fixture, filter and
 * expansion are controlled (so SSR output is a pure function of props), and
 * the three tables share one selection so a row can be followed across
 * sources. No endpoint is declared because no feed is wired.
 *
 * Plain relic, never a host: no `CompositionSchema`, no `SlotHost` slots.
 */

export type PressureSource = 'ballerina' | 'jenkins' | 'sonarqube';

export type PressureHealth = 'healthy' | 'degraded' | 'critical' | 'offline';
export type JenkinsJobStatus = 'success' | 'failure' | 'building' | 'aborted' | 'unstable' | 'not_built';
export type SonarRating = 'A' | 'B' | 'C' | 'D' | 'E';
export type QualityGateStatus = 'passed' | 'failed' | 'none';

export interface BallerinaDependency {
  org: string;
  name: string;
  version: string;
}

export interface BallerinaPackage {
  id: string;
  org: string;
  name: string;
  version: string;
  platform: string;
  license: string;
  description?: string;
  dependencies: readonly BallerinaDependency[];
  lastUpdated: string;
}

export interface BallerinaService {
  id: string;
  packageRef: string;
  name: string;
  endpoint: string;
  listenerPort: string;
  status: PressureHealth;
}

export interface JenkinsBuild {
  id: string;
  buildNumber: number;
  status: JenkinsJobStatus;
  commitHash: string;
  duration: number;
}

export interface JenkinsJob {
  id: string;
  name: string;
  status: JenkinsJobStatus;
  lastBuildNumber: number;
  lastBuildDuration: number;
  scmBranch: string;
  triggeredBy: string;
  builds: readonly JenkinsBuild[];
}

export interface SonarProject {
  id: string;
  key: string;
  name: string;
  gate: QualityGateStatus;
  reliabilityRating: SonarRating;
  securityRating: SonarRating;
  maintainabilityRating: SonarRating;
  coveragePercent: number;
  duplicationsPercent: number;
  linesOfCode: number;
  lastAnalysis: string;
}

export interface GestaltPressure {
  packages: readonly BallerinaPackage[];
  services: readonly BallerinaService[];
  jobs: readonly JenkinsJob[];
  projects: readonly SonarProject[];
}

export interface PressureSelection {
  source: PressureSource;
  id: string;
}

export interface PressureSummary {
  packageCount: number;
  serviceCount: number;
  deployedHealthy: number;
  deployedUnhealthy: number;
  jobCount: number;
  jobsFailing: number;
  projectCount: number;
  gateFailed: number;
  gatePassed: number;
  worstRating: SonarRating | null;
  averageCoverage: number;
}

const RATING_ORDER: readonly SonarRating[] = ['A', 'B', 'C', 'D', 'E'] as const;

/** Summarise cross-source pressure. Pure: no clock, no I/O. */
export function summarisePressure(pressure: GestaltPressure): PressureSummary {
  const deployedHealthy = pressure.services.filter((service) => service.status === 'healthy').length;
  const jobsFailing = pressure.jobs.filter(
    (job) => job.status === 'failure' || job.status === 'unstable',
  ).length;
  const gateFailed = pressure.projects.filter((project) => project.gate === 'failed').length;
  const gatePassed = pressure.projects.filter((project) => project.gate === 'passed').length;

  const ratings = pressure.projects.flatMap((project) => [
    project.reliabilityRating,
    project.securityRating,
    project.maintainabilityRating,
  ]);
  const worstRating = ratings.length
    ? ratings.reduce<SonarRating>(
        (worst, rating) =>
          RATING_ORDER.indexOf(rating) > RATING_ORDER.indexOf(worst) ? rating : worst,
        'A',
      )
    : null;

  const coverage = pressure.projects.map((project) => project.coveragePercent);
  const averageCoverage = coverage.length
    ? Math.round((coverage.reduce((sum, value) => sum + value, 0) / coverage.length) * 10) / 10
    : 0;

  return {
    packageCount: pressure.packages.length,
    serviceCount: pressure.services.length,
    deployedHealthy,
    deployedUnhealthy: pressure.services.length - deployedHealthy,
    jobCount: pressure.jobs.length,
    jobsFailing,
    projectCount: pressure.projects.length,
    gateFailed,
    gatePassed,
    worstRating,
    averageCoverage,
  };
}

const HEALTH_CLASS: Readonly<Record<PressureHealth, string>> = {
  healthy: 'text-emerald-400',
  degraded: 'text-amber-400',
  critical: 'text-rose-400',
  offline: 'text-slate-400',
};

const JOB_CLASS: Readonly<Record<JenkinsJobStatus, string>> = {
  success: 'text-emerald-400',
  failure: 'text-rose-400',
  building: 'text-sky-400',
  aborted: 'text-slate-400',
  unstable: 'text-amber-400',
  not_built: 'text-slate-400',
};

const RATING_CLASS: Readonly<Record<SonarRating, string>> = {
  A: 'text-emerald-400',
  B: 'text-lime-400',
  C: 'text-amber-400',
  D: 'text-orange-400',
  E: 'text-rose-400',
};

const GATE_CLASS: Readonly<Record<QualityGateStatus, string>> = {
  passed: 'text-emerald-400',
  failed: 'text-rose-400',
  none: 'text-slate-400',
};

export interface GestaltPressureTablesProps {
  /** Pressure data; omit to render the fixture. */
  pressure?: GestaltPressure;
  /** Controlled selection, shared across all three tables. */
  selection?: PressureSelection | null;
  onSelectionChange?: (selection: PressureSelection | null) => void;
  /** Controlled expansion (one row id, any table). */
  expandedId?: string | null;
  onToggleExpanded?: (id: string) => void;
  envelope?: 'live' | 'degraded' | 'refusal' | 'unknown' | 'demo';
  title?: string;
  className?: string;
}

export const GestaltPressureTables: React.FC<GestaltPressureTablesProps> = ({
  pressure,
  selection: selectionProp,
  onSelectionChange,
  expandedId: expandedIdProp,
  onToggleExpanded,
  envelope = 'demo',
  title = 'Gestalt Pressure',
  className,
}) => {
  const source = pressure ?? sampleGestaltPressure();
  const summary = summarisePressure(source);

  // Uncontrolled fallbacks (visual QA 2026-12-03): the catalog host renders
  // this relic without change handlers, which used to make row clicks a
  // silent no-op. Supplied handlers keep the component controlled; absent
  // handlers delegate to internal state so selection/expansion respond.
  const selectionControlled = onSelectionChange !== undefined;
  const [internalSelection, setInternalSelection] = useState<PressureSelection | null>(
    selectionProp ?? null,
  );
  const selection = selectionControlled ? (selectionProp ?? null) : internalSelection;

  const expandedControlled = onToggleExpanded !== undefined;
  const [internalExpanded, setInternalExpanded] = useState<string | null>(expandedIdProp ?? null);
  const expandedId = expandedControlled ? (expandedIdProp ?? null) : internalExpanded;

  const toggleExpanded = (id: string) => {
    if (expandedControlled) {
      onToggleExpanded?.(id);
    } else {
      setInternalExpanded((current) => (current === id ? null : id));
    }
  };

  const select = (next: PressureSelection) => {
    const same = selection?.source === next.source && selection.id === next.id;
    if (selectionControlled) {
      onSelectionChange?.(same ? null : next);
    } else {
      setInternalSelection(same ? null : next);
    }
  };

  const isSelected = (next: PressureSelection): boolean =>
    selection?.source === next.source && selection.id === next.id;

  return (
    <div
      data-relic="GestaltPressureTables"
      data-envelope={envelope}
      data-selection={selection ? `${selection.source}:${selection.id}` : 'none'}
      className={`flex w-full flex-col gap-2 ${className ?? ''}`}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-surface/60 px-2 py-1.5">
        <span className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
          {title}
        </span>
        <div className="flex flex-wrap items-center gap-3 font-mono text-[10px] text-muted-foreground">
          <span data-metric="packages">{summary.packageCount} packages</span>
          <span data-metric="services">
            {summary.deployedHealthy}/{summary.serviceCount} services ok
          </span>
          <span data-metric="jobs">
            {summary.jobsFailing}/{summary.jobCount} jobs failing
          </span>
          <span data-metric="gate">
            {summary.gateFailed}/{summary.projectCount} gates failed
          </span>
          <span data-metric="coverage">avg {summary.averageCoverage}% coverage</span>
          {summary.worstRating && (
            <span data-metric="worst-rating">worst {summary.worstRating}</span>
          )}
        </div>
      </header>

      <div className="flex flex-col gap-2">
        {/* ── Ballerina: deployed services + package catalog ── */}
        <section
          data-pressure-source="ballerina"
          data-row-count={source.services.length + source.packages.length}
          aria-label="Ballerina"
          className="rounded-lg border border-border/60 bg-surface/40 p-2"
        >
          <h3 className="font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
            Ballerina — deployed services &amp; packages
          </h3>

          {source.services.length === 0 ? (
            <p data-empty="true" className="mt-1 text-[11px] text-muted-foreground">
              No deployed Ballerina services.
            </p>
          ) : (
            <ul className="mt-1 flex flex-col gap-1">
              {source.services.map((service) => (
                <li key={service.id}>
                  <button
                    type="button"
                    data-service-id={service.id}
                    data-health={service.status}
                    data-selected={isSelected({ source: 'ballerina', id: service.id }) ? 'true' : 'false'}
                    onClick={() => select({ source: 'ballerina', id: service.id })}
                    className="flex w-full flex-wrap items-center justify-between gap-2 rounded border border-border/60 px-1.5 py-1 text-left text-[11px] hover:border-foreground/40"
                  >
                    <span className="font-mono font-medium">{service.name}</span>
                    <span className="flex items-center gap-2 font-mono text-[10px] text-muted-foreground">
                      <span className="max-w-48 truncate">{service.packageRef}</span>
                      <span>:{service.listenerPort}</span>
                      <span className={HEALTH_CLASS[service.status]}>{service.status}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}

          {source.packages.length === 0 ? (
            <p data-empty="true" className="mt-1 text-[11px] text-muted-foreground">
              No Ballerina packages.
            </p>
          ) : (
            <div className="overflow-x-auto"><table className="mt-2 w-full text-left text-[11px]">
              <thead className="text-[10px] uppercase text-muted-foreground">
                <tr>
                  <th className="px-1.5 py-1">Package</th>
                  <th className="px-1.5 py-1">Version</th>
                  <th className="px-1.5 py-1">License</th>
                  <th className="px-1.5 py-1">Deps</th>
                </tr>
              </thead>
              <tbody>
                {source.packages.map((pkg) => {
                  const expanded = expandedId === pkg.id;
                  return (
                    <React.Fragment key={pkg.id}>
                      <tr
                        data-package-id={pkg.id}
                        data-expanded={expanded ? 'true' : 'false'}
                        onClick={() => toggleExpanded(pkg.id)}
                        className="cursor-pointer border-t border-border/40 hover:bg-surface/60"
                      >
                        <td className="px-1.5 py-1 font-mono">
                          {pkg.org}/{pkg.name}
                        </td>
                        <td className="px-1.5 py-1 font-mono">{pkg.version}</td>
                        <td className="px-1.5 py-1 text-muted-foreground">{pkg.license}</td>
                        <td className="px-1.5 py-1 text-muted-foreground">{pkg.dependencies.length}</td>
                      </tr>
                      {expanded && (
                        <tr data-dependency-graph={pkg.id}>
                          <td colSpan={4} className="border-t border-border/40 px-3 py-1.5">
                            {pkg.dependencies.length === 0 ? (
                              <span className="text-[10px] text-muted-foreground">No dependencies</span>
                            ) : (
                              <ul className="flex flex-wrap gap-1.5 font-mono text-[10px] text-muted-foreground">
                                {pkg.dependencies.map((dependency, index) => (
                                  <li
                                    key={`${dependency.org}-${dependency.name}-${index}`}
                                    className="rounded border border-border/60 px-1.5 py-0.5"
                                  >
                                    <span className="text-sky-400">
                                      {dependency.org}/{dependency.name}
                                    </span>{' '}
                                    {dependency.version}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table></div>
          )}
        </section>

        {/* ── Jenkins: job/build pressure ── */}
        <section
          data-pressure-source="jenkins"
          data-row-count={source.jobs.length}
          aria-label="Jenkins"
          className="rounded-lg border border-border/60 bg-surface/40 p-2"
        >
          <h3 className="font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
            Jenkins — CI jobs
          </h3>
          {source.jobs.length === 0 ? (
            <p data-empty="true" className="mt-1 text-[11px] text-muted-foreground">
              No Jenkins jobs.
            </p>
          ) : (
            <div className="overflow-x-auto"><table className="mt-1 w-full text-left text-[11px]">
              <thead className="text-[10px] uppercase text-muted-foreground">
                <tr>
                  <th className="px-1.5 py-1">Job</th>
                  <th className="px-1.5 py-1">Status</th>
                  <th className="px-1.5 py-1">Last build</th>
                  <th className="px-1.5 py-1">Duration</th>
                  <th className="px-1.5 py-1">Branch</th>
                </tr>
              </thead>
              <tbody>
                {source.jobs.map((job) => {
                  const expanded = expandedId === job.id;
                  return (
                    <React.Fragment key={job.id}>
                      <tr
                        data-job-id={job.id}
                        data-job-status={job.status}
                        data-selected={isSelected({ source: 'jenkins', id: job.id }) ? 'true' : 'false'}
                        onClick={() => {
                          select({ source: 'jenkins', id: job.id });
                          toggleExpanded(job.id);
                        }}
                        className="cursor-pointer border-t border-border/40 hover:bg-surface/60"
                      >
                        <td className="px-1.5 py-1 font-mono">{job.name}</td>
                        <td className={`px-1.5 py-1 ${JOB_CLASS[job.status]}`}>{job.status}</td>
                        <td className="px-1.5 py-1 font-mono">#{job.lastBuildNumber}</td>
                        <td className="px-1.5 py-1 text-muted-foreground">{job.lastBuildDuration}s</td>
                        <td className="px-1.5 py-1 font-mono text-muted-foreground">{job.scmBranch}</td>
                      </tr>
                      {expanded && (
                        <tr data-build-history={job.id}>
                          <td colSpan={5} className="border-t border-border/40 px-3 py-1.5">
                            {job.builds.length === 0 ? (
                              <span className="text-[10px] text-muted-foreground">No recorded builds</span>
                            ) : (
                              <table className="w-full text-left text-[10px]">
                                <thead className="uppercase text-muted-foreground">
                                  <tr>
                                    <th className="px-1">#</th>
                                    <th className="px-1">Status</th>
                                    <th className="px-1">Commit</th>
                                    <th className="px-1">Duration</th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {job.builds.map((build) => (
                                    <tr key={build.id} data-build-id={build.id}>
                                      <td className="px-1 font-mono">#{build.buildNumber}</td>
                                      <td className={`px-1 ${JOB_CLASS[build.status]}`}>{build.status}</td>
                                      <td className="px-1 font-mono text-muted-foreground">
                                        {build.commitHash.slice(0, 8)}
                                      </td>
                                      <td className="px-1 text-muted-foreground">{build.duration}s</td>
                                    </tr>
                                  ))}
                                </tbody>
                              </table>
                            )}
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table></div>
          )}
        </section>

        {/* ── SonarQube: quality-gate pressure ── */}
        <section
          data-pressure-source="sonarqube"
          data-row-count={source.projects.length}
          aria-label="SonarQube"
          className="rounded-lg border border-border/60 bg-surface/40 p-2"
        >
          <h3 className="font-mono text-[10px] uppercase tracking-wide text-muted-foreground">
            SonarQube — quality gates
          </h3>
          {source.projects.length === 0 ? (
            <p data-empty="true" className="mt-1 text-[11px] text-muted-foreground">
              No SonarQube projects.
            </p>
          ) : (
            <div className="overflow-x-auto"><table className="mt-1 w-full text-left text-[11px]">
              <thead className="text-[10px] uppercase text-muted-foreground">
                <tr>
                  <th className="px-1.5 py-1">Project</th>
                  <th className="px-1.5 py-1">Gate</th>
                  <th className="px-1.5 py-1">Rel</th>
                  <th className="px-1.5 py-1">Sec</th>
                  <th className="px-1.5 py-1">Maint</th>
                  <th className="px-1.5 py-1">Coverage</th>
                  <th className="px-1.5 py-1">Dup</th>
                  <th className="px-1.5 py-1">Lines</th>
                </tr>
              </thead>
              <tbody>
                {source.projects.map((project) => (
                  <tr
                    key={project.id}
                    data-project-id={project.id}
                    data-gate={project.gate}
                    data-selected={isSelected({ source: 'sonarqube', id: project.id }) ? 'true' : 'false'}
                    onClick={() => select({ source: 'sonarqube', id: project.id })}
                    className="cursor-pointer border-t border-border/40 hover:bg-surface/60"
                  >
                    <td className="px-1.5 py-1 font-mono">{project.key}</td>
                    <td className={`px-1.5 py-1 ${GATE_CLASS[project.gate]}`}>{project.gate}</td>
                    <td className={`px-1.5 py-1 ${RATING_CLASS[project.reliabilityRating]}`}>
                      {project.reliabilityRating}
                    </td>
                    <td className={`px-1.5 py-1 ${RATING_CLASS[project.securityRating]}`}>
                      {project.securityRating}
                    </td>
                    <td className={`px-1.5 py-1 ${RATING_CLASS[project.maintainabilityRating]}`}>
                      {project.maintainabilityRating}
                    </td>
                    <td className="px-1.5 py-1 font-mono">{project.coveragePercent}%</td>
                    <td className="px-1.5 py-1 font-mono text-muted-foreground">
                      {project.duplicationsPercent}%
                    </td>
                    <td className="px-1.5 py-1 font-mono text-muted-foreground">
                      {project.linesOfCode}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table></div>
          )}
        </section>
      </div>
    </div>
  );
};

/** Fixture-first sample pressure set. No endpoint, no clock, no I/O. */
export function sampleGestaltPressure(): GestaltPressure {
  return {
    services: [
      {
        id: 'bsvc-1',
        packageRef: 'throttler/gateway',
        name: 'broker-gateway',
        endpoint: 'http://localhost:8081/broker',
        listenerPort: '8081',
        status: 'healthy',
      },
      {
        id: 'bsvc-2',
        packageRef: 'throttler/registry',
        name: 'service-registry',
        endpoint: 'http://localhost:8085/api',
        listenerPort: '8085',
        status: 'degraded',
      },
    ],
    packages: [
      {
        id: 'bpkg-1',
        org: 'throttler',
        name: 'gateway',
        version: '2.4.1',
        platform: 'Ballerina 2201.8.x',
        license: 'Apache-2.0',
        description: 'Broker upstream fan-out',
        dependencies: [{ org: 'ballerina', name: 'http', version: '2.10.0' }],
        lastUpdated: '2026-11-28',
      },
      {
        id: 'bpkg-2',
        org: 'throttler',
        name: 'registry',
        version: '1.9.0',
        platform: 'Ballerina 2201.8.x',
        license: 'Apache-2.0',
        dependencies: [
          { org: 'ballerina', name: 'http', version: '2.10.0' },
          { org: 'ballerina', name: 'log', version: '2.9.0' },
        ],
        lastUpdated: '2026-11-30',
      },
    ],
    jobs: [
      {
        id: 'job-1',
        name: 'throttler-b/ci',
        status: 'success',
        lastBuildNumber: 41,
        lastBuildDuration: 96,
        scmBranch: 'main',
        triggeredBy: 'scm',
        builds: [
          { id: 'bld-1', buildNumber: 41, status: 'success', commitHash: 'd25f1810', duration: 96 },
          { id: 'bld-2', buildNumber: 40, status: 'failure', commitHash: '0c945879', duration: 88 },
        ],
      },
      {
        id: 'job-2',
        name: 'throttler-b/nightly',
        status: 'unstable',
        lastBuildNumber: 12,
        lastBuildDuration: 412,
        scmBranch: 'main',
        triggeredBy: 'timer',
        builds: [
          { id: 'bld-3', buildNumber: 12, status: 'unstable', commitHash: '127e4830', duration: 412 },
        ],
      },
    ],
    projects: [
      {
        id: 'sq-1',
        key: 'throttler-b',
        name: 'throttler-b',
        gate: 'passed',
        reliabilityRating: 'A',
        securityRating: 'A',
        maintainabilityRating: 'B',
        coveragePercent: 82.4,
        duplicationsPercent: 1.1,
        linesOfCode: 18422,
        lastAnalysis: '2026-12-03',
      },
      {
        id: 'sq-2',
        key: 'throttler-ui',
        name: 'throttler-ui',
        gate: 'failed',
        reliabilityRating: 'B',
        securityRating: 'C',
        maintainabilityRating: 'D',
        coveragePercent: 63.8,
        duplicationsPercent: 4.7,
        linesOfCode: 9120,
        lastAnalysis: '2026-12-02',
      },
    ],
  };
}
