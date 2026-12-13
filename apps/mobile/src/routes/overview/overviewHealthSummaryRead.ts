import {
  classifyOverviewReadError,
  reportOverviewRead,
} from '../../storage/overviewReadDiagnostics';
import type { SqlDatabase } from '@orot/storage';
import { openLocalConversationArchiveDatabase } from '../../storage/secureConversationArchiveDatabase';
import { visibleSavedHistoryDisplay } from '../../ragConversation/conversationSavedHistoryDisplay';
import type { HealthSummaryReference } from '../../ragConversation/healthSummary';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { ensureConversationArtifactSchema } from '../../storage/conversationArtifactSchemaAdmission';
import { locateNewestOverviewSummary } from './overviewNewestSavedSummary';
import { readSavedOverviewSummary } from './readSavedOverviewSummary';

// Only an exact lookup or comparison can distinguish absence from a failed read.
class SummarySelectionError extends Error {
  constructor(
    readonly messageKey:
      'overview.widget.summary.missing' | 'overview.widget.summary.stale',
  ) {
    super(messageKey);
  }
}
export function summaryReadMessage(denied: boolean, error: unknown) {
  if (denied) return 'overview.widget.summary.access';
  if (classifyOverviewReadError(error) === 'owner_retired')
    return 'overview.widget.summary.stale';
  return error instanceof SummarySelectionError ? error.messageKey : undefined;
}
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
  readonly databaseOwner?: SqlDatabase;
  /** Archive setup, reused while SQLite's schema version is unchanged. */
  readonly prepare?: () => Promise<void>;
  /** The newest saved Summary of any visible conversation, and its owner. */
  readonly newestSummary?: (lease: Lease) => Promise<
    | (Located & {
        /** The next newest, newest first, when the first cannot be shown. */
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
): OverviewSummaryStorage {
  return {
    databaseOwner: database,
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

export async function readOverviewHealthSummary(
  open: () => Promise<OverviewSummaryStorage>,
  lease: Lease,
  candidate: OverviewSummaryCandidate | undefined,
  current: () => boolean,
) {
  if (!current()) return;
  // An unsaved Summary has no stored copy to read. Its known save outcome is
  // not a read failure, and no older Summary stands in for the newest one.
  if (lease && candidate?.unsaved)
    return { status: 'unsaved', reason: candidate.unsaved } as const;
  const storage = await open();
  if (!current()) return;
  // A bounded page can be older than the newest committed Summary,
  // including one saved from another model's conversation.
  const locate = storage.newestSummary;
  const located = locate
    ? await locate(lease)
    : candidate && { id: candidate.id, lease };
  if (!current()) return;
  // Only the authoritative locator can certify absence despite a stale hint.
  if (located === null) {
    if (candidate && !candidate.revision)
      throw new SummarySelectionError('overview.widget.summary.missing');
    return null;
  }
  if (!located) return candidate ? undefined : null;
  // #3150: a newer Summary an older build saved may not be readable by the
  // presentation reader (for example no current period policy). Show the
  // newest one it reads as saved instead of failing; the live in-memory
  // candidate still must match its own stored copy.
  const ordered: readonly Located[] = [
    located,
    ...(('older' in located && located.older) || []),
  ];
  for (const { id: selected, lease: owner } of ordered) {
    const expected = candidate?.id === selected ? candidate : undefined;
    const shown = await readSavedOverviewSummary(
      storage,
      selected,
      owner,
      expected,
      current,
    );
    if (!current()) return;
    if (shown === 'mismatch')
      throw new SummarySelectionError('overview.widget.summary.stale');
    if (shown) return shown;
  }
  // Saved Summaries exist but none can be shown: a failure, never "none".
  reportOverviewRead('summary_read', 'no_displayable');
  return undefined;
}
