import type { ComponentProps } from 'react';
import { OverviewProtectedSnapshot } from './OverviewProtectedSnapshot';
import { ConversationVisitQuestionCard } from '../../aiFeatures/integration/ConversationVisitQuestionCard';

type Props = ComponentProps<typeof ConversationVisitQuestionCard>;

export function OverviewVisitQuestionsEditor({
  current,
  revalidate,
  operations,
  onOpenSource,
  onCovered,
  ...props
}: Props & {
  readonly current: () => boolean;
  readonly revalidate: () => Promise<boolean>;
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
  return (
    <OverviewProtectedSnapshot
      testID="overview-visit-snapshot-surface"
      contentTestID="overview-visit-snapshot-content"
      onCovered={onCovered}
    >
      {card}
    </OverviewProtectedSnapshot>
  );
}
