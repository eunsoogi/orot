import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppSymbol } from '../layout/AppSymbol';
import { AppButton } from '../layout/AppButton';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import {
  MeasuredModalGeometry,
  useMeasuredModalCloseRail,
  useMeasuredModalPresentation,
} from '../layout/MeasuredModalRail';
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
  readonly children: (inlineCancel: ReactNode) => ReactNode;
}) {
  const { fullWindow, modalProps } = useMeasuredModalPresentation();
  return (
    <NavigationModal
      testID="conversation-attachment-sheet"
      visible={visible}
      {...modalProps}
      onRequestClose={cancel}
      onDismiss={dismissed}
    >
      <MeasuredModalGeometry>
        <AttachmentChooserModalBody cancel={cancel} fullWindow={fullWindow}>
          {children}
        </AttachmentChooserModalBody>
      </MeasuredModalGeometry>
    </NavigationModal>
  );
}

function AttachmentChooserModalBody({
  cancel,
  fullWindow,
  children,
}: {
  readonly cancel: () => void;
  readonly fullWindow: boolean;
  readonly children: (inlineCancel: ReactNode) => ReactNode;
}) {
  const rail = useMeasuredModalCloseRail(0, fullWindow);
  const label = t('ragConversation.photo.consentCancel');
  return (
    <View
      style={styles.surface}
      accessibilityViewIsModal
      onAccessibilityEscape={cancel}
    >
      <SafeAreaView style={[styles.surface, rail?.content]}>
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          {children(
            rail ? null : (
              <AppButton variant="cancel" title={label} onPress={cancel} />
            ),
          )}
        </ScrollView>
      </SafeAreaView>
      {rail ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={label}
          onPress={cancel}
          style={[styles.railCancel, rail.control]}
        >
          <AppSymbol name="xmark" size={20} />
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  railCancel: { alignItems: 'center', justifyContent: 'center' },
  surface: { flex: 1, backgroundColor: appColors.surface },
  content: {
    padding: appSpacing.lg,
    gap: appSpacing.sm,
    maxWidth: 600,
    width: '100%',
    alignSelf: 'center',
  },
});
