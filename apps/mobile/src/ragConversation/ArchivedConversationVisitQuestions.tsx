import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { AppState, View } from 'react-native';
import { SavedVisitQuestionNotes } from '../generatedReports/SavedVisitQuestionNotes';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { QuestionCard } from '../nextVisitQuestions/QuestionCard';
import { noticesBelowAnswer } from '../nextVisitQuestions/questionListNotes';
import { storedQuestionNotes } from '../nextVisitQuestions/storedQuestionNotes';
import { VisitQuestionTemplate } from '../nextVisitQuestions/VisitQuestionTemplate';
import type { NextVisitQuestionsTheme } from '../nextVisitQuestions/types';
import { openSavedGeneratedReportReferences } from '../memory/openSavedGeneratedReportReferences';
import type { ArchivedVisitPreview } from '../storage/archivedVisitBookmarkAccess';
import {
  archivedVisitBookmarkOriginal,
  bindDisplayedArchivedVisitBookmark,
} from '../storage/archivedVisitBookmarkIdentity';
import {
  subscribeLocalDataClear,
  subscribeConversationSourceDeletion,
} from '../storage/localDataClearEvents';
import type { DisplayMessage } from './conversationDisplayMessage';
import type { ConversationSessions } from './conversationSessions';
import {
  captureReportBookmarkOwner,
  type ReportBookmarkVisibility,
} from './reportBookmarkOwnership';
import { newestStoredVisitTurn } from './storedVisitCard';

