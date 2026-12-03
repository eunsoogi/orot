import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import {
  AppointmentPreparationSnapshotSurface,
  hasAppointmentPreparationSnapshotSurface,
} from '../../appointmentReminders/AppointmentPreparationSnapshotSurface';

/** Passive content may stay mounted only under its already-armed native shield. */
export function OverviewSavedVisitSnapshot({
  children,
  interactive,
  certified,
  onCovered,
}: {
  children: ReactNode;
  interactive: boolean;
  certified: boolean;
  onCovered: () => void;
}) {
  const [boundGeneration, setBoundGeneration] = useState<number>();
  if (!hasAppointmentPreparationSnapshotSurface) {
    return certified ? children : null;
  }
  const revoke = () => {
    setBoundGeneration(undefined);
    onCovered();
  };
  return (
    <AppointmentPreparationSnapshotSurface
      pointerEvents={interactive ? 'auto' : 'none'}
      retireOnWindowRebind
      parkOnSameWindowDetach
      onBound={setBoundGeneration}
      onLocalized={revoke}
      onDetached={revoke}
    >
      <View
        accessibilityElementsHidden={!interactive}
        importantForAccessibility={interactive ? 'auto' : 'no-hide-descendants'}
      >
        {certified || boundGeneration !== undefined ? children : null}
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
    <OverviewSavedVisitSnapshot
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
    </OverviewSavedVisitSnapshot>
  );
}

const styles = StyleSheet.create({ content: { gap: 12 } });
