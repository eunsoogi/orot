import { buildTaskRequest } from '../../../../../packages/agent-runtime/src/multiAgent/requests';
import { analysisWorkflowBudget } from '../../agent/evidenceWorkflowBudget';
import { serializeAppleRequest } from '../../providers/apple/serializeRequest';
import { withRoutedPossibilityAnalysisTask } from '../compactRoutedPossibilityPrompt';
import { freshPossibilityMeasuredEvidenceTask } from '../freshConversationTask';
import { freshRoutedPossibilityVersion } from '../routedPossibilityVersions';
import { fixture } from '../testSupport/conversationEnvelopeFixtures';
import { input } from '../testSupport/structuredPossibilityReportFixture';

test.each([
  ['80', '90', '80-alias-correction'],
  ['82', '91', '82-alias-correction'],
] as const)(
  'fresh %s sends the same first wire as prior saved %s',
  async (planner, historical, expected) => {
    const fresh = freshRoutedPossibilityVersion(planner);
    expect(fresh).toBe(expected);
    const budget = analysisWorkflowBudget({ contextWindowTokens: 8192 });
    const selected = fixture().options.workflow.provider;
    const provider = {
      ...selected,
      capabilities: { ...selected.capabilities, structuredOutput: true },
    };
    const firstInput = {
      ...input,
      research: {
        allowedScope: { sourceKinds: ['personal_record'] },
        canRequestEvidence: false,
        candidateTools: [],
        remainingModelCalls: 1,
        remainingToolCalls: 0,
        remainingResearchCycles: 0,
      },
    } as typeof input;
    const requestFor = async (version: typeof fresh | typeof historical) => {
      const task = withRoutedPossibilityAnalysisTask(
        freshPossibilityMeasuredEvidenceTask,
        input,
        budget,
        version,
      );
      const request = await buildTaskRequest(
        provider,
        task,
        firstInput,
        budget,
      );
      if (request.status !== 'ready') throw Error(request.status);
      return {
        messages: request.request.messages,
        native: serializeAppleRequest(request.request, 8192),
      };
    };
    expect(JSON.stringify(await requestFor(fresh))).toBe(
      JSON.stringify(await requestFor(historical)),
    );
  },
);
