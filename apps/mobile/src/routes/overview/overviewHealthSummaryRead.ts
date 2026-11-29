import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import { visibleSavedHistoryDisplay } from '../../ragConversation/conversationSavedHistoryDisplay';
import type { HealthSummaryReference } from '../../ragConversation/healthSummary';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import type { ArchivedCitationTarget } from '../../ragConversation/useArchivedCitationOpen';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';

type Storage = Pick<
  ReturnType<typeof createConversationArtifactStorage>,
  'readSessionPresentationMany'
>;

export async function openOverviewHealthSummaryStorage(): Promise<Storage> {
  const db = await import('../../storage/secureDatabase');
  const { createConversationArtifactStorage } =
    await import('../../storage/conversationArtifactStorage');
  const database = await db.openLocalAgentMemoryDatabase();
  const storage = createConversationArtifactStorage(
    database,
    db.isCurrentLocalAgentMemoryDatabase,
  );
  return {
    async readSessionPresentationMany(...args) {
      if (!db.isCurrentLocalAgentMemoryDatabase(database)) return [];
      const rows = await storage.readSessionPresentationMany(...args);
      return db.isCurrentLocalAgentMemoryDatabase(database) ? rows : [];
    },
  };
}

type Candidate = {
  readonly id: string;
  readonly reference: HealthSummaryReference;
  readonly revision?: string;
};

export function newestOverviewHealthSummary(
  session?: ConversationSession,
): Candidate | undefined {
  if (
    !session ||
    session.quarantined ||
    session.restoring ||
    session.restoreFailed ||
    session.leaseRefreshRequired ||
    session.modelSelectionPending ||
    session.modelSelectionFailed
  )
    return;
  for (const message of [...session.messages].reverse()) {
    if (
      message.role === 'assistant' &&
      message.retainedTurnId &&
      message.healthSummary &&
      !message.incomplete &&
      message.completion !== 'partial' &&
      !message.savedHistoryDisplayOnly
    )
      return {
        id: message.retainedTurnId,
        reference: message.healthSummary.reference,
      };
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
  lease: { readonly id: string; readonly version: number },
  candidate: Candidate,
  current: () => boolean,
) {
  if (!current()) return;
  const storage = await open();
  if (!current()) return;
  const [row] = await storage.readSessionPresentationMany(
    lease.id,
    lease.version,
    [candidate.id],
  );
  if (
    !current() ||
    row?.status !== 'complete' ||
    row.id !== candidate.id ||
    row.sessionId !== lease.id ||
    !row.healthSummary
  )
    return;
  const { healthSummary } = row;
  const saved = healthSummary.analysis.savedSummary;
  if (
    stableJson(healthSummary.reference) !== stableJson(candidate.reference) ||
    !healthSummary.archivedSummaryRevision ||
    (candidate.revision &&
      candidate.revision !== healthSummary.archivedSummaryRevision) ||
    saved?.status !== 'saved' ||
    saved.sourceChanged
  )
    return;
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
  return { result: healthSummary, target };
}
