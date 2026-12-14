import type { ReactNode } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { ConfirmActionSheetSurface } from '../layout/ConfirmActionSheetSurface';
import { useMeasuredModalPresentation } from '../layout/MeasuredModalRail';
import { NavigationModal } from '../navigation/NavigationModal';
import { t } from '../i18n';

export function AttachmentChooserModal({
  visible,
  cancel,
  dismissed,
  children,
}: {
  readonly visible: boolean;
  readonly cancel: () => void;
  readonly dismissed: () => void;
  readonly children: ReactNode;
}) {
  const { modalProps } = useMeasuredModalPresentation();
  return (
    <NavigationModal
      testID="conversation-attachment-sheet"
      visible={visible}
      {...modalProps}
      onRequestClose={cancel}
      onDismiss={dismissed}
    >
      <ConfirmActionSheetSurface
        backgroundColor={appColors.surface}
        cancel={{
          id: 'page:conversation-attachments-close',
          label: t('ragConversation.photo.consentCancel'),
          testID: 'conversation-attachments-close',
        }}
        onCancel={cancel}
        dockTestID="conversation-attachments-dock"
        windowTestID="conversation-attachments-window"
      >
        <ScrollView
          accessibilityLabel={t('ragConversation.attachment.open')}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      </ConfirmActionSheetSurface>
    </NavigationModal>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: appSpacing.lg,
    gap: appSpacing.sm,
    maxWidth: 600,
    width: '100%',
    alignSelf: 'center',
  },
});
