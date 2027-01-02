import { useRef } from 'react';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { t } from '../i18n';
import { DOCUMENT_CAVEAT_CODE, documentCaveatText } from './documentCaveat';
import { EvidenceCaveats } from './EvidenceCaveats';
import { inlineReviewChanges } from './inlineReviewChanges';
import { inlineReviewNotes } from './inlineReviewNotes';
import { noticesBelowAnswer } from './questionListNotes';
import {
  inlineReviewMove,
  inlineReviewRemove,
  inlineReviewSelection,
  inlineReviewToggle,
  inlineReviewUpdate,
} from './inlineVisitReview';
import type {
  InlineVisitReview,
  InlineVisitSelection,
} from './inlineVisitReview';
import type {
  NextVisitEvidenceReference,
  NextVisitQuestionsTheme,
} from './types';
import { reviewProblems } from './questionProblems';
import { SaveHint } from './SaveHint';
import { storedSaveNotice } from './visitSaveNotice';
import { reviewedBaseline } from '../storage/visitQuestionCopies';
import { showSkipped } from './QuestionCopyPrompt';
import { usePreparedQuestionRemovalConfirmation } from './usePreparedQuestionRemovalConfirmation';
import { VisitQuestionCandidateCard } from './VisitQuestionCandidateCard';
import { VisitQuestionTemplate } from './VisitQuestionTemplate';

