import { Modal, ScrollView, StyleSheet } from 'react-native';
import { AppointmentPreparationSnapshotSurface } from '../appointmentReminders/AppointmentPreparationSnapshotSurface';
import { t } from '../i18n';
import { AppButton } from '../layout/AppButton';
import { AppText } from '../layout/AppText';
import { PageHeading } from '../layout/PageHeading';
import { appColors } from '../layout/appColors';
import { HealthTimelineRecordDetail } from './HealthTimelineRecordDetail';
import type { TimelineRecord } from './healthTimelineRecords';

/** Keep VoiceOver inside the source detail until it closes or its read authority retires. */
export function HealthTimelineDetailSheet({
  active,
  detail,
  closeDetail,
  onProtectionCover,
}: {
  readonly active: boolean;
  readonly detail: TimelineRecord | 'loading' | 'missing' | 'failed' | null;
  readonly closeDetail: () => void;
  readonly onProtectionCover: () => void;
}) {
  return (
    <Modal
      visible={active && detail !== null}
      onRequestClose={closeDetail}
      presentationStyle="pageSheet"
      animationType="slide"
    >
      <AppointmentPreparationSnapshotSurface
        accessibilityViewIsModal
        style={styles.modal}
        onLocalized={onProtectionCover}
      >
        <ScrollView contentContainerStyle={styles.content}>
          <PageHeading testID="health-timeline-detail-title">
            {t('healthTimeline.detail')}
          </PageHeading>
          {typeof detail === 'object' && detail ? (
            <HealthTimelineRecordDetail row={detail} />
          ) : (
            <AppText accessibilityLiveRegion="polite">
              {detail === 'missing'
                ? t('healthTimeline.missing')
                : detail === 'failed'
                  ? t('healthTimeline.failed')
                  : t('healthTimeline.loading')}
            </AppText>
          )}
          <AppButton
            title={t('healthTimeline.close')}
            variant="secondary"
            testID="health-timeline-close-detail"
            onPress={closeDetail}
          />
        </ScrollView>
      </AppointmentPreparationSnapshotSurface>
    </Modal>
  );
}

const styles = StyleSheet.create({
  content: { gap: 12, padding: 16 },
  modal: { flex: 1, backgroundColor: appColors.surface },
});
