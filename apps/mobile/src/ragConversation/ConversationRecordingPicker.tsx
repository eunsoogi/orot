import { StyleSheet, View } from 'react-native';
import { ConversationReferencePickerSheet } from './ConversationReferencePickerSheet';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { VirtualMaterialLibraryRows } from '../layout/MaterialLibraryRows';
import { MaterialLibraryFace } from '../layout/MaterialLibrarySwipeRow';
import { RecordingLibraryHeading } from '../recording/RecordingLibraryHeading';
import { RecordingLibraryRowFace } from '../recording/RecordingLibraryRowFace';
import { recordingLibraryStyles } from '../recording/RecordingLibraryPanel.styles';
import {
  ambiguousPickerDateRows,
  recordingLabel,
} from './savedAttachmentLabel';
import { formatDateTime, t } from '../i18n';
import type { useConversationRecordingAttachment } from './useConversationRecordingAttachment';
import { appSpacing } from '../layout/appSpacing';

/** Reuses the library face without borrowing browse playback or swipe authority. */
export function ConversationRecordingPicker({
  attachment,
}: {
  readonly attachment: ReturnType<typeof useConversationRecordingAttachment>;
}) {
  const { rows, failed, more, loading } = attachment.page;
  const dateLabel = (at: string) => formatDateTime(new Date(at));
  const ambiguousDates = ambiguousPickerDateRows(rows, row => [
    row.title ?? t('ragConversation.recording.unnamed'),
    dateLabel(row.createdAt),
  ]);
  return (
    <ConversationReferencePickerSheet
      cancel={{
        id: 'page:close-conversation-recordings',
        testID: 'conversation-recording-close',
      }}
      close={attachment.close}
      dockTestID="conversation-recording-actions"
      windowTestID="conversation-recording-picker"
    >
      <VirtualMaterialLibraryRows
        testID="conversation-recording-options"
        accessibilityLabel={t('ragConversation.recording.select')}
        groupTestID="recording-library-list"
        rows={rows}
        keyExtractor={row => row.key}
        ListHeaderComponent={
          <RecordingLibraryHeading
            destination
            description={t('ragConversation.recording.selectHelp')}
          />
        }
        renderRow={(row, index) => {
          const { title, name, summary } = recordingLabel(row, index);
          return (
            <MaterialLibraryFace
              divider={index + 1 < rows.length}
              testID={`recording-row-content-${row.id}`}
            >
              <View
                style={[
                  recordingLibraryStyles.summaryActionRow,
                  recordingLibraryStyles.materialContent,
                ]}
              >
                <RecordingLibraryRowFace
                  id={row.id}
                  title={title}
                  at={row.createdAt}
                  durationMs={row.recordingDurationMs ?? null}
                  disabled={false}
                  label={name}
                  dateLabel={
                    ambiguousDates.has(index)
                      ? summary
                      : dateLabel(row.createdAt)
                  }
                  onOpen={() => {
                    attachment.pick(row).catch(() => {});
                  }}
                />
              </View>
            </MaterialLibraryFace>
          );
        }}
        ListEmptyComponent={
          !loading && !failed && !more && !attachment.page.unsupported ? (
            <AppText style={styles.notice}>
              {t('ragConversation.recording.empty')}
            </AppText>
          ) : undefined
        }
        ListFooterComponent={
          loading ? (
            <AppText accessibilityLiveRegion="polite" style={styles.notice}>
              {t('ragConversation.loading')}
            </AppText>
          ) : failed || more || attachment.page.unsupported ? (
            <View>
              {attachment.page.unsupported ? (
                <AppText accessibilityRole="alert" style={styles.notice}>
                  {t('ragConversation.recording.unsupported')}
                </AppText>
              ) : null}
              {failed ? (
                <AppText accessibilityRole="alert" style={styles.notice}>
                  {t('ragConversation.recording.unavailable')}
                </AppText>
              ) : null}
              {failed || more ? (
                <AppButton
                  title={t(
                    failed
                      ? 'ragConversation.recording.retry'
                      : 'ragConversation.recording.more',
                  )}
                  variant="text"
                  onPress={attachment.more}
                />
              ) : null}
            </View>
          ) : undefined
        }
      />
    </ConversationReferencePickerSheet>
  );
}

const styles = StyleSheet.create({
  notice: { color: appColors.secondary, padding: appSpacing.lg },
});
