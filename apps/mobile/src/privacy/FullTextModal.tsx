import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import {
  fullWindowOrientations,
  MeasuredModalGeometry,
} from '../layout/MeasuredModalRail';
import SafeAreaLayout from '../layout/SafeAreaLayout';
import { useRailPreservingFullscreenPresentation } from '../layout/useRailPreservingModal';
import { NavigationModal } from '../navigation/NavigationModal';

/** A read-only full text over the page that opened it. It holds no choice, so opening
 * or closing it never changes one. */
export function FullTextModal({
  id,
  visible,
  onClose,
  children,
}: {
  readonly id: string;
  readonly visible: boolean;
  readonly onClose: () => void;
  readonly children: ReactNode;
}) {
  const presentation = useRailPreservingFullscreenPresentation(visible);
  if (!visible) return null;
  return (
    <NavigationModal
      onRequestClose={onClose}
      presentationStyle={presentation.style}
      supportedOrientations={fullWindowOrientations}
      testID={`privacy-notice-modal-${id}`}
      visible
    >
      <MeasuredModalGeometry>
        <View accessibilityViewIsModal style={styles.window}>
          <SafeAreaLayout
            outerScrollIndicator
            scrollable
            scrollTestID={`privacy-notice-modal-scroll-${id}`}
          >
            <View style={styles.content}>
              {children}
              <AppButton
                onPress={onClose}
                testID={`privacy-notice-modal-close-${id}`}
                title={t('unifiedConsent.closeFullText')}
                variant="neutral"
              />
            </View>
          </SafeAreaLayout>
        </View>
      </MeasuredModalGeometry>
    </NavigationModal>
  );
}

const styles = StyleSheet.create({
  window: {
    flex: 1,
    backgroundColor: appColors.background,
  },
  content: {
    gap: appSpacing.lg,
    paddingHorizontal: appSpacing.lg,
    paddingVertical: appSpacing.md,
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
});
