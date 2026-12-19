import type { ComponentProps } from 'react';
import { ConversationComposer } from './ConversationComposer';
import { ConversationSteeringControls } from './ConversationSteeringControls';
import { ConversationDirectPhotoComposer } from './ConversationDirectPhotoComposer';
import type {
  ConversationSession,
  ConversationSessions,
} from './conversationSessionTypes';

/** Routes typed in-flight messages through the current durable owner; empty input keeps Stop. */
export function ConversationSteeringComposer({
  session,
  store,
  isEntryCurrent,
  renderTrailingAction,
  attachmentBusy,
  restart,
  ...props
}: Omit<
  ComponentProps<typeof ConversationComposer>,
  'value' | 'busy' | 'steeringControls' | 'onSteer' | 'steeringDisabled'
> & {
  session: ConversationSession;
  store: ConversationSessions;
  isEntryCurrent?: () => boolean;
  attachmentBusy?: boolean;
  restart?: (
    question: import('./conversationRequestStart').ExplicitQuestion,
  ) => void;
  renderTrailingAction?: (
    photoOwned: boolean,
  ) => ComponentProps<typeof ConversationComposer>['trailingAction'];
}) {
  const question = session.messages.at(-1);
  const retryAnswer =
    restart &&
    !attachmentBusy &&
    session.errorSurface === 'lookupRetry' &&
    session.error &&
    props.preflightError === session.error &&
    question?.role === 'user' &&
    question.failed &&
    question.lookupRetry &&
    question.content
      ? () => {
          const current = store
            .getSnapshot()
            .sessions.find(row => row.id === session.id);
          if (
            current?.errorSurface === 'lookupRetry' &&
            current.messages.at(-1) === question &&
            !props.disabled &&
            !store.directPhotoDrafts.read(session.id) &&
            store.photoDrafts.get(session.id).status === 'empty'
          )
            return restart({ failedQuestion: question });
        }
      : undefined;
  return (
    <ConversationDirectPhotoComposer
      key={session.id}
      session={session}
      store={store}
      isEntryCurrent={isEntryCurrent}
      renderTrailingAction={renderTrailingAction}
      composer={{
        ...props,
        retryAnswer,
        isNoticeCurrent: isEntryCurrent,
        value: session.draft,
        busy: session.busy || Boolean(session.preparingSend),
        onSteer: session.preparingSend
          ? undefined
          : () => {
              store.steer(session.id).catch(() => {});
            },
        steeringDisabled:
          !session.steeringAvailable || session.steeringSubmitting,
        steeringControls: session.steeringError ? (
          <ConversationSteeringControls session={session} />
        ) : undefined,
      }}
    />
  );
}
