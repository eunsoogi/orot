import { View } from 'react-native';
import type { ComponentProps } from 'react';
import {
  AppointmentPreparationSnapshotSurface,
  hasAppointmentPreparationSnapshotSurface,
} from '../../appointmentReminders/AppointmentPreparationSnapshotSurface';
import { ConversationVisitQuestionCard } from '../../aiFeatures/integration/ConversationVisitQuestionCard';

export { hasAppointmentPreparationSnapshotSurface as canShieldRetainedVisit };

type Props = ComponentProps<typeof ConversationVisitQuestionCard>;

export function OverviewVisitQuestionsEditor({
  current,
  revalidate,
  operations,
  onOpenSource,
  enabled,
  showBody,
  onCovered,
  ...props
}: Props & {
  readonly current: () => boolean;
  readonly revalidate: () => Promise<boolean>;
  readonly enabled: boolean;
  readonly showBody: boolean;
  readonly onCovered: () => void;
}) {
  const card = (
    <ConversationVisitQuestionCard
      {...props}
      key={props.message.retainedTurnId}
      presentation="overview-widget"
      canInteract={current}
      operations={{
        ...operations,
        async save(input) {
          if (!current() || !(await revalidate()) || !current())
            throw new Error('The overview visit owner changed.');
          return operations.save(input);
        },
      }}
      services={{
        resolveSource: source =>
          current() ? props.services.resolveSource(source) : undefined,
        registerVisitQuestionSource: (source, validate) =>
          current()
            ? props.services.registerVisitQuestionSource(source, validate)
            : source,
      }}
      onOpenSource={source => {
        if (current()) onOpenSource(source);
      }}
    />
  );
  return hasAppointmentPreparationSnapshotSurface ? (
    <AppointmentPreparationSnapshotSurface
      testID="overview-visit-snapshot-surface"
      pointerEvents={enabled ? 'auto' : 'none'}
      retireOnWindowRebind
      parkOnSameWindowDetach
      onLocalized={onCovered}
      onDetached={onCovered}
    >
      {/* UIKit owns the outer accessibility hide during protected-data loss. */}
      <View
        accessibilityElementsHidden={!enabled}
        importantForAccessibility={enabled ? 'auto' : 'no-hide-descendants'}
        testID="overview-visit-snapshot-content"
      >
        {showBody ? card : null}
      </View>
    </AppointmentPreparationSnapshotSurface>
  ) : showBody ? (
    card
  ) : null;
}
