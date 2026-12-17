/**
 * RelicFeedMount — the React mount that binds the five live-feed clients to
 * the selected ruled relic in the Relic Inventory detail.
 *
 * Decisions (architect 4f8c2d42, analyst 4c5a4c9b, ratification c183e28a):
 * - Only the five `SURFACE_FEED_KINDS` use this path. Relic cards and the
 *   SurfaceBuilder host seam stay explicit fixture previews (`data-relic-preview`),
 *   never live feeds.
 * - Each mount owns a fresh `SurfaceFeedClient`, polls immediately and every
 *   15 s, replaces the whole prop set per response, and stops/aborts on
 *   unmount. An `active` flag plus a fresh client per mount means a late
 *   response can never cross kinds or write after teardown.
 * - A refusal stops polling and renders the coded error; no fixture props are
 *   ever passed to the live relic. An empty `items: []` is a live success and
 *   renders the relic's own empty state through the client's empty props.
 * - Server rendering runs no effects: it shows the loading state and makes no
 *   request. Tests inject transport/scheduler so the suite never touches the
 *   network.
 */

import React, { useEffect, useState } from 'react';

import {
  SURFACE_FEED_POLL_MS,
  SurfaceFeedClient,
  type SurfaceFeedConfig,
  type SurfaceFeedError,
  type SurfaceFeedKind,
  type SurfaceFeedPropsMap,
  type SurfaceFeedProvenance,
  type SurfaceFeedScheduler,
  type SurfaceFeedTransport,
} from '../core/surfaceFeed';

export interface SurfaceFeedMountOptions {
  transport?: SurfaceFeedTransport;
  scheduler?: SurfaceFeedScheduler;
  intervalMs?: number;
  config?: SurfaceFeedConfig;
}

export type SurfaceFeedMountState<K extends SurfaceFeedKind> =
  | { status: 'loading'; props: null; fetchedAt: null; error: null }
  | ({
      status: 'live';
      props: SurfaceFeedPropsMap[K];
      fetchedAt: string;
      error: null;
    } & SurfaceFeedProvenance)
  | { status: 'refusal'; props: null; fetchedAt: null; error: SurfaceFeedError };

function loadingState<K extends SurfaceFeedKind>(): SurfaceFeedMountState<K> {
  return { status: 'loading', props: null, fetchedAt: null, error: null };
}

/** The envelope carried by a live prop set, or null when the kind has none. */
export function surfaceFeedEnvelope<K extends SurfaceFeedKind>(
  state: SurfaceFeedMountState<K>,
): string | null {
  if (state.status !== 'live') return null;
  const envelope = (state.props as { envelope?: unknown }).envelope;
  return typeof envelope === 'string' ? envelope : null;
}

/** The selected-detail badge; it names the envelope so demo data never reads as live and a missing envelope is unknown. */
export function surfaceFeedBadge<K extends SurfaceFeedKind>(
  state: SurfaceFeedMountState<K>,
): string {
  if (state.status === 'loading') return 'loading feed';
  if (state.status === 'refusal') return `refusal ${state.error.code}`;
  const envelope = surfaceFeedEnvelope(state);
  return envelope === null ? 'unknown feed' : `${envelope} feed`;
}

/**
 * Starts the client on mount and stops it on unmount or kind/options change.
 * A refusal calls the stop function before recording the error, so no further
 * tick is scheduled until the relic is mounted again.
 */
export function useSurfaceFeedMount<K extends SurfaceFeedKind>(
  kind: K,
  options: SurfaceFeedMountOptions = {},
): SurfaceFeedMountState<K> {
  const { transport, scheduler, intervalMs, config } = options;
  const [state, setState] = useState<SurfaceFeedMountState<K>>(loadingState);

  useEffect(() => {
    let active = true;
    let stop: (() => void) | null = null;
    setState(loadingState());

    const client = new SurfaceFeedClient(kind, {
      ...(config !== undefined ? { config } : {}),
      ...(transport !== undefined ? { transport } : {}),
    });

    stop = client.startPolling(
      (result) => {
        if (!active) return;
        setState({
          status: 'live',
          props: result.props,
          fetchedAt: result.fetchedAt,
          error: null,
          ...(result.sourceServerId !== undefined
            ? { sourceServerId: result.sourceServerId }
            : {}),
          ...(result.runId !== undefined ? { runId: result.runId } : {}),
          ...(result.digest !== undefined ? { digest: result.digest } : {}),
        });
      },
      (error) => {
        if (!active) return;
        stop?.();
        setState({ status: 'refusal', props: null, fetchedAt: null, error });
      },
      {
        intervalMs: intervalMs ?? SURFACE_FEED_POLL_MS,
        ...(scheduler !== undefined ? { scheduler } : {}),
      },
    );

    return () => {
      active = false;
      stop?.();
    };
  }, [kind, transport, scheduler, intervalMs, config]);

  return state;
}

export interface SurfaceFeedBindingProps<K extends SurfaceFeedKind> {
  kind: K;
  options?: SurfaceFeedMountOptions;
  children: (state: SurfaceFeedMountState<K>) => React.ReactNode;
}

/** Render-prop binding for one kind; key it by kind so a selection change resets. */
export function SurfaceFeedBinding<K extends SurfaceFeedKind>({
  kind,
  options,
  children,
}: SurfaceFeedBindingProps<K>): React.ReactElement {
  const state = useSurfaceFeedMount(kind, options);
  return <>{children(state)}</>;
}
