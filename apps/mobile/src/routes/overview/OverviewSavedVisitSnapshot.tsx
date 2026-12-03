import { StyleSheet, View } from 'react-native';
import { OverviewProtectedSnapshot } from './OverviewProtectedSnapshot';
import type { Appointment } from '@orot/domain';
import type { Published } from './useOverviewSavedVisitPreview';
import { AppText } from '../../layout/AppText';
import { VisitDayQuestionsContent } from '../VisitDayQuestionsContent';

export function renderSavedVisitPreview({
  appointment,
  published,
  canCertify,
  canAct,
  onCovered,
}: {
  appointment: Appointment;
  published: Exclude<Published, { status: 'empty' }>;
  canCertify: boolean;
  canAct: () => boolean;
  onCovered: () => void;
}) {
  return (
    <OverviewProtectedSnapshot
      certified={canCertify}
      interactive={canAct()}
      onCovered={onCovered}
    >
      <View style={styles.content} testID="overview-saved-visit-questions">
        {published.status === 'populated' ? (
          <VisitDayQuestionsContent
            appointment={appointment}
            saved={published.saved}
            presentation="overview"
          />
        ) : (
          <AppText accessibilityRole="alert">{published.message}</AppText>
        )}
      </View>
    </OverviewProtectedSnapshot>
  );
}

const styles = StyleSheet.create({ content: { gap: 12 } });
