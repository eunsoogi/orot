import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { appSpacing } from '../layout/appSpacing';
import { ConversationReferencePickerSheet } from './ConversationReferencePickerSheet';

/** Shared titleless chooser shell; catalog reads and selection remain with the hook. */
export function GeneratedMaterialPickerSurface({
  close,
  children,
}: {
  readonly close: () => void;
  readonly children: ReactNode;
}) {
  return (
    <ConversationReferencePickerSheet
      cancel={{
        id: 'page:conversation-materials-close',
        testID: 'conversation-materials-close',
      }}
      close={close}
      dockTestID="conversation-materials-dock"
      windowTestID="conversation-materials-window"
    >
      <View style={styles.page}>{children}</View>
    </ConversationReferencePickerSheet>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, padding: appSpacing.lg },
});
