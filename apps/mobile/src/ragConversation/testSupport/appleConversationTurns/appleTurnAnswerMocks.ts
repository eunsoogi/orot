import {
  noteBenchmarkGraph,
  noteBenchmarkPresentation,
} from './appleTurnAnswerWitness';

export function trackBenchmarkGraph(
  actual: typeof import('../../conversationWorkflowOutcome'),
) {
  return {
    ...actual,
    async conversationWorkflowOutcome(
      ...args: Parameters<typeof actual.conversationWorkflowOutcome>
    ) {
      const accepted = await actual.conversationWorkflowOutcome(...args);
      noteBenchmarkGraph(args[0], accepted);
      return accepted;
    },
  };
}

export function trackBenchmarkPresentation(
  actual: typeof import('../../../aiFeatures/integration/finishConversationWorkflow'),
) {
  return {
    ...actual,
    async finishConversationWorkflow(
      ...args: Parameters<typeof actual.finishConversationWorkflow>
    ) {
      const presented = await actual.finishConversationWorkflow(...args);
      noteBenchmarkPresentation(args[0].outcome, presented);
      return presented;
    },
  };
}

/** Install before importing the stock workflow, so attribution cannot treat
 * a raw packet or reviewed opening as the final accepted graph result. */
export function installAppleTurnAcceptanceObservers(): void {
  jest.doMock('../../conversationWorkflowOutcome', () =>
    trackBenchmarkGraph(
      jest.requireActual('../../conversationWorkflowOutcome'),
    ),
  );
  jest.doMock(
    '../../../aiFeatures/integration/finishConversationWorkflow',
    () =>
      trackBenchmarkPresentation(
        jest.requireActual(
          '../../../aiFeatures/integration/finishConversationWorkflow',
        ),
      ),
  );
}
