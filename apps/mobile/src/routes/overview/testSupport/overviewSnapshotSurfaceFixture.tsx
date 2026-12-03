import { useLayoutEffect } from 'react';
import { View, type ViewProps } from 'react-native';

/** Model a native surface that has bound its exact window before suspension. */
export function BoundOverviewSnapshotSurface({
  onBound,
  ...props
}: ViewProps & { onBound?: (generation: number) => void }) {
  useLayoutEffect(() => onBound?.(1), [onBound]);
  return <View {...props} />;
}

export const overviewSnapshotSurfaceFixture = {
  hasAppointmentPreparationSnapshotSurface: true,
  AppointmentPreparationSnapshotSurface: BoundOverviewSnapshotSurface,
};
