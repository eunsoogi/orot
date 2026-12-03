import type { ReactNode } from 'react';
import { View } from 'react-native';
import { AppointmentPreparationSnapshotSurface } from '../../appointmentReminders/AppointmentPreparationSnapshotSurface';

/** Preserve the existing UIKit protection cover for Overview's Visit cards. */
export function OverviewProtectedSnapshot({
  children,
  testID,
  contentTestID,
  onCovered,
}: {
  children: ReactNode;
  testID?: string;
  contentTestID?: string;
  onCovered: () => void;
}) {
  return (
    <AppointmentPreparationSnapshotSurface
      testID={testID}
      retireOnWindowRebind
      parkOnSameWindowDetach
      onLocalized={onCovered}
      onDetached={onCovered}
    >
      <View testID={contentTestID}>{children}</View>
    </AppointmentPreparationSnapshotSurface>
  );
}
