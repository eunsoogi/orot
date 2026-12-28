import type { LiveToolCall } from '@orot/agent-runtime';
import { prepareOwnedConversationReadSelection } from '../conversationTools/ownedConversationReadSelection';
import type { LiveCommonRegistration } from './nativeLiveCommonConversation';

type Selection = Parameters<typeof prepareOwnedConversationReadSelection>[0];

/** Bind one registered read to the exact call that asked for it. */
export function liveReadSelection(input: {
  readonly call: LiveToolCall;
  readonly registration: LiveCommonRegistration;
  readonly scope: Pick<Selection, 'operationRunId' | 'allowedScope'>;
  readonly owns: (call: LiveToolCall) => boolean;
  readonly protectedDataAvailable: Selection['protectedDataAvailable'];
}) {
  const { call, registration, scope, owns, protectedDataAvailable } = input;
  const declaration = registration.tools.find(tool => tool.name === call.name);
  return (
    declaration &&
    prepareOwnedConversationReadSelection({
      declaration,
      operationRunId: scope.operationRunId,
      allowedScope: scope.allowedScope,
      admittedArguments: call.args,
      current: () => owns(call),
      protectedDataAvailable,
    })
  );
}
