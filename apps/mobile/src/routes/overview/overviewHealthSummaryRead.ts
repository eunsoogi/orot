import type { SqlDatabase } from '@orot/storage';
import { openLocalConversationArchiveDatabase } from '../../storage/secureConversationArchiveDatabase';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import { visibleSavedHistoryDisplay } from '../../ragConversation/conversationSavedHistoryDisplay';
import type * as summary from '../../ragConversation/healthSummary';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import type { ArchivedCitationTarget } from '../../ragConversation/useArchivedCitationOpen';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { ensureConversationArtifactSchema } from '../../storage/conversationArtifactSchemaAdmission';
import * as documents from './overviewSummaryDocuments';

type Lease = { readonly id: string; readonly version: number };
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
    ) &&
    expected.id === current?.id &&
    expected.version === current?.version
  );
}
type Storage = Pick<
  ReturnType<typeof createConversationArtifactStorage>,
  'readSessionPresentationMany'
> & {
  readonly databaseOwner?: SqlDatabase;
  /** Archive setup, reused while SQLite's schema version is unchanged. */
  readonly prepare?: () => Promise<void>;
  readonly newestSummaryId?: (lease: Lease) => Promise<string | null>;
  readonly summaryDocuments?: documents.SummaryDocumentsRead;
};

// Locate the typed reference before validating the checkpoint and backing
// Summary. A failed proof must not be mistaken for an empty authorized lease.
const newestSelected = `SELECT (
  SELECT a.id FROM conversation_artifacts a
  WHERE a.session_id=s.id AND CASE WHEN json_valid(a.result_json) THEN
    json_type(a.result_json, '$.healthSummary') IS NOT NULL AND
    json_extract(a.result_json, '$.status')='complete' ELSE 0 END
  AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id=a.id)
  AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents x WHERE x.id=a.id)
  ORDER BY a.created_at DESC, a.id DESC LIMIT 1
) AS id
FROM conversation_artifact_sessions s
JOIN conversation_artifact_generation g ON g.singleton=1 AND s.generation=g.generation
WHERE s.version=? AND s.id=? AND s.hidden=0
AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id=s.id)`;

/** Discover identity only, on the exact protected attached lease; the ordinary
 * presentation reader still validates the selected original's full lineage. */
export function createOverviewHealthSummaryStorage(
  database: SqlDatabase,
  storage: Storage,
  current: (owner: SqlDatabase) => boolean,
): Storage {
  return {
    databaseOwner: database,
    async prepare() {
      // Archive setup can replay DDL after a schema change.
      if (current(database)) await ensureConversationArtifactSchema(database);
    },
    async newestSummaryId(lease) {
      if (!current(database))
        throw new Error('The saved Summary owner retired.');
      const { rows } = await database.execute(newestSelected, [
        lease.version,
        lease.id,
      ]);
      if (!current(database) || rows.length !== 1)
        throw new Error('The saved Summary owner retired.');
      const id = rows[0]?.id;
      return typeof id === 'string' && id ? id : null;
    },
    summaryDocuments: result => documents.readOn(database, current, result),
    async readSessionPresentationMany(...args) {
      if (!current(database)) return [];
      const rows = await storage.readSessionPresentationMany(...args);
      return current(database) ? rows : [];
    },
  };
}

export async function openOverviewHealthSummaryStorage(
  reusableOwner?: SqlDatabase,
): Promise<Storage> {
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

type Candidate = {
  readonly id: string;
  readonly reference: summary.HealthSummaryReference;
  readonly revision?: string;
  /** Set only from the live turn's own save outcome; storage cannot tell
   * an unsaved Summary from a removed one, so this is never inferred. */
  readonly unsaved?: UnsavedHealthSummaryStatus;
};

export function canReadOverviewHealthSummary(
  session: ConversationSession | undefined,
): session is ConversationSession {
  return Boolean(
    session &&
    !session.quarantined &&
    !session.restoring &&
    !session.restoreFailed &&
    !session.leaseRefreshRequired &&
    !session.modelSelectionPending &&
    !session.modelSelectionFailed,
  );
}

export function newestOverviewHealthSummary(
  session?: ConversationSession,
): Candidate | undefined {
  if (!canReadOverviewHealthSummary(session)) return;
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
  open: () => Promise<Storage>,
  lease: Lease,
  candidate: Candidate | undefined,
  current: () => boolean,
) {
  if (!current()) return;
  // An unsaved Summary has no stored copy to read. Its known save outcome is
  // not a read failure, and no older Summary stands in for the newest one.
  if (lease && candidate?.unsaved)
    return { status: 'unsaved', reason: candidate.unsaved } as const;
  const storage = await open();
  if (!current()) return;
  // A restored transcript page is a bounded snapshot. It can still carry a
  // valid older card after a newer exact result has been committed.
  const locate = storage.newestSummaryId;
  const discover = locate && (!candidate || candidate.revision !== undefined);
  const selected = discover ? await locate(lease) : candidate?.id;
  if (!current()) return;
  // Only the authoritative locator can certify absence despite a stale hint.
  if (selected === null) return null;
  if (!selected) return candidate ? undefined : null;
  const expected = candidate?.id === selected ? candidate : undefined;
  const [row] = await storage.readSessionPresentationMany(
    lease.id,
    lease.version,
    [selected],
  );
  if (
    !current() ||
    row?.status !== 'complete' ||
    row.id !== selected ||
    row.sessionId !== lease.id ||
    !row.healthSummary
  )
    return;
  const { healthSummary } = row;
  const saved = healthSummary.analysis.savedSummary;
  if (
    (expected &&
      stableJson(healthSummary.reference) !== stableJson(expected.reference)) ||
    !healthSummary.archivedSummaryRevision ||
    (expected?.revision &&
      expected.revision !== healthSummary.archivedSummaryRevision) ||
    saved?.status !== 'saved'
  )
    return;
  if (!current()) return;
  // The archive already admitted the exact committed body. Source freshness
  // affects later evidence use, not whether the stored report is readable.
  const target: ArchivedCitationTarget = {
    sessionId: lease.id,
    sessionVersion: lease.version,
    turnId: row.id,
    createdAt: row.createdAt,
    summary: {
      id: healthSummary.reference.summaryId,
      revision: healthSummary.archivedSummaryRevision,
    },
  };
  // A missing document label or notice never hides the saved summary.
  const found = await storage.summaryDocuments?.(healthSummary).catch(() => {});
  if (!current()) return;
  const result = documents.applyTo(healthSummary, found ?? undefined);
  return { status: 'saved', result, target } as const;
}
