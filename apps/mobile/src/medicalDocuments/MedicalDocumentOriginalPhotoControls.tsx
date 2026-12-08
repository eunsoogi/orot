import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { MedicalDocumentImportError } from './medicalDocumentNativeBridge';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';

export type PhotoErrorStatus =
  'missing' | 'unavailable' | 'unsupported' | 'corrupt';

/** Provides an explicit retry path for saved originals that cannot be shown. */
export function PhotoError({
  message,
  onRetry,
  testID,
}: {
  readonly message: string;
  readonly onRetry: () => void;
  readonly testID: string;
}) {
  return (
    <View style={styles.error} testID={testID}>
      <Text accessibilityLiveRegion="polite" style={styles.statusText}>
        {message}
      </Text>
      <Pressable
        accessibilityRole="button"
        onPress={onRetry}
        style={styles.retryButton}
        testID="medical-document-source-original-retry"
      >
        <Text style={styles.retryText}>
          {t('medicalDocument.source.original.retry')}
        </Text>
      </Pressable>
    </View>
  );
}

/** Keeps native file-store failures distinct from an image-decoding failure. */
export function photoErrorState(error: unknown): PhotoErrorStatus {
  if (!(error instanceof MedicalDocumentImportError)) return 'unavailable';
  switch (error.code) {
    case 'ORIGINAL_MISSING':
      return 'missing';
    case 'UNSUPPORTED_ORIGINAL':
      return 'unsupported';
    case 'CORRUPT_ORIGINAL':
      return 'corrupt';
    case 'ORIGINAL_UNAVAILABLE':
    default:
      return 'unavailable';
  }
}

const styles = StyleSheet.create({
  statusText: {
    color: appColors.secondary,
    flexShrink: 1,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  error: {
    alignItems: 'flex-start',
    gap: appSpacing.compact,
    padding: appSpacing.lg,
  },
  retryButton: {
    alignItems: 'center',
    borderColor: appColors.border,
    borderRadius: appRadii.md,
    borderWidth: StyleSheet.hairlineWidth,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: appSpacing.cozy,
  },
  retryText: {
    color: appColors.primaryText,
    fontSize: appFontSizes.subhead,
    fontWeight: '600',
  },
});
