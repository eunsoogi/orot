import { StyleSheet, View } from 'react-native';
import type { HealthKitAuthorizationFailure } from '../healthkit/autoSyncSettings';
import { t } from '../i18n';
import { AppText as Text } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appFontSizes, appLineHeights } from '../layout/appTypography';
import { appSpacing } from '../layout/appSpacing';

/** Presents localized retry guidance without exposing native error text or codes. */
export function HealthDataAuthorizationRecoveryNotice({
  failure,
}: {
  readonly failure: HealthKitAuthorizationFailure;
}) {
  return (
    <View style={styles.group} testID="health-data-authorization-recovery">
      <Text
        accessibilityRole="alert"
        style={styles.error}
        testID="health-data-authorization-failure"
      >
        {authorizationFailureMessage(failure)}
      </Text>
      <Text style={styles.note} testID="health-data-authorization-diagnostic">
        {t('settings.healthData.authorizationDiagnostic', {
          stage: authorizationStageLabel(failure.stage),
          code: authorizationCodeLabel(failure.code),
        })}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  error: {
    color: appColors.danger,
    fontSize: appFontSizes.subhead,
    lineHeight: appLineHeights.subhead,
  },
  group: { gap: appSpacing.sm },
  note: {
    color: appColors.secondary,
    fontSize: appFontSizes.footnote,
    lineHeight: appLineHeights.subhead,
  },
});

function authorizationFailureMessage(
  failure: HealthKitAuthorizationFailure,
): string {
  if (failure.code === 'healthDataUnavailable') {
    return t('settings.healthData.authorizationUnavailable');
  }
  if (failure.code === 'unsupportedFeature') {
    return t('settings.healthData.authorizationUnsupportedFeature');
  }
  switch (failure.stage) {
    case 'standardRequest':
      return t('settings.healthData.authorizationStandardRequestFailed');
    case 'medicationRequest':
      return t('settings.healthData.authorizationMedicationRequestFailed');
    case 'presentation':
      return t('settings.healthData.authorizationPresentationFailed');
    default:
      return t('settings.healthData.authorizationRequestFailed');
  }
}

function authorizationStageLabel(
  stage: HealthKitAuthorizationFailure['stage'],
): string {
  switch (stage) {
    case 'availability':
      return t(
        'settings.healthData.authorizationDiagnostic.stage.availability',
      );
    case 'standardRequest':
      return t(
        'settings.healthData.authorizationDiagnostic.stage.standardRequest',
      );
    case 'medicationRequest':
      return t(
        'settings.healthData.authorizationDiagnostic.stage.medicationRequest',
      );
    case 'presentation':
      return t(
        'settings.healthData.authorizationDiagnostic.stage.presentation',
      );
    case 'authorization':
      return t(
        'settings.healthData.authorizationDiagnostic.stage.authorization',
      );
  }
}

function authorizationCodeLabel(
  code: HealthKitAuthorizationFailure['code'],
): string {
  switch (code) {
    case 'healthDataUnavailable':
      return t(
        'settings.healthData.authorizationDiagnostic.code.healthDataUnavailable',
      );
    case 'unsupportedFeature':
      return t(
        'settings.healthData.authorizationDiagnostic.code.unsupportedFeature',
      );
    case 'requestFailed':
      return t(
        'settings.healthData.authorizationDiagnostic.code.requestFailed',
      );
    case 'presentationUnavailable':
      return t(
        'settings.healthData.authorizationDiagnostic.code.presentationUnavailable',
      );
  }
}
