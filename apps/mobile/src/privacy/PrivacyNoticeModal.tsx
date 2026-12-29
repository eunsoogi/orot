import { StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import type { PrivacyNoticeDocumentContent } from '../i18n/privacyNoticeTypes';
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
import { PrivacyNoticeDocument } from './PrivacyNoticeDocument';

interface PrivacyNoticeModalProps {
  readonly document: PrivacyNoticeDocumentContent | null;
  readonly onClose: () => void;
}

/**
 * Full-text read-only modal opened from Unified Consent.
 * Opening or closing this modal never modifies any consent checkbox state.
 */
export function PrivacyNoticeModal({
  document,
  onClose,
}: PrivacyNoticeModalProps) {
  const presentation = useRailPreservingFullscreenPresentation(
    document !== null,
  );
  if (!document) return null;

  return (
    <NavigationModal
      onRequestClose={onClose}
      presentationStyle={presentation.style}
      supportedOrientations={fullWindowOrientations}
      testID={`privacy-notice-modal-${document.id}`}
      visible
    >
      <MeasuredModalGeometry>
        <View accessibilityViewIsModal style={styles.window}>
          <SafeAreaLayout
            outerScrollIndicator
            scrollable
            scrollTestID={`privacy-notice-modal-scroll-${document.id}`}
          >
            <View style={styles.content}>
              <PrivacyNoticeDocument
                document={document}
                testID={`privacy-notice-modal-document-${document.id}`}
              />
              <AppButton
                onPress={onClose}
                testID={`privacy-notice-modal-close-${document.id}`}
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
