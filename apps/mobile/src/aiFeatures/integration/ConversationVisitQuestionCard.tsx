import {
  isVisitDraftNotStored,
  restorationQuestionIds,
} from '../../ragConversation/conversationVisitQuestions';
import { useState } from 'react';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { VisitQuestionEvidenceItem } from '../../agent/visitQuestions/taskContract';
import { InlineVisitQuestionCard } from '../../nextVisitQuestions/InlineVisitQuestionCard';
import { AppButton } from '../../layout/AppButton';
import { View } from 'react-native';
import { inlineReviewCommitted } from '../../nextVisitQuestions/inlineVisitReview';
import { questionListNotes } from '../../nextVisitQuestions/questionListNotes';
import { createInlineVisitSave } from '../../nextVisitQuestions/inlineVisitSave';
import {
  announceSaveNotice,
  failedSaveNotice,
  storedSaveNotice,
} from '../../nextVisitQuestions/visitSaveNotice';
import type { NextVisitQuestionsTheme } from '../../nextVisitQuestions/types';
import type { DisplayMessage } from '../../ragConversation/ConversationMessage';
import type { ConversationSessions } from '../../ragConversation/conversationSessions';
import { withConversationVisitSave } from '../../ragConversation/conversationVisitSaveLease';
import { t } from '../../i18n';
import type { AiFeatureServices } from './featureServices';
import type { VisitQuestionRouteOperations } from './visitQuestionsRouteOperations';
import type { VisitQuestionRouteSaveResult } from './visitQuestionsRouteSave';

/** Keeps explicit question saves separate from the conversation turn and its own retention. */
export function ConversationVisitQuestionCard({
  message,
  sessionId,
  store,
  operations,
  services,
  onOpenSource,
  theme,
  onRegenerate,
  regenerating,
  presentation,
  onSavingChange,
  canInteract,
}: {
  readonly message: DisplayMessage;
  readonly sessionId: number;
  readonly store: ConversationSessions;
  readonly operations: VisitQuestionRouteOperations;
  readonly services: Pick<
    AiFeatureServices,
    'resolveSource' | 'registerVisitQuestionSource'
  >;
  readonly onOpenSource: (reference: EvidenceReference) => void;
  readonly theme: NextVisitQuestionsTheme;
  readonly onRegenerate: () => void;
  readonly regenerating?: boolean;
  readonly presentation?: 'overview-widget';
  readonly onSavingChange?: (saving: boolean) => void;
  readonly canInteract?: () => boolean;
}) {
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const visit = message.visitQuestions!;
  const restoredIds = restorationQuestionIds(visit);
  const hasRestoredQuestions = visit.review.items.some(
    item =>
      item.question.identity && restoredIds.includes(item.question.identity.id),
  );
  const current = () =>
    store
      .getSnapshot()
      .sessions.find(session => session.id === sessionId)
      ?.messages.find(item => item.id === message.id)?.visitQuestions;
  const save = createInlineVisitSave<
    VisitQuestionEvidenceItem,
    VisitQuestionRouteSaveResult
  >(
    visit.review.ownerKey,
    selection =>
      operations.save({
        appointment: visit.appointment,
        ...selection,
        resolveSource: services.resolveSource,
        validateGeneratedArtifact: visit.validateSource,
      }),
    () => current()?.review.ownerKey === visit.review.ownerKey,
  );
  return (
    <View style={{ gap: theme.tokens.spacing.md }}>
      <InlineVisitQuestionCard
        state={visit.review}
        theme={theme}
        presentation={presentation}
        // Overview shows the card without the answer text of its message.
        answerText={
          presentation === 'overview-widget' ? undefined : message.content
        }
        isSaving={saving}
        controlsDisabled={regenerating}
        saveMessage={notice}
        draftNotStoredNotice={
          isVisitDraftNotStored(visit)
            ? t('overview.widget.visit.draftNotStored')
            : undefined
        }
        restorationNotice={
          [
            hasRestoredQuestions &&
            visit.restorationNotice &&
            (presentation !== 'overview-widget' ||
              visit.restorationWarning !== false)
              ? t('visitRestore.savedScope', {
                  notice: visit.restorationNotice,
                })
              : '',
            visit.restoredFromSnapshot && presentation !== 'overview-widget'
              ? t('visitQuestions.conversation.restorationNotice')
              : '',
          ]
            .filter(Boolean)
            .join(' ') || undefined
        }
        restorationWarning={
          hasRestoredQuestions &&
          Boolean(visit.restorationNotice) &&
          visit.restorationWarning !== false
        }
        onChange={review => {
          if (regenerating || canInteract?.() === false) return;
          store.updateVisitQuestionReview(sessionId, message.id, review);
          setNotice(null);
        }}
        onOpenSource={reference => {
          if (regenerating || canInteract?.() === false) return;
          const resolved = services.resolveSource(reference);
          onOpenSource(
            resolved
              ? reference
              : services.registerVisitQuestionSource(reference, signal =>
                  visit.validateSource(reference, signal),
                ),
          );
        }}
        onSave={async selection => {
          if (regenerating || canInteract?.() === false) return false;
          setSaving(true);
          onSavingChange?.(true);
          setNotice(null);
          try {
            const result = await withConversationVisitSave(
              store,
              visit.review.ownerKey,
              () =>
                save({
                  ...visit.review,
                  expectedSavedQuestions: selection.expectedSavedQuestions,
                }),
            );
            if (result.status === 'busy') return false;
            const outcome = result.value;
            if (outcome.status === 'committed' && outcome.deliverToOwner) {
              const latest = current();
              if (!latest) return false;
              if (latest.review !== visit.review) {
                setNotice(t('visitQuestions.conversation.save.conflict'));
                return false;
              }
              const { refused } = outcome.result;
              const stored =
                outcome.result.memoryStatus === 'saved'
                  ? 'saved'
                  : 'memory_pending';
              store.updateVisitQuestionReview(
                sessionId,
                message.id,
                inlineReviewCommitted(
                  latest.review,
                  outcome.ownerKey,
                  outcome.result.questions,
                  questionListNotes(outcome.result),
                  refused,
                  stored,
                ),
                async (reference, signal) =>
                  (await outcome.result.validateSource(reference, signal)) ||
                  (!signal.aborted &&
                    (await latest.validateSource(reference, signal))),
              );
              const count = refused?.length;
              if (count)
                announceSaveNotice(
                  t('visitQuestions.save.refusedCount', { count }),
                );
              if (
                outcome.result.questions.length &&
                (!count || stored === 'memory_pending')
              )
                announceSaveNotice(storedSaveNotice(stored));
              return true;
            } else if (outcome.status === 'failed' && outcome.deliverToOwner)
              setNotice(announceSaveNotice(failedSaveNotice(outcome.error)));
            return false;
          } finally {
            setSaving(false);
            onSavingChange?.(false);
          }
        }}
      />
      {presentation !== 'overview-widget' ? (
        <AppButton
          title={t('visitQuestions.conversation.actions.regenerate')}
          disabled={saving}
          busy={regenerating}
          variant="text"
          size="compact"
          onPress={() => {
            if (canInteract?.() !== false) onRegenerate();
          }}
          testID="inline-visit-regenerate"
        />
      ) : null}
    </View>
  );
}