/** A conversation owner supplies state for one message and controls save completion. */
export function InlineVisitQuestionCard<T extends NextVisitEvidenceReference>({
  state,
  onChange,
  onSave,
  onOpenSource,
  theme,
  isSaving,
  controlsDisabled = false,
  saveMessage,
  restorationNotice,
  restorationWarning,
  draftNotStoredNotice,
  answerText,
}: {
  readonly state: InlineVisitReview<T>;
  readonly onChange: (state: InlineVisitReview<T>) => void;
  readonly onSave: (
    selection: InlineVisitSelection<T>,
  ) => Promise<boolean | void>;
  readonly onOpenSource: (reference: T) => void;
  readonly theme: NextVisitQuestionsTheme;
  readonly isSaving: boolean;
  /** Retain answers and selection while another same-card action is pending. */
  readonly controlsDisabled?: boolean;
  readonly saveMessage?: string | null;
  readonly restorationNotice?: string;
  readonly restorationWarning?: boolean;
  /** Shown when a live draft could not be persisted locally; editing and save stay enabled. */
  readonly draftNotStoredNotice?: string;
  /** Answer text shown directly above the card. A photo or meal notice that it
   * already holds is not drawn a second time. */
  readonly answerText?: string;
  readonly presentation?: 'overview-widget';
}) {
  const pending = useRef<string | null>(null);
  const { confirmRemoval, sheet } = usePreparedQuestionRemovalConfirmation(
    controlsDisabled || isSaving ? null : state,
  );
  const selection = inlineReviewSelection(state);
  const problems = reviewProblems(state.items);
  const { changed, count } = inlineReviewChanges(state);
  const { lastSave } = state;
  // A save that changes nothing is offered only to write the missing memory.
  const canSave =
    Boolean(selection) && (changed || lastSave === 'memory_pending');
  const disabled = isSaving || controlsDisabled;
  // New candidates speak for their own generation; saved rows only when alone.
  const candidates = state.items.filter(item => item.origin === 'candidate');
  const documentCaveat = documentCaveatText(
    (candidates.length ? candidates : state.items).map(item => item.question),
  );
  const notes = inlineReviewNotes(state);
  // The line of the running or failed save replaces the one of the save before.
  const message =
    saveMessage ??
    (lastSave && !isSaving ? storedSaveNotice(lastSave) : undefined);
  const refusal =
    !saveMessage && !isSaving && state.lastRefusedCount
      ? t('visitQuestions.save.refusedCount', { count: state.lastRefusedCount })
      : undefined;
  const messages = [refusal, message].filter((line): line is string =>
    Boolean(line),
  );
  const succeeded = !saveMessage && lastSave === 'saved';
  const submit = async () => {
    if (
      !selection ||
      !canSave ||
      disabled ||
      pending.current === state.ownerKey
    )
      return;
    const ownerKey = state.ownerKey;
    pending.current = ownerKey;
    try {
      const choice = await confirmRemoval(
        selection.expectedSavedQuestions,
        selection.questions,
      );
      if (!choice) return;
      const saved = await onSave({
        ...selection,
        expectedSavedQuestions: reviewedBaseline(
          selection.expectedSavedQuestions,
          choice,
        ),
      });
      if (saved !== false) showSkipped(choice);
    } catch {
      /* The owning session presents the failure. */
    } finally {
      if (pending.current === ownerKey) pending.current = null;
    }
  };
  return (
    <VisitQuestionTemplate theme={theme}>
      {sheet}
      {state.items.map((item, index) => {
        const id = item.question.identity!.id;
        return (
          <VisitQuestionCandidateCard
            key={id}
            question={item.question}
            selected={item.selected}
            saved={item.origin === 'saved'}
            problems={problems.lines[index]}
            index={index}
            count={state.items.length}
            disabled={disabled}
            theme={theme}
            onToggleSelection={() => onChange(inlineReviewToggle(state, id))}
            onUpdate={update => onChange(inlineReviewUpdate(state, id, update))}
            onMove={offset => onChange(inlineReviewMove(state, id, offset))}
            onRemove={() => onChange(inlineReviewRemove(state, id))}
            onOpenSource={onOpenSource}
          />
        );
      })}
      {documentCaveat ? (
        <AppText
          accessibilityRole="text"
          testID={`inline-visit-document-caveat-${DOCUMENT_CAVEAT_CODE}`}
          style={{
            color: theme.colors.textMuted,
            fontSize: theme.tokens.typography.sizes.caption,
            lineHeight: theme.tokens.typography.sizes.caption * 1.5,
          }}
        >
          {documentCaveat}
        </AppText>
      ) : null}
      <EvidenceCaveats
        caveats={notes.caveats}
        notices={noticesBelowAnswer(notes.localNotices, answerText)}
        theme={theme}
      />
      {restorationNotice ? (
        <AppText
          testID="inline-visit-restoration-notice"
          accessibilityRole={restorationWarning ? 'alert' : undefined}
          style={{
            color: restorationWarning
              ? theme.colors.danger
              : theme.colors.textMuted,
          }}
        >
          {restorationNotice}
        </AppText>
      ) : null}
      {draftNotStoredNotice ? (
        <AppText
          testID="inline-visit-draft-not-stored"
          accessibilityRole="text"
          style={{
            color: theme.colors.danger,
            fontSize: theme.tokens.typography.sizes.caption,
            lineHeight: theme.tokens.typography.sizes.caption * 1.5,
          }}
        >
          {draftNotStoredNotice}
        </AppText>
      ) : null}
      {messages.map((line, index) => (
        <AppText
          key={line}
          testID={
            index
              ? 'inline-visit-save-message-followup'
              : 'inline-visit-save-message'
          }
          accessibilityRole={succeeded ? 'text' : 'alert'}
          style={{
            color: succeeded ? theme.colors.textMuted : theme.colors.danger,
          }}
        >
          {line}
        </AppText>
      ))}
      <SaveHint shown={problems.blocked} theme={theme} />
      <AppButton
        title={
          isSaving
            ? t('visitQuestions.inline.actions.saving')
            : !selection || !count
              ? t('visitQuestions.inline.actions.save')
              : t('visitQuestions.inline.actions.saveCount', {
                  count,
                })
        }
        variant="primary"
        style={{ backgroundColor: theme.colors.accent }}
        titleStyle={{ color: theme.colors.onAccent }}
        disabled={!canSave || disabled}
        busy={isSaving}
        onPress={() => {
          // Async confirmation and save publish their own state; keep press synchronous.
          submit();
        }}
        testID="inline-visit-save"
      />
    </VisitQuestionTemplate>
  );
}
