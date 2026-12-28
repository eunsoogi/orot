import { Modal, ScrollView, StyleSheet, View } from 'react-native';
import { formatDateTime } from '../i18n';
import { conversationDeletionCopy as copy } from '../i18n/conversationDeletionKo';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import type {
  ConversationSessionDeletionPreview,
  SessionDeletionPreviewItemKind,
} from '../storage/conversationSessionDeletion';

const itemKindLabel: Record<SessionDeletionPreviewItemKind, string> = {
  answer: '대화 답변',
  report_turn: '대화 속 보고서',
  unavailable: '현재 열 수 없는 항목',
  authored_question: '보낸 메시지',
  direct_photo: '사진 답변',
  voice_call: '음성 통화 기록',
  saved_call_answer: '따로 저장한 통화 답변',
  saved_research: '저장한 조사 결과',
};

/**
 * Mandatory single-session preview shown before confirming whole-conversation
 * deletion. Lists the exact session time range and owned items (including
 * unavailable entries without their content) and never includes standalone
 * summaries.
 */
export function ConversationSessionDeletionPreviewModal({
  preview,
  onClose,
  onConfirmDelete,
}: {
  readonly preview: ConversationSessionDeletionPreview | null;
  readonly onClose: () => void;
  readonly onConfirmDelete: () => void;
}) {
  if (!preview) return null;
  const range =
    preview.startedAt && preview.endedAt
      ? preview.startedAt === preview.endedAt
        ? formatDateTime(new Date(preview.startedAt))
        : `${formatDateTime(new Date(preview.startedAt))} ~ ${formatDateTime(new Date(preview.endedAt))}`
      : null;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View
        style={styles.backdrop}
        accessibilityViewIsModal
        testID="conversation-session-delete-preview"
      >
        <View style={styles.sheet}>
          <AppText accessibilityRole="header" style={styles.heading}>
            {copy.sessionPreviewTitle}
          </AppText>
          {range ? (
            <AppText
              style={styles.range}
              testID="conversation-session-delete-range"
            >
              {range}
            </AppText>
          ) : null}
          <ScrollView style={styles.list}>
            {preview.items.map(item => (
              <View
                key={`${item.kind}:${item.id}`}
                style={styles.row}
                testID={`session-preview-item-${item.kind}-${item.id}`}
              >
                <AppText style={styles.kind}>
                  {itemKindLabel[item.kind]}
                </AppText>
                {item.createdAt ? (
                  <AppText style={styles.meta}>
                    {formatDateTime(new Date(item.createdAt))}
                  </AppText>
                ) : null}
                {item.unavailable ? (
                  <AppText style={styles.meta}>
                    {copy.unavailableMaterial}
                  </AppText>
                ) : null}
              </View>
            ))}
          </ScrollView>
          <View style={styles.actions}>
            <AppButton
              testID="conversation-session-delete-close"
              title={copy.close}
              variant="neutral"
              onPress={onClose}
            />
            <AppButton
              testID="conversation-session-delete-confirm"
              title={copy.sessionAction}
              variant="destructive"
              onPress={onConfirmDelete}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: appColors.background,
    justifyContent: 'center',
    padding: appSpacing.lg,
  },
  sheet: {
    backgroundColor: appColors.surface,
    borderRadius: appRadii.lg,
    maxHeight: '80%',
    padding: appSpacing.lg,
    gap: appSpacing.md,
  },
  heading: { fontSize: appFontSizes.title3, fontWeight: '700' },
  range: { color: appColors.secondary, fontSize: appFontSizes.footnote },
  list: { maxHeight: 320 },
  row: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: appColors.border,
    paddingVertical: appSpacing.sm,
    gap: appSpacing.xs,
  },
  kind: { fontSize: appFontSizes.body, fontWeight: '600' },
  meta: { color: appColors.secondary, fontSize: appFontSizes.footnote },
  actions: { gap: appSpacing.sm },
});
