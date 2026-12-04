import { useState, type ReactNode } from 'react';
import { AppointmentPreparationSnapshotSurface } from '../appointmentReminders/AppointmentPreparationSnapshotSurface';

export function SavedMemoryProtectionSurface({
  children,
  onProtectionLost,
}: {
  children: ReactNode;
  onProtectionLost(): void;
}) {
  const [coverage, setCoverage] = useState<number>();
  return (
    <AppointmentPreparationSnapshotSurface
      onLocalized={generation => {
        onProtectionLost();
        setCoverage(generation);
      }}
      presentationGeneration={coverage}
    >
      {children}
    </AppointmentPreparationSnapshotSurface>
  );
}
