import type { ComponentProps } from 'react';
import { View } from 'react-native';
import {
  VisitAppointmentChangedError,
  VisitReviewOutdatedError,
} from '../../agent/visitQuestions/saveRefusal';
import { ConversationVisitQuestionCard } from '../../aiFeatures/integration/ConversationVisitQuestionCard';
import { overviewVisitMessageReceipt } from './overviewVisitDisplayReceipt';

type Props = ComponentProps<typeof ConversationVisitQuestionCard>;

export function OverviewVisitQuestionsEditor({
  current,
  revalidate,
  operations,
  onOpenSource,
  ...props
}: Props & {
  readonly current: () => boolean;
  readonly revalidate: () => Promise<boolean>;
}) {
  const card = (
    <ConversationVisitQuestionCard
      {...props}
      key={overviewVisitMessageReceipt(props.message)}
      presentation="overview-widget"
      canInteract={current}
      operations={{
        ...operations,
        async save(input) {
          const outdated = 'The overview visit owner changed.';
          if (!current()) throw new VisitReviewOutdatedError(outdated);
          if (!(await revalidate()))
            throw new VisitAppointmentChangedError(outdated);
          if (!current()) throw new VisitReviewOutdatedError(outdated);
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
  return (
    <View testID="overview-visit-snapshot-surface">
      <View testID="overview-visit-snapshot-content">{card}</View>
    </View>
  );
}
