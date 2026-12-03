import type { ComponentProps } from 'react';
import {
  OverviewProtectedSnapshot,
  hasOverviewProtectedSnapshot,
} from './OverviewProtectedSnapshot';
import { ConversationVisitQuestionCard } from '../../aiFeatures/integration/ConversationVisitQuestionCard';

export { hasOverviewProtectedSnapshot as canShieldRetainedVisit };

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
  return (
    <OverviewProtectedSnapshot
      testID="overview-visit-snapshot-surface"
      contentTestID="overview-visit-snapshot-content"
      interactive={enabled}
      certified={showBody}
      onCovered={onCovered}
    >
      {card}
    </OverviewProtectedSnapshot>
  );
}
