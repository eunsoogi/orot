import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { ConfirmActionSheetSurface } from '../layout/ConfirmActionSheetSurface';
import { useMeasuredModalPresentation } from '../layout/MeasuredModalRail';
import { NavigationModal } from '../navigation/NavigationModal';

/** Shared titleless chooser shell; catalog reads and selection remain with the hook. */
export function GeneratedMaterialPickerSurface({
  close,
  children,
}: {
  readonly close: () => void;
  readonly children: ReactNode;
}) {
  const { modalProps } = useMeasuredModalPresentation();
  return (
    <NavigationModal {...modalProps} onRequestClose={close}>
      <ConfirmActionSheetSurface
        backgroundColor={appColors.surface}
        cancel={{
          id: 'page:conversation-materials-close',
          label: t('ragConversation.recording.close'),
          testID: 'conversation-materials-close',
        }}
        onCancel={close}
        dockTestID="conversation-materials-dock"
        windowTestID="conversation-materials-window"
      >
        <View style={styles.page}>{children}</View>
      </ConfirmActionSheetSurface>
    </NavigationModal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: appSpacing.lg },
});
