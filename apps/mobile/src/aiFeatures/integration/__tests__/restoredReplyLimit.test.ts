import { continuationInput } from '../../../storage/conversationWorkflowContinuationIdentity';
import { restoreConversationRequestBudget } from '../restoreConversationRequestBudget';
import { routedPossibilityBudget } from '../routedPossibilityBudget';
import { apple } from '../testSupport/featureServiceFixtures';
import { coldRagFactoryFixture } from '../testSupport/coldRagFactoryFixture';

const question = { intent: 'possibilities', authoredCurrentRequest: true };
const report = { intent: 'possibilities', explicitPossibilityChoice: true };
const typedReport = { ...question, typedPossibilityReport: true };

test.each([
  ['a question about an analysis', question, apple, true],
  ['a question without a declared window', question, undefined, true],
  ['a report', report, apple, undefined],
  ['a report without a declared window', report, undefined, undefined],
  ['a report asked for in writing', typedReport, apple, undefined],
  ['a written report without a window', typedReport, undefined, undefined],
])(
  '%s that continues retains its original reply lifecycle',
  async (_, context, selected, ordinary) => {
    const { options } = await coldRagFactoryFixture();
    const paused = { ...options, context };
    const exactInput = continuationInput(
      routedPossibilityBudget(paused, context, selected),
    );
    const restored = restoreConversationRequestBudget(
      paused,
      exactInput,
      selected,
    );
    expect(continuationInput(restored)).toBe(exactInput);
    expect(restored.conversationReply).toBe(ordinary);
    expect(restored.reportReply).toBe(
      ordinary === undefined ? true : undefined,
    );
  },
);
