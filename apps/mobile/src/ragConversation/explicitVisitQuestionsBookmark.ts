import { currentConversationMessages } from './currentConversationMessages';
import { Alert } from 'react-native';
import { t } from '../i18n';
import { openSavedGeneratedReportReferences } from '../memory/openSavedGeneratedReportReferences';
import { tellReportBookmark } from './tellReportBookmark';
import type { ConversationSessions } from './conversationSessions';
import type { ConversationSession } from './conversationSessionTypes';
import {
  captureReportBookmarkOwner,
  type ReportBookmarkVisibility,
} from './reportBookmarkOwnership';
import {
  savedHistoryTranscript,
  visibleSavedHistoryDisplay,
} from './conversationSavedHistoryDisplay';
import { displayedVisitQuestionsBookmarkTarget } from './visitQuestionsBookmarkTarget';
import {
  archivedVisitBookmarkOriginal,
  displayedArchivedVisitBookmark,
  type ArchivedVisitBookmarkMarker,
} from '../storage/archivedVisitBookmarkIdentity';
import { bindSentRequestProtection } from '../encounterReview/localEncounterProtection';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';

type Owner = Readonly<{
  store: ConversationSessions;
  id: number;
  current?: ReportBookmarkVisibility;
}>;
const pending = new WeakMap<ConversationSessions, Set<number>>();

function visibleTail(session: ConversationSession) {
  const saved = visibleSavedHistoryDisplay(session);
  if (session.savedHistoryDisplay && !saved) return;
  return savedHistoryTranscript(
    saved ?? [],
    currentConversationMessages(session),
  ).at(-1);
}

/** The typed command is local; a cold archive must already be visibly settled. */
export function handleExplicitVisitQuestionsBookmark(
  owner: Owner,
  currentSession: () => ConversationSession | undefined,
): boolean {
  const { store, id } = owner;
  const draft = store.getSnapshot().sessions.find(row => row.id === id)?.draft;
  if (
    !draft ||
    !/^(?:save these visit questions|이 진료 질문을 기억해\s*줘)[.!]?$/iu.test(
      draft.trim(),
    )
  )
    return false;
  const session = currentSession();
  if (!session || session.busy || session.preparingSend) return true;
  const tail = visibleTail(session);
  const lease = store.savedReportLease(id);
  const artifactId = !tail?.savedHistoryDisplayOnly && tail?.retainedTurnId;
  const displayed = tail && displayedVisitQuestionsBookmarkTarget(tail);
  const marker = tail?.savedHistoryDisplayOnly
    ? tail.archivedVisitBookmark
    : undefined;
  const original =
    marker && lease && archivedVisitBookmarkOriginal(marker, lease);
  const target =
    marker &&
    original &&
    displayedArchivedVisitBookmark(marker) &&
    original.id === tail?.voiceTimelineOrder?.id &&
    original.createdAt === tail?.voiceTimelineOrder?.createdAt
      ? { kind: 'archive' as const, marker }
      : artifactId && displayed
        ? { kind: 'live' as const, artifactId, displayed }
        : undefined;
  if (
    !tail ||
    !lease ||
    !target ||
    store.photoDrafts.get(id).status !== 'empty'
  ) {
    // No report is on screen, so there is no bubble that could say it.
    Alert.alert(t('savedMemory.generatedReportUnavailable'));
    return true;
  }
  const inFlight = pending.get(store) ?? new Set<number>();
  if (inFlight.has(id)) return true;
  inFlight.add(id);
  pending.set(store, inFlight);
  const capture = captureReportBookmarkOwner({
    store,
    sessionId: id,
    current: owner.current,
    sent: true,
  });
  const told = (saved: boolean) =>
    tellReportBookmark(
      'visit_questions',
      {
        artifactId:
          target.kind === 'archive'
            ? tail.voiceTimelineOrder!.id
            : target.artifactId,
        sessionId: lease.id,
      },
      saved,
    );
  let retired = false;
  const current = () => {
    const now = store.getSnapshot().sessions.find(row => row.id === id);
    // The writer proves the exact stored original. Its card may leave the
    // screen meanwhile, but a live one must not turn into other questions.
    if (
      !now ||
      (target.kind === 'live' &&
        currentConversationMessages(now).some(
          row =>
            row.retainedTurnId === target.artifactId &&
            (row.id !== tail.id ||
              displayedVisitQuestionsBookmarkTarget(row) !== target.displayed),
        ))
    )
      retired = true;
    // A replaced artifact cannot revive even if the same content reappears.
    return !retired && capture.current();
  };
  const unsubscribe = store.subscribe(current);
  const writeCurrent = () => current() && capture.mayWrite();
  const canReportFailure = () => !retired && capture.stored();
  (async () => {
    try {
      if (!current()) {
        if (canReportFailure()) await told(false).catch(() => undefined);
        return;
      }
      let saved: boolean;
      if (target.kind === 'archive') {
        saved = await bookmarkDisplayedArchive(
          target.marker,
          lease,
          writeCurrent,
        );
      } else {
        const storage = await openSavedGeneratedReportReferences();
        if (!current()) {
          if (canReportFailure()) await told(false).catch(() => undefined);
          return;
        }
        saved = await storage.bookmarkVisitQuestions({
          artifactId: target.artifactId,
          displayed: target.displayed,
          lease,
          current: writeCurrent,
        });
      }
      // A committed link gets its line whatever has changed since.
      if (saved ? !capture.stored() : !canReportFailure()) return;
      if (saved) capture.clearCommand();
      // The save is settled, so a line that fails to write never denies it.
      await told(saved).catch(() => undefined);
    } catch {
      if (canReportFailure()) await told(false).catch(() => undefined);
    } finally {
      unsubscribe();
      capture.close();
      inFlight.delete(id);
      if (!inFlight.size) pending.delete(store);
    }
  })();
  return true;
}

/** Re-read the exact visibly admitted archive under the existing writer, with a
 * native witness that cannot revive after an intervening lock. */
async function bookmarkDisplayedArchive(
  marker: ArchivedVisitBookmarkMarker,
  lease: Readonly<{ id: string; version: number }>,
  current: () => boolean,
) {
  const protection = createNativeProtectedDataWitness();
  const generation = bindSentRequestProtection();
  if (!protection || !generation) return false;
  let lost = false;
  const stop = protection.subscribeToLoss(() => {
    lost = true;
  });
  const allowed = () => !lost && current();
  const confirmProtected = async () =>
    allowed() &&
    (await protection.confirmAvailable()) &&
    (await generation(allowed)) &&
    allowed();
  try {
    if (!(await confirmProtected())) return false;
    const storage = await openSavedGeneratedReportReferences(allowed);
    if (!allowed()) return false;
    const preview = await storage.readArchivedVisitBookmarkPreview({
      marker,
      lease,
      current: allowed,
    });
    if (!preview) return false;
    try {
      return (
        allowed() &&
        (await storage.bookmarkArchivedVisitQuestions({
          preview,
          lease,
          current: allowed,
          confirmProtected,
        }))
      );
    } finally {
      storage.abandonArchivedVisitBookmarkPreview(preview);
    }
  } finally {
    stop();
  }
}
