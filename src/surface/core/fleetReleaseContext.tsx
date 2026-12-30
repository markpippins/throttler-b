import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  createFleetClient,
  type CreateReleaseInput,
  FleetApiError,
  type FleetFilters,
  type FleetReleaseSnapshot,
  type FleetScheduler,
  type FleetTransport,
  type HaltReleaseInput,
  type PromoteReleaseInput,
  reduceFleetReleaseSnapshot,
  type RollbackReleaseInput,
} from './fleetReleaseClient';

export interface FleetReleaseOptions extends FleetFilters {
  enabled?: boolean;
  transport?: FleetTransport;
  scheduler?: FleetScheduler;
  pollMs?: number;
}
const schedule: FleetScheduler = (run, delay) => {
  const timer = setTimeout(run, delay);
  return () => clearTimeout(timer);
};
const empty = reduceFleetReleaseSnapshot(null, null);
interface ReadState {
  snapshot: FleetReleaseSnapshot;
  error: FleetApiError | null;
  drainError: FleetApiError | null;
  loading: boolean;
}
const initial: ReadState = { snapshot: empty, error: null, drainError: null, loading: true };
const asError = (e: unknown) =>
  e instanceof FleetApiError ? e : new FleetApiError('NETWORK_ERROR', String(e));

export function useFleetReleaseController(
  { enabled = true, transport, scheduler = schedule, pollMs = 15000, releaseId, hostId }:
    FleetReleaseOptions = {},
) {
  const client = useMemo(() => createFleetClient(transport), [transport]);
  const [read, setRead] = useState(initial);
  const [actionError, setActionError] = useState<FleetApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const locked = useRef(false);
  const current = useRef<{ refresh: () => Promise<void>; snapshot: FleetReleaseSnapshot } | null>(
    null,
  );
  useEffect(() => {
    setRead({ ...initial, loading: enabled });
    setActionError(null);
    if (!enabled) return;
    let sequence = 0;
    let controller: AbortController | undefined;
    let cancel: (() => void) | undefined;
    const session = { refresh, snapshot: empty };
    current.current = session;
    async function refresh() {
      if (current.current !== session) return;
      const ticket = ++sequence;
      cancel?.();
      controller?.abort();
      const request = new AbortController();
      controller = request;
      const signal = request.signal;
      let fatal = false;
      try {
        const [status, result] = await Promise.all([
          client.getReleaseStatus({ releaseId, hostId }, signal),
          client.getDrainStatus(signal).catch(asError),
        ]);
        if (ticket !== sequence) return;
        const drain = result instanceof FleetApiError ? null : result;
        const drainError = result instanceof FleetApiError
          ? result
          : 'errorCode' in result
          ? new FleetApiError(result.errorCode, result.message, 503)
          : null;
        session.snapshot = reduceFleetReleaseSnapshot(status, drain);
        setRead({ snapshot: session.snapshot, error: null, drainError, loading: false });
      } catch (e) {
        if (ticket !== sequence) return;
        request.abort();
        const error = asError(e);
        fatal = error.code !== 'NETWORK_ERROR' && error.code !== 'SERVICE_UNAVAILABLE';
        session.snapshot = empty;
        setRead({ ...initial, loading: false, error });
      } finally {
        if (ticket === sequence && !fatal && pollMs > 0) cancel = scheduler(refresh, pollMs);
      }
    }
    void refresh();
    return () => {
      current.current = null;
      sequence++;
      cancel?.();
      controller?.abort();
    };
  }, [enabled, client, scheduler, pollMs, releaseId, hostId]);

  async function mutate(
    gate: 'canCreate' | 'canHalt' | 'canPromote' | 'canRollback',
    send: (id: string) => Promise<unknown>,
  ) {
    const session = current.current;
    if (!session || locked.current) return false;
    const { actions, status } = session.snapshot;
    const id = status?.release?.id;
    if (
      !actions[gate] || (gate !== 'canCreate' && (!id || id !== read.snapshot.status?.release?.id))
    ) {
      setActionError(
        new FleetApiError(
          'GATE_FAILED',
          actions.disabledReasons.join(' · ') || 'Action unavailable',
        ),
      );
      return false;
    }
    locked.current = true;
    setBusy(true);
    setActionError(null);
    try {
      await send(id ?? '');
      await current.current?.refresh();
      return true;
    } catch (e) {
      if (current.current === session) setActionError(asError(e));
      return false;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }
  return {
    ...read,
    busy,
    actionError,
    clearActionError: () => setActionError(null),
    refresh: async () => {
      await current.current?.refresh();
    },
    createRelease: (input: CreateReleaseInput) =>
      mutate('canCreate', () => client.createRelease(input)),
    promoteRelease: (input: PromoteReleaseInput) =>
      mutate('canPromote', (id) => client.promoteRelease(id, input)),
    haltRelease: (input: HaltReleaseInput) =>
      mutate('canHalt', (id) => client.haltRelease(id, input)),
    rollbackRelease: (input: RollbackReleaseInput) =>
      mutate('canRollback', (id) => client.rollbackRelease(id, input)),
  };
}
export type FleetReleaseController = ReturnType<typeof useFleetReleaseController>;
const FleetContext = createContext<FleetReleaseController | null>(null);
export function FleetReleaseProvider(
  { children, ...options }: FleetReleaseOptions & { children: ReactNode },
) {
  const value = useFleetReleaseController(options);
  return <FleetContext.Provider value={value}>{children}</FleetContext.Provider>;
}
export function useFleetReleaseContext() {
  const value = useContext(FleetContext);
  if (!value) throw new Error('FleetReleaseProvider is required');
  return value;
}
