import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  AppointmentPreparationSnapshotSurface,
  hasAppointmentPreparationSnapshotSurface,
} from '../../appointmentReminders/AppointmentPreparationSnapshotSurface';

/** Retain only the shell while the selected saved Visit rechecks its owner. */
export function OverviewSavedVisitSnapshot({
  children,
  interactive,
  onCovered,
}: {
  children: ReactNode;
  interactive: boolean;
  onCovered: () => void;
}) {
  if (!hasAppointmentPreparationSnapshotSurface) return children;
  return (
    <AppointmentPreparationSnapshotSurface
      pointerEvents={interactive ? 'auto' : 'none'}
      retireOnWindowRebind
      parkOnSameWindowDetach
      onLocalized={onCovered}
      onDetached={onCovered}
    >
      <View
        accessibilityElementsHidden={!interactive}
        importantForAccessibility={interactive ? 'auto' : 'no-hide-descendants'}
      >
        {children}
      </View>
    </AppointmentPreparationSnapshotSurface>
  );
}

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
    <OverviewSavedVisitSnapshot interactive={canAct()} onCovered={onCovered}>
      {canCertify ? (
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
      ) : null}
    </OverviewSavedVisitSnapshot>
  );
}

const styles = StyleSheet.create({ content: { gap: 12 } });
