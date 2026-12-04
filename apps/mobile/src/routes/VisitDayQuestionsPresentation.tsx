import { AppState, StyleSheet, View } from 'react-native';
import type { Appointment } from '@orot/storage';
import type { SavedVisitQuestionsLoadState } from '../aiFeatures/integration/savedVisitQuestions';
import {
  AppointmentPreparationSnapshotSurface,
  hasAppointmentPreparationSnapshotSurface,
} from '../appointmentReminders/AppointmentPreparationSnapshotSurface';
import { NavigationRouteScrollView } from '../navigation/NavigationRouteScrollView';
import { AppText } from '../layout/AppText';
import { AppButton } from '../layout/AppButton';
import { t } from '../i18n';
import { appColors } from '../layout/appColors';
import { VisitDayQuestionsContent } from './VisitDayQuestionsContent';

export type VisitDayQuestionsSnapshot = {
  appointment: Appointment;
  saved: SavedVisitQuestionsLoadState;
};

/** Keep admitted content mounted under the native lock surface during reproof. */
export function VisitDayQuestionsPresentation({
  blocked,
  owned,
  locked,
  focused,
  state,
  failed,
  actionAdmitted,
  onLocalized,
  paintGeneration,
  onRetry,
  onOpenPreparation,
}: {
  blocked: boolean;
  owned: boolean;
  locked: boolean;
  focused: boolean;
  state: VisitDayQuestionsSnapshot | null;
  failed: boolean;
  actionAdmitted: boolean;
  onLocalized(generation: number): void;
  paintGeneration?: number;
  onRetry(): void;
  onOpenPreparation?: () => void;
}) {
  // UIKit protects an admitted body during a real lock. Until a foreground
  // witness returns, keep its layout and accessibility but withhold new actions.
  const admitted = owned && !locked && state;
  const visible =
    admitted && (!blocked || hasAppointmentPreparationSnapshotSurface)
      ? admitted
      : null;
  return (
    <NavigationRouteScrollView>
      <AppointmentPreparationSnapshotSurface
        testID="visit-day-questions"
        style={styles.container}
        onLocalized={onLocalized}
        presentationGeneration={paintGeneration}
        pointerEvents={focused ? 'auto' : 'none'}
        accessibilityElementsHidden={!focused}
        importantForAccessibility={focused ? 'auto' : 'no-hide-descendants'}
      >
        <View style={styles.header}>
          <AppText accessibilityRole="header" style={styles.title}>
            {t('visitDayQuestions.title')}
          </AppText>
          <AppText style={styles.subtitle}>
            {t('visitDayQuestions.readOnly')}
          </AppText>
        </View>
        {blocked && !visible ? null : (failed && owned) ||
          visible?.saved.status === 'error' ? (
          <>
            <AppText accessibilityRole="alert">
              {visible?.saved.status === 'error'
                ? visible.saved.message
                : t('appointments.preparation.changed')}
            </AppText>
            <AppButton
              title={t('appointments.preparation.retry')}
              disabled={blocked}
              onPress={() => {
                if (!blocked && AppState.currentState === 'active') onRetry();
              }}
              testID="visit-day-questions-retry"
            />
          </>
        ) : visible?.saved.status === 'ready' ? (
          <>
            <VisitDayQuestionsContent
              appointment={visible.appointment}
              saved={visible.saved}
            />
            {onOpenPreparation ? (
              <AppButton
                title={t('appointments.preparation.preparationTitle')}
                disabled={blocked || !actionAdmitted}
                busy={focused && blocked && !locked}
                onPress={() => {
                  if (
                    !blocked &&
                    actionAdmitted &&
                    AppState.currentState === 'active'
                  )
                    onOpenPreparation();
                }}
              />
            ) : null}
          </>
        ) : (
          <AppText>{t('appointments.preparation.loading')}</AppText>
        )}
      </AppointmentPreparationSnapshotSurface>
    </NavigationRouteScrollView>
  );
}
const styles = StyleSheet.create({
  container: { padding: 24, gap: 16 },
  header: { gap: 8 },
  title: { fontSize: 26, fontWeight: '700', lineHeight: 34 },
  subtitle: { color: appColors.secondary, fontSize: 15, lineHeight: 22 },
});
