import type { SqlDatabase } from '@orot/storage';
import { conversationWorkflowContinuationOpener } from '../../storage/conversationWorkflowContinuationOpener';
import { createConversationRequestLifetime } from '../conversationRequestLifetime';
import type { createConversationTurnRetention } from '../conversationTurnRetention';
import type { departingApp } from './departingApp';

/** The real lifetime and checkpoint store of one request, in an app that the person can leave. */
export async function requestInDepartingApp(
  app: Pick<ReturnType<typeof departingApp>, 'execution'>,
  database: SqlDatabase,
  question: string,
) {
  const controller = new AbortController();
  const lifetime = createConversationRequestLifetime({
    execution: app.execution,
    interrupt(id) {
      lifetime.interrupt(id, 'interrupted');
      controller.abort();
    },
    reportFenceFailure: jest.fn(),
    pauseState: jest.fn(),
  });
  const turn = {
    toolMessageId: 'synthetic-save',
    startRequest: async () => {},
    interruptRequest: async () => {},
  } as unknown as ReturnType<typeof createConversationTurnRetention>;
  await lifetime.start(1, controller, turn, question);
  return {
    signal: controller.signal,
    observer: {
      ...lifetime.executionObserver(controller),
      openWorkflowContinuation:
        conversationWorkflowContinuationOpener(database),
    },
    settle: () => lifetime.settle(1, controller),
  };
}
