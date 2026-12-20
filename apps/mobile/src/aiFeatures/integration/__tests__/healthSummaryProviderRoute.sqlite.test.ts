import '../testSupport/healthSummarySyntheticSelection';
import { observeConversationGraph } from '../../../ragConversation/testSupport/observeConversationGraph';
import { runHealthSummaryGeneration } from '../testSupport/healthSummaryGenerationHarness';
import { healthSummarySelections } from '../testSupport/healthSummarySelectionReply';

afterEach(() => jest.restoreAllMocks());

test.each([false, true])(
  'the Health Summary service runs the selected test adapter and respects cancellation before storage (%s)',
  async cancelBeforeSave => {
    const route = observeConversationGraph();
    const run = await runHealthSummaryGeneration({
      provider: 'test-only',
      withDocument: true,
      reply: healthSummarySelections,
      reopen: true,
      cancelBeforeSave,
    });
    expect(run.modelCalls).toBe(3);
    route.expectRoute(
      ['prepareResponder', 'invokeResponder'],
      'orot-native',
      3,
    );
    if (cancelBeforeSave) {
      // Cancellation of a regular save retires the source. Expanded coverage
      // separately reports cancellation when its ownership witness expires.
      expect(run.outcome).toMatchObject({
        providerId: 'synthetic-summary',
        result: {
          analysis: { savedSummary: { status: 'source_unavailable' } },
        },
      });
      expect(run.saved).toHaveLength(0);
      expect(run.reopened).toBeNull();
      return;
    }
    expect(run.outcome).toMatchObject({
      providerId: 'synthetic-summary',
      modelId: 'synthetic',
      result: { analysis: { savedSummary: { status: 'saved' } } },
    });
    expect(run.saved).toHaveLength(1);
    expect(run.reopened?.id).toBe(run.saved[0]?.id);
    expect(run.reopened?.medicalDocuments).toBeDefined();
  },
);
