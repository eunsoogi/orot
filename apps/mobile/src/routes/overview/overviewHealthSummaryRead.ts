import type { SqlDatabase } from '@orot/storage';
import { openLocalConversationArchiveDatabase } from '../../storage/secureConversationArchiveDatabase';
import { visibleSavedHistoryDisplay } from '../../ragConversation/conversationSavedHistoryDisplay';
import type { HealthSummaryReference } from '../../ragConversation/healthSummary';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { ensureConversationArtifactSchema } from '../../storage/conversationArtifactSchemaAdmission';
import { locateNewestOverviewSummary } from './overviewNewestSavedSummary';
import {
  recoverSummaryCompletion,
  inspectSummaryCompletion,
} from '../../storage/recoverSummaryCompletion';
import { selectOverviewSummary } from './selectOverviewSummary';
export { summaryReadMessage } from './selectOverviewSummary';
export const readOverviewHealthSummary = selectOverviewSummary;

type Lease = { readonly id: string; readonly version: number };
type Located = { readonly id: string; readonly lease: Lease };
/** A route may be notified of a replacement before React commits new props. */
export function ownsOverviewHealthSummarySelection(
  store: ConversationSessions,
  sessionId: number,
  expected?: Lease | null,
) {
  const live = store.getSnapshot();
  if (live.activeId !== sessionId) return false;
  if (!expected) return true;
  const current = store.savedReportLease(sessionId);
  return (
    store.ownsActiveSession(sessionId) &&
    canReadOverviewHealthSummary(
      live.sessions.find(row => row.id === sessionId),
      current !== undefined,
    ) &&
    expected.id === current?.id &&
    expected.version === current?.version
  );
}
export type OverviewSummaryStorage = Pick<
  ReturnType<typeof createConversationArtifactStorage>,
  'readSessionPresentationMany'
> & {
  readonly recover?: (
    selected: Located,
    attached: Lease,
    current: () => boolean,
    expected?: OverviewSummaryCandidate,
  ) => ReturnType<typeof recoverSummaryCompletion>;
  readonly databaseOwner?: SqlDatabase;
  /** Archive setup, reused while SQLite's schema version is unchanged. */
  readonly prepare?: () => Promise<void>;
  /** The newest saved Summary of any visible conversation, and its owner. */
  readonly newestSummary?: (lease: Lease) => Promise<
    | (Located & {
        /** The next newest, newest first, when the first cannot be shown. */
        readonly unlinked?: boolean;
        readonly older?: readonly Located[];
      })
    | null
  >;
};

/** Discover identity only, on the exact protected attached lease; the ordinary
 * presentation reader still validates the selected original's full lineage. */
export function createOverviewHealthSummaryStorage(
  database: SqlDatabase,
  storage: OverviewSummaryStorage,
  current: (owner: SqlDatabase) => boolean,
  mode: 'live' | 'preview' = 'live',
): OverviewSummaryStorage {
  return {
    databaseOwner: database,
    recover:
      mode === 'preview'
        ? selected => inspectSummaryCompletion(database, selected)
        : (selected, attached, owns, expected) =>
            recoverSummaryCompletion(
              database,
              selected,
              () => current(database) && owns(),
              async tx => {
                const latest = await locateNewestOverviewSummary(tx, attached);
                return (
                  latest?.id === selected.id &&
                  !latest.unlinked &&
                  latest.lease.id === selected.lease.id &&
                  latest.lease.version === selected.lease.version
                );
              },
              expected,
            ),
    async prepare() {
      // Archive setup can replay DDL after a schema change.
      if (current(database)) await ensureConversationArtifactSchema(database);
    },
    async newestSummary(lease) {
      if (!current(database))
        throw new Error('The saved Summary owner retired.');
      const newest = await locateNewestOverviewSummary(database, lease);
      if (!current(database))
        throw new Error('The saved Summary owner retired.');
      return newest;
    },
    async readSessionPresentationMany(...args) {
      if (!current(database)) return [];
      const rows = await storage.readSessionPresentationMany(...args);
      return current(database) ? rows : [];
    },
  };
}

export async function openOverviewHealthSummaryStorage(
  reusableOwner?: SqlDatabase,
): Promise<OverviewSummaryStorage> {
  const db =
    require('../../storage/secureDatabase') as typeof import('../../storage/secureDatabase');
  const { createConversationArtifactStorage } =
    require('../../storage/conversationArtifactStorage') as typeof import('../../storage/conversationArtifactStorage');
  const database =
    reusableOwner && db.isCurrentLocalAgentMemoryDatabase(reusableOwner)
      ? reusableOwner
      : await openLocalConversationArchiveDatabase();
  const storage = createConversationArtifactStorage(
    database,
    db.isCurrentLocalAgentMemoryDatabase,
  );
  return createOverviewHealthSummaryStorage(
    database,
    storage,
    db.isCurrentLocalAgentMemoryDatabase,
  );
}

/** Save outcomes for a generated Summary whose saved copy does not exist. */
export type UnsavedHealthSummaryStatus = 'failed' | 'source_unavailable';

export type OverviewSummaryCandidate = {
  readonly id: string;
  readonly reference: HealthSummaryReference;
  readonly revision?: string;
  /** Set only from the live turn's own save outcome; storage cannot tell
   * an unsaved Summary from a removed one, so this is never inferred. */
  readonly unsaved?: UnsavedHealthSummaryStatus;
};

/** Whether the session's saved Summary may be selected and read.
 * `leaseAttached`: the session still has its saved-report lease. Preparing
 * or failing to prepare a model then blocks only a new request (the
 * composer gate does that), never the saved read: every send re-confirms the
 * model, and dropping the selection meanwhile would discard the shown Summary
 * and re-read it while the request writes (#3150). Without a lease the
 * selection state is what the card reports, as before. */
export function canReadOverviewHealthSummary(
  session: ConversationSession | undefined,
  leaseAttached = false,
): session is ConversationSession {
  return Boolean(
    session &&
    !session.quarantined &&
    !session.restoring &&
    !session.restoreFailed &&
    !session.leaseRefreshRequired &&
    (leaseAttached ||
      (!session.modelSelectionPending && !session.modelSelectionFailed)),
  );
}

export function newestOverviewHealthSummary(
  session?: ConversationSession,
  leaseAttached = false,
): OverviewSummaryCandidate | undefined {
  if (!canReadOverviewHealthSummary(session, leaseAttached)) return;
  for (const message of [...session.messages].reverse()) {
    if (
      message.role === 'assistant' &&
      message.retainedTurnId &&
      message.healthSummary &&
      !message.incomplete &&
      message.completion !== 'partial' &&
      !message.savedHistoryDisplayOnly
    ) {
      const saved = message.healthSummary.analysis.savedSummary?.status;
      return {
        id: message.retainedTurnId,
        reference: message.healthSummary.reference,
        // The newest Summary stays selected even when its save failed, so
        // At a Glance reports that outcome instead of a read failure.
        ...(saved === 'failed' || saved === 'source_unavailable'
          ? { unsaved: saved }
          : {}),
      };
    }
  }
  for (const { row } of [
    ...(visibleSavedHistoryDisplay(session) ?? []),
  ].reverse()) {
    if (
      row.kind === 'answer' &&
      !row.partial &&
      row.healthSummary?.archivedSummaryRevision
    )
      return {
        id: row.id,
        reference: row.healthSummary.reference,
        revision: row.healthSummary.archivedSummaryRevision,
      };
  }
}
