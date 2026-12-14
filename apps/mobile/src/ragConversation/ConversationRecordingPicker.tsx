import { FlatList, StyleSheet, View } from 'react-native';
import { ConfirmActionSheetSurface } from '../layout/ConfirmActionSheetSurface';
import { useMeasuredModalPresentation } from '../layout/MeasuredModalRail';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { recordingLabel } from './savedAttachmentLabel';
import { t } from '../i18n';
import { NavigationModal } from '../navigation/NavigationModal';
import type { useConversationRecordingAttachment } from './useConversationRecordingAttachment';
import { appSpacing } from '../layout/appSpacing';

/** Native modal with rows limited to titles and recorded times, no transcript previews. */
export function ConversationRecordingPicker({
  attachment,
}: {
  readonly attachment: ReturnType<typeof useConversationRecordingAttachment>;
}) {
  const { modalProps } = useMeasuredModalPresentation();
  const { rows, failed, more, loading } = attachment.page;
  return (
    <NavigationModal {...modalProps} onRequestClose={attachment.close}>
      <ConfirmActionSheetSurface
        backgroundColor={appColors.surface}
        cancel={{
          id: 'page:close-conversation-recordings',
          label: t('ragConversation.recording.close'),
          testID: 'conversation-recording-close',
        }}
        onCancel={attachment.close}
        dockTestID="conversation-recording-actions"
        windowTestID="conversation-recording-picker"
      >
        <FlatList
          testID="conversation-recording-options"
          accessibilityLabel={t('ragConversation.recording.select')}
          style={styles.list}
          data={rows}
          keyExtractor={row => row.key}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item, index }) => {
            const { title, summary } = recordingLabel(item, index);
            return (
              <AppButton
                title={title}
                summary={summary}
                variant="list"
                onPress={() => {
                  attachment.pick(item).catch(() => {});
                }}
              />
            );
          }}
          ListEmptyComponent={
            !loading && !failed && !more ? (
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
      </ConfirmActionSheetSurface>
    </NavigationModal>
  );
}

const styles = StyleSheet.create({
  list: { flex: 1 },
  notice: { color: appColors.secondary, padding: appSpacing.lg },
});
