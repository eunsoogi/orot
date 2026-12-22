import { conversationIntentRequests } from '../../aiFeatures/integration/conversationIntent';
import { conversationWorkflowContext } from '../conversationWorkflowContext';
import { possibilityReportTemplate } from '../conversationReportTemplate';
import type { RagConversationRunOptions } from '../service';

const question = conversationIntentRequests.possibilities;
const template = possibilityReportTemplate();
const retained = {
  question,
  answer: [
    `# ${template.title}`,
    ...template.sections.map(
      (section, index) => `## ${section}\nSynthetic section ${index}.`,
    ),
  ].join('\n\n'),
};
const other = { question: '다른 질문', answer: '다른 답변' };
const malformed = { question, answer: '일반 답변' };
const previousMessages = [{ role: 'user' as const, content: question }];
const turns = [other, retained, malformed];
const options = {
  question,
  entryIntent: 'possibilities',
  explicitPossibilityChoice: true,
  validatedPriorTurns: turns,
  previousMessages,
  workflow: {
    provider: { capabilities: {} },
    execution: {
      remoteProcessing: false,
      allowedScope: { sourceKinds: ['personal_record'] },
      budget: { contextProfile: 'analysis_8k', contextWindowTokens: 4096 },
    },
  },
} as unknown as RagConversationRunOptions;

test.each([false, true])(
  'fresh 4K Analyze keeps user history, and omits only its own prior generated report (remote: %s)',
  remoteProcessing => {
    const workflow = {
      ...options.workflow,
      execution: { ...options.workflow.execution, remoteProcessing },
    };
    expect(conversationWorkflowContext({ ...options, workflow })).toEqual({
      history: previousMessages,
      intent: 'possibilities',
      explicitPossibilityChoice: true,
      priorDialogue: [other, malformed],
    });
    expect(options.validatedPriorTurns).toEqual([other, retained, malformed]);
  },
);

test.each([
  { explicitPossibilityChoice: false },
  { authoredCurrentRequest: true, typedPossibilityReport: true },
  { question: '이전 질병 가능성 답변을 보여줘' },
  { entryIntent: 'conversation' },
  { photoEvidence: [{ synthetic: true }] },
  { publicEvidence: { items: [{ sourceKind: 'external_medical' }] } },
  { targetVisitEvidence: { evidenceId: 'selected-visit' } },
  { dailyReportEvidence: [{ evidenceId: 'selected-daily-report' }] },
  {
    workflow: {
      ...options.workflow,
      initialSearch: { toolId: 'public-search', input: {} },
    },
  },
  {
    workflow: {
      ...options.workflow,
      provider: { capabilities: { contextWindowTokens: 2048 } },
    },
  },
  {
    workflow: {
      ...options.workflow,
      provider: { capabilities: { contextWindowTokens: 4096.5 } },
    },
  },
  {
    workflow: {
      ...options.workflow,
      execution: {
        ...options.workflow.execution,
        allowedScope: {
          sourceKinds: ['generated_artifact'],
          sourceIds: ['selected-prior'],
        },
      },
    },
  },
  {
    workflow: {
      execution: {
        ...options.workflow.execution,
        budget: {
          ...options.workflow.execution.budget,
          contextWindowTokens: 8192,
        },
      },
    },
  },
])(
  'non-quick, authored, or different-context request keeps report bytes (%j)',
  override => {
    expect(
      conversationWorkflowContext({
        ...options,
        ...override,
      } as unknown as RagConversationRunOptions),
    ).toMatchObject({
      priorDialogue: turns,
    });
  },
);
