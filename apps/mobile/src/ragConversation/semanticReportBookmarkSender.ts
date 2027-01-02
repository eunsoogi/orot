import {
  bindArchivedHealthSummarySection,
  type ArchivedHealthSummarySection,
} from './archivedHealthSummarySectionOwner';
import {
  latestLiveVisitQuestionsArtifact,
  latestReportArtifact,
  latestReportCandidate,
} from './latestConversationBookmarkTarget';
export {
  latestConversationPossibilityArtifact,
  latestLiveVisitQuestionsArtifact,
  latestReportArtifact,
} from './latestConversationBookmarkTarget';
import {
  prepareSemanticVisitQuestionsBookmark,
  type BoundVisitQuestionsBookmark,
} from './semanticVisitQuestionsBookmark';
export type { BoundVisitQuestionsBookmark };
import { isUsersOwnRequest } from '../conversationTools/conversationToolContext';
import type { ConversationScreenProps } from './ConversationScreenProps';
import type { ConversationSessions } from './conversationSessions';
import {
  captureReportBookmarkOwner,
  type ReportBookmarkVisibility,
} from './reportBookmarkOwnership';
import { visibleSavedHistoryDisplay } from './conversationSavedHistoryDisplay';
import {
  allowWarmConversationSender,
  isWarmConversationSender,
} from './warmConversationSender';

export interface BoundReportBookmark {
  readonly artifactId: string;
  readonly kind?: 'daily-report';
  readonly lease: Readonly<{ id: string; version: number }>;
  readonly current: () => boolean;
  readonly displayedReport?: import('../storage/dailyReportMemoryBookmark').DailyReportBookmarkTarget;
  readonly section?: ArchivedHealthSummarySection;
}
export type BoundPossibilityBookmark = Readonly<{
  artifactId: string;
  createdAt: string;
  lease: BoundReportBookmark['lease'];
  current: () => boolean;
  /** The displayed original is still the same, even after the request stopped. */
  sameTarget: () => boolean;
  /** Says nothing about a stop: each step of a save has its own stop check. */
  confirmProtected: () => Promise<boolean>;
  requiresOriginalProof?: true;
}>;
/** Bind a single already-displayed, completed artifact before ordinary dispatch.
 * Protected summary sections receive a separate lease; the selected model
 * must resolve the current request before accessing that leased summary. */
type Observer = NonNullable<Parameters<ConversationScreenProps['onSend']>[3]>;

export function captureGeneratedBookmarks(
  store: ConversationSessions,
  sessionId: number,
  current: ReportBookmarkVisibility | undefined,
) {
  const report = latestReportArtifact(store, sessionId);
  const live = !report ? latestReportCandidate(store, sessionId) : undefined;
  const possibility =
    live &&
    'committedPossibilityOriginal' in live &&
    live.committedPossibilityOriginal &&
    live.id &&
    live.committedPossibilityCreatedAt
      ? { artifactId: live.id, createdAt: live.committedPossibilityCreatedAt }
      : live &&
          'kind' in live &&
          live.kind === 'answer' &&
          live.savedPossibilityNarrative
        ? {
            artifactId: live.id,
            createdAt: live.createdAt,
            requiresOriginalProof: true as const,
          }
        : undefined;
  const visit =
    !report && !possibility
      ? latestLiveVisitQuestionsArtifact(store, sessionId)
      : undefined;
  const lease =
    (report || possibility || visit) && store.savedReportLease(sessionId);
  if (!lease) return;
  let stopProtection: (() => void) | undefined;
  const owner = captureReportBookmarkOwner({
    store,
    sessionId,
    current,
    allowOwnSend: true,
    // A save waits for the app in front before it writes, so neither another
    // app nor another screen retires the target of a sent request.
    parkDisplay: () => true,
    sent: true,
    onLost: () => stopProtection?.(),
  });
  const preparedVisit = visit
    ? prepareSemanticVisitQuestionsBookmark(
        store,
        sessionId,
        lease,
        visit,
        owner.mayWrite,
      )
    : undefined;
  const target: BoundReportBookmark | undefined = report && {
    ...report,
    lease,
    current: owner.mayWrite,
  };
  const bindPossibility = (signal: AbortSignal) => {
    if (!possibility) return;
    const stillVisible = () => {
      if (!owner.mayWrite()) return false;
      const session = store
        .getSnapshot()
        .sessions.find(row => row.id === sessionId);
      if (!session) return false;
      // Archive metadata is a locator only, not proof that the original is
      // typed, current, or even openable. The service re-proves it before use.
      if ('requiresOriginalProof' in possibility)
        return (
          visibleSavedHistoryDisplay(session)?.some(
            ({ row }) =>
              row.kind === 'answer' &&
              row.savedPossibilityNarrative &&
              row.id === possibility.artifactId &&
              row.createdAt === possibility.createdAt,
          ) === true
        );
      return session.messages.some(
        message =>
          message.retainedTurnId === possibility.artifactId &&
          message.committedPossibilityOriginal &&
          message.committedPossibilityCreatedAt === possibility.createdAt,
      );
    };
    if (!stillVisible()) return;
    // The explicit send reads the real store; lock does not cancel it.
    return {
      ...possibility,
      lease,
      current: () => !signal.aborted && stillVisible(),
      sameTarget: stillVisible,
      // Keep the asynchronous boundary so a committing writer settles first.
      confirmProtected: async () => {
        await null;
        return stillVisible();
      },
    } satisfies BoundPossibilityBookmark;
  };
  const bind = (observer: Observer, signal?: AbortSignal): Observer => {
    if (
      observer.photoInput ||
      observer.selectedRecordingTranscript ||
      signal?.aborted ||
      !owner.current()
    )
      return observer;
    const section =
      signal && report?.summaryRevision
        ? bindArchivedHealthSummarySection(
            store,
            sessionId,
            { ...report, summaryRevision: report.summaryRevision },
            owner.mayWrite,
            signal,
          )
        : undefined;
    const possibilityBookmark = signal && bindPossibility(signal);
    const boundVisit =
      !target && !possibilityBookmark && signal
        ? preparedVisit?.bind(signal)
        : undefined;
    stopProtection = section?.dispose ?? boundVisit?.dispose;
    const visitQuestionsBookmark = boundVisit?.bookmark;
    if (target)
      return {
        ...observer,
        reportBookmark: section
          ? { ...target, section: section.section }
          : target,
      };
    if (possibilityBookmark) return { ...observer, possibilityBookmark };
    if (visitQuestionsBookmark) return { ...observer, visitQuestionsBookmark };
    return observer;
  };
  return {
    bind,
    close() {
      stopProtection?.();
      owner.close();
    },
  };
}

/** The composer, spoken and finalized Live turns share the displayed original's lease. */
export function semanticReportBookmarkSender(
  store: ConversationSessions,
  sessionId: number,
  current: ReportBookmarkVisibility | undefined,
  send: ConversationScreenProps['onSend'],
) {
  const captured = captureGeneratedBookmarks(store, sessionId, current);
  if (!captured) return { send, close: () => {} };
  const withTarget: typeof send = (
    question,
    history,
    signal,
    observer,
    context,
  ) =>
    send(
      question,
      history,
      signal,
      observer && isUsersOwnRequest(observer)
        ? captured.bind(observer, signal)
        : observer,
      context,
    );
  return {
    send: isWarmConversationSender(send)
      ? allowWarmConversationSender(withTarget)
      : withTarget,
    close: captured.close,
  };
}
