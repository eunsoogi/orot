import { useState, type ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';
import {
  AppointmentPreparationSnapshotSurface,
  hasAppointmentPreparationSnapshotSurface,
} from '../../appointmentReminders/AppointmentPreparationSnapshotSurface';

export type OverviewSnapshotPresentation = {
  certified: boolean;
  interactive: boolean;
  onCovered: () => void;
};

/** Keep an admitted body mounted only while its exact native surface owns the privacy cover. */
export function OverviewProtectedSnapshot({
  children,
  testID,
  contentTestID,
  contentStyle,
  interactive,
  certified,
  onCovered,
}: {
  children: ReactNode;
  testID?: string;
  contentTestID?: string;
  contentStyle?: ViewProps['style'];
} & OverviewSnapshotPresentation) {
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
      testID={testID}
      pointerEvents={interactive ? 'auto' : 'none'}
      retireOnWindowRebind
      parkOnSameWindowDetach
      onBound={setBoundGeneration}
      onLocalized={revoke}
      onDetached={revoke}
    >
      <View
        style={contentStyle}
        testID={contentTestID}
        accessibilityElementsHidden={!interactive}
        importantForAccessibility={interactive ? 'auto' : 'no-hide-descendants'}
      >
        {certified || boundGeneration !== undefined ? children : null}
      </View>
    </AppointmentPreparationSnapshotSurface>
  );
}

export { hasAppointmentPreparationSnapshotSurface as hasOverviewProtectedSnapshot };
