import { usePreparedQuestionRemovalConfirmation } from './usePreparedQuestionRemovalConfirmation';
import { VisitQuestionTemplate } from './VisitQuestionTemplate';
import { useRef } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { CheckboxIndicator } from '../layout/CheckboxIndicator';
import { QuestionCard } from './QuestionCard';
import { ActionButton } from './NextVisitComponents';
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
import { t } from '../i18n';
import { DOCUMENT_CAVEAT_CODE, documentCaveatText } from './documentCaveat';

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
  presentation,
}: {
  readonly state: InlineVisitReview<T>;
  readonly onChange: (state: InlineVisitReview<T>) => void;
  readonly onSave: (selection: InlineVisitSelection<T>) => Promise<void>;
  readonly onOpenSource: (reference: T) => void;
  readonly theme: NextVisitQuestionsTheme;
  readonly isSaving: boolean;
  /** Retain answers and selection while another same-card action is pending. */
  readonly controlsDisabled?: boolean;
  readonly saveMessage?: string | null;
  readonly restorationNotice?: string;
  readonly restorationWarning?: boolean;
  readonly presentation?: 'overview-widget';
}) {
  const pending = useRef<string | null>(null);
  const confirmRemoval = usePreparedQuestionRemovalConfirmation(
    controlsDisabled || isSaving ? null : state,
  );
  const selection = inlineReviewSelection(state);
  const disabled = isSaving || controlsDisabled;
  // New candidates speak for their own generation; saved rows only when alone.
  const candidates = state.items.filter(item => item.origin === 'candidate');
  const documentCaveat = documentCaveatText(
    (candidates.length ? candidates : state.items).map(item => item.question),
  );
  const submit = async () => {
    if (!selection || disabled || pending.current === state.ownerKey) return;
    const ownerKey = state.ownerKey;
    pending.current = ownerKey;
    try {
      if (
        !(await confirmRemoval(
          selection.expectedSavedQuestions,
          selection.questions,
        ))
      )
        return;
      await onSave(selection);
    } catch {
      /* The owning session presents the failure. */
    } finally {
      if (pending.current === ownerKey) pending.current = null;
    }
  };
  return (
    <VisitQuestionTemplate theme={theme}>
      {state.items.map((item, index) => {
        const id = item.question.identity!.id;
        return (
          <QuestionCard
            key={id}
            compact
            presentation={presentation}
            priorityInDetails
            selectionControl={
              <Pressable
                accessibilityRole="checkbox"
                accessibilityLabel={t('visitQuestions.inline.question.select', {
                  number: index + 1,
                })}
                accessibilityState={{
                  checked: item.selected,
                  disabled,
                }}
                disabled={disabled}
                onPress={() => onChange(inlineReviewToggle(state, id))}
                style={[
                  styles.selectionRow,
                  {
                    minWidth: theme.tokens.minTouchTarget,
                    minHeight: theme.tokens.minTouchTarget,
                  },
                ]}
                testID={`inline-visit-select-${index}`}
              >
                <CheckboxIndicator
                  checked={item.selected}
                  color={theme.colors.accentText}
                  disabled={disabled}
                />
              </Pressable>
            }
            question={item.question}
            index={index}
            count={state.items.length}
            editable
            disabled={disabled}
            theme={theme}
            onUpdate={update => onChange(inlineReviewUpdate(state, id, update))}
            onMove={offset => onChange(inlineReviewMove(state, id, offset))}
            onRemove={() => onChange(inlineReviewRemove(state, id))}
            onOpenSource={onOpenSource}
          />
        );
      })}
      {documentCaveat ? (
        <Text
          accessibilityRole="text"
          testID={`inline-visit-document-caveat-${DOCUMENT_CAVEAT_CODE}`}
          style={{
            color: theme.colors.textMuted,
            fontSize: theme.tokens.typography.sizes.caption,
            lineHeight: theme.tokens.typography.sizes.caption * 1.5,
          }}
        >
          {documentCaveat}
        </Text>
      ) : null}
      {restorationNotice ? (
        <Text
          testID="inline-visit-restoration-notice"
          accessibilityRole={restorationWarning ? 'alert' : undefined}
          style={{
            color: restorationWarning
              ? theme.colors.danger
              : theme.colors.textMuted,
          }}
        >
          {restorationNotice}
        </Text>
      ) : null}
      {saveMessage ? (
        <Text accessibilityRole="alert" style={{ color: theme.colors.danger }}>
          {saveMessage}
        </Text>
      ) : null}
      <ActionButton
        label={
          isSaving
            ? t('visitQuestions.inline.actions.saving')
            : !selection
              ? t('visitQuestions.inline.actions.save')
              : t('visitQuestions.inline.actions.saveCount', {
                  count: state.items.filter(item => item.selected).length,
                })
        }
        disabled={!selection || disabled}
        onPress={submit}
        theme={theme}
        testID="inline-visit-save"
      />
    </VisitQuestionTemplate>
  );
}

const styles = StyleSheet.create({
  selectionRow: { alignItems: 'center', justifyContent: 'center' },
});
