import type { ComponentProps, ReactNode } from 'react';
import { AppointmentReminderProvider } from '../../../appointmentReminders/AppointmentReminderContext';
import { createAiFeatureServices } from '../../../aiFeatures/integration/featureServices';
import { consent } from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { OverviewOwnedArtifacts } from '../OverviewOwnedArtifacts';

/** The stock, continuously owned Overview shell for saved Visit reader
 * fixtures. Each caller supplies its original runtime, reader and children. */
export function savedVisitOverviewScene(
  runtime: ComponentProps<typeof AppointmentReminderProvider>['runtime'],
  prepare: ComponentProps<typeof OverviewOwnedArtifacts>['prepare'],
  children: ReactNode,
) {
  return (
    <AppointmentReminderProvider runtime={runtime}>
      <OverviewOwnedArtifacts
        isCurrent={() => true}
        retainedPresentation={() => true}
        ownership={{ isCurrent: () => true, subscribe: () => () => {} }}
        services={createAiFeatureServices(consent, {})}
        onOpenSource={jest.fn()}
        prepare={prepare}
      >
        {children}
      </OverviewOwnedArtifacts>
    </AppointmentReminderProvider>
  );
}
