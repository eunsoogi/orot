import type { ConversationHistoryRemoveOwner } from './conversationHistoryRemoveOwner';

type Lease = Readonly<{ id: string; version: number }>;
type Stamp = Readonly<{ artifactId: string; createdAt: string }>;
export type PossibilityRollbackDisposition =
  | { readonly status: 'retry-offered' }
  | { readonly status: 'already-committed'; readonly stamp: Stamp };

export type HistoryPossibilityHide = Readonly<{
  /** Retire execution now; the precise transaction owns durable redaction. */
  stopLive: () => boolean;
  hide: () => Promise<Readonly<{ id: string; version: number | null }> | null>;
  /** Reprove original storage/turn, then transfer only a current rollback. */
  takeRollback: (
    lifetimeCurrent: () => boolean,
  ) => Promise<PossibilityRollbackDisposition | undefined>;
  /** Drop the exact retained turn; fence its original DB, never a successor. */
  retire: () => Promise<void>;
}>;

export type ConversationPossibilityRollbackPort = Readonly<{
  prepareHistoryHide: (
    id: number,
    owner: ConversationHistoryRemoveOwner,
  ) => HistoryPossibilityHide | undefined;
  retireSession?: (id: number) => Promise<void>;
  has: (id: number, lease: Lease) => boolean;
  takeOverviewRetry: (
    id: number,
    lease: Lease,
    signal: AbortSignal,
    current: () => boolean,
  ) => Promise<Stamp | undefined>;
  retireOverviewRetry: (id: number, lease: Lease) => Promise<void>;
}>;