/** Exact protected read-only display; only an explicit press regenerates. */
export function ArchivedConversationVisitQuestions({
  message,
  sessionId,
  store,
  visible,
  theme,
  onRegenerate,
}: {
  readonly message: DisplayMessage;
  readonly sessionId: number;
  readonly store: ConversationSessions;
  readonly visible?: ReportBookmarkVisibility;
  readonly theme: NextVisitQuestionsTheme;
  /** Absent on a screen that only reads. */
  readonly onRegenerate?: () => void;
}) {
  const marker = message.archivedVisitBookmark;
  // An earlier turn is read under the conversation that stores it.
  const earlier = message.earlierConversation;
  const turnId = message.voiceTimelineOrder?.id;
  const createdAt = message.voiceTimelineOrder?.createdAt;
  const [generation, setGeneration] = useState(0);
  const [content, setContent] = useState<ArchivedVisitPreview | null>();
  const settled = useRef<(() => boolean) | undefined>(undefined);
  const retirePresentation = useRef<() => void>(() => {});
  const action = useSyncExternalStore(store.subscribe, () => {
    const session = store
      .getSnapshot()
      .sessions.find(item => item.id === sessionId);
    if (!onRegenerate || !newestStoredVisitTurn(session, marker)) return 'none';
    return session?.busy || session?.preparingSend ? 'wait' : 'ready';
  });
  const visibleNow = visible?.() ?? true;
  const routeVisible =
    visibleNow ||
    Boolean(
      settled.current?.() &&
      visible?.routeOwnsDraft?.() &&
      (AppState.currentState === 'inactive' ||
        AppState.currentState === 'background'),
    );
  useLayoutEffect(() => {
    const app = subscribeToAppStateChanges(phase => {
      if (phase !== 'active') return;
      if (settled.current?.()) return;
      if (settled.current) retirePresentation.current();
      else setGeneration(previous => previous + 1);
    });
    const root = visible?.subscribeRoot?.(shown => {
      if (shown) setGeneration(previous => previous + 1);
    });
    return () => {
      app.remove();
      root?.();
    };
  }, [visible]);
  useLayoutEffect(() => {
    settled.current = undefined;
    setContent(undefined);
    const lease = earlier ?? store.savedReportLease(sessionId);
    const original =
      marker && lease && archivedVisitBookmarkOriginal(marker, lease);
    if (
      !routeVisible ||
      !lease ||
      !marker ||
      !original ||
      original.id !== turnId ||
      original.createdAt !== createdAt
    )
      return;
    const controller = new AbortController();
    const lost = () => {
      if (controller.signal.aborted) return;
      controller.abort();
      settled.current = undefined;
      setContent(undefined);
    };
    retirePresentation.current = lost;
    // A settled display parks through lock and app phase on its own owner.
    const park = () => settled.current?.() === true;
    const owner = captureReportBookmarkOwner({
      store,
      sessionId,
      current: visible,
      allowDraftChanges: true,
      // The questions stay on screen while any message is sent.
      allowOwnSend: true,
      keepAdmittedDisplay: true,
      onLost: lost,
      parkDisplay: park,
    });
    const retireClear = subscribeLocalDataClear(lost);
    // The deletion may have changed this turn, its visit or a saved question.
    const retireSource = subscribeConversationSourceDeletion(() => {
      lost();
      setGeneration(previous => previous + 1);
    });
    const current = () => !controller.signal.aborted && owner.current();
    if (current()) {
      const read = async () => {
        if (!current()) return;
        const storage = await openSavedGeneratedReportReferences();
        if (!current()) return;
        // The final read proves the row; lock and app phase do not retire it.
        const currentRead = () =>
          current() && storage.isCurrentDatabase?.() !== false;
        const preview = await storage.readArchivedVisitBookmarkPreview({
          marker,
          lease,
          current: currentRead,
        });
        // Only the projected rows survive; this display never holds write authority.
        if (preview) storage.abandonArchivedVisitBookmarkPreview(preview);
        if (currentRead()) {
          // A completed unavailable result also belongs to this database.
          // Thrown reads and interrupted authority never reach this receipt.
          if (storage.isCurrentDatabase?.())
            settled.current = storage.isCurrentDatabase;
          setContent(preview);
        }
      };
      read().catch(() => {
        if (current()) setContent(null);
      });
    }
    return () => {
      controller.abort();
      owner.close();
      retireClear();
      retireSource();
    };
  }, [
    createdAt,
    earlier,
    generation,
    marker,
    routeVisible,
    sessionId,
    store,
    turnId,
    visible,
  ]);
  const display = settled.current && !settled.current() ? undefined : content;
  const shown = routeVisible ? display : undefined;
  useLayoutEffect(
    () => bindDisplayedArchivedVisitBookmark(marker, shown, settled),
    [marker, shown],
  );
  if (!routeVisible) return null;
  const unsaved = display?.questions.some(question => !question.saved);
  const offered = display?.upcoming && action !== 'none';
  return (
    <View>
      {display === null ? (
        <AppText accessibilityRole="alert">
          {t('ragConversation.conversation.savedVisitQuestionsUnavailable')}
        </AppText>
      ) : display ? (
        <VisitQuestionTemplate theme={theme}>
          {unsaved ? (
            <AppText
              testID="archived-visit-read-only"
              style={{ color: theme.colors.text }}
            >
              {offered
                ? t('visitQuestions.conversation.readOnly.regenerate')
                : t('visitQuestions.conversation.readOnly.closed')}
            </AppText>
          ) : null}
          {display.questions.map(
            ({ id, questionText, rationale, priority, saved }, index) => (
              <QuestionCard
                key={id}
                compact
                readOnlyArchive
                saved={saved}
                index={index}
                count={display.questions.length}
                question={{ questionText, rationale, priority, citations: [] }}
                editable={false}
                disabled
                theme={theme}
                onUpdate={() => {}}
                onMove={() => {}}
                onRemove={() => {}}
                onOpenSource={() => {}}
              />
            ),
          )}
          <SavedVisitQuestionNotes
            notes={storedQuestionNotes({
              ...display.notes,
              localNotices: noticesBelowAnswer(
                display.notes.localNotices,
                message.content,
              ),
              questions: display.questions.map(({ undatedDocumentIds }) => ({
                citations: [],
                undatedDocumentIds,
              })),
            })}
            testIDPrefix="archived-visit"
          />
          {unsaved && offered ? (
            <AppButton
              title={t('visitQuestions.conversation.actions.regenerate')}
              variant="text"
              size="compact"
              disabled={action === 'wait'}
              onPress={() => onRegenerate?.()}
              testID="archived-visit-regenerate"
            />
          ) : null}
        </VisitQuestionTemplate>
      ) : null}
    </View>
  );
}
