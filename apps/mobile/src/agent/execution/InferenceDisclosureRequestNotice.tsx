import { View } from 'react-native';
import { t } from '../../i18n';
import { AppText as Text } from '../../layout/AppText';
import { disclosureStyles as styles } from './InferenceDisclosureStyles';

/** How long the consent before one request lasts, and where a remembered one ends. */
export function InferenceDisclosureRequestNotice({
  remember,
  withdrawable,
}: {
  readonly remember: boolean;
  readonly withdrawable: boolean;
}) {
  return (
    <View style={styles.notice}>
      <Text style={styles.noticeTitle}>
        {remember
          ? t('medicalAppointments.inferenceDisclosure.remember')
          : t('medicalAppointments.inferenceDisclosure.oneTime')}
      </Text>
      <Text style={styles.noticeBody}>
        {remember
          ? t('medicalAppointments.inferenceDisclosure.changes')
          : t('medicalAppointments.inferenceDisclosure.unavailable')}
      </Text>
      {withdrawable ? (
        <Text style={styles.footerNote}>
          {t('medicalAppointments.inferenceDisclosure.settingsHint')}
        </Text>
      ) : null}
    </View>
  );
}
