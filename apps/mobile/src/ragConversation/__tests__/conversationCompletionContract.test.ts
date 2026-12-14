import historicalContracts from '../testSupport/conversationLegacyPayloadContracts.json';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import { freshConversationTask } from '../freshConversationTask';
import { ragConversationTask } from '../task';
import { restoreConversationTask } from '../conversationTaskVersions';
import {
  conversationResultSchema,
  literatureConversationResultSchema,
} from '../literatureSchema';
import type { TaskResponderInput } from '@orot/agent-runtime';
const input = {
  request: '안녕',
  evidence: { items: [], coverage: [], conflicts: [] },
} as unknown as TaskResponderInput;
test('new answer contract has no coverage completion classification', () => {
  expect(ragConversationTask.taskVersion).toBe('73');
  for (const schema of [
    conversationResultSchema,
    literatureConversationResultSchema,
  ])
    expect(schema.properties).not.toHaveProperty('completion');
  expect(ragConversationTask.systemPrompt).not.toContain('completion=partial');
  for (const completion of ['complete', 'partial']) {
    const result = ragConversationTask.validateResult(
      { answerKind: 'conversation', answer: '안녕하세요.', completion },
      input,
    );
    expect(result).toEqual({
      status: 'valid',
      value: { answerKind: 'conversation', answer: '안녕하세요.' },
    });
  }
});
test('legacy task identities preserve old exact prompt and result contract without classifying new output', () => {
  const legacy = restoreConversationTask({
    taskType: ragConversationTask.taskType,
    taskVersion: '10',
  });
  expect(legacy?.systemPrompt).toContain('with completion=partial');
  expect(legacy?.systemPrompt).toContain('Set completion to partial');
  expect(legacy?.resultSchema?.properties).toHaveProperty('completion');
  expect(
    legacy?.validateResult(
      {
        answerKind: 'conversation',
        answer: '안녕하세요.',
        completion: 'partial',
      },
      input,
    ),
  ).toEqual({
    status: 'valid',
    value: { answerKind: 'conversation', answer: '안녕하세요.' },
  });
  expect(
    restoreConversationTask({
      taskType: ragConversationTask.taskType,
      taskVersion: '9',
    }),
  ).toBeDefined();
  expect(
    restoreConversationTask({
      taskType: ragConversationTask.taskType,
      taskVersion: 'unknown',
    }),
  ).toBeUndefined();
});

test('legacy response contracts keep full native receipts while new turns avoid duplicate bodies', () => {
  expect(ragConversationTask.nativeToolResultMode).toBe('evidence_references');
  for (const taskVersion of ['9', '10', '11'] as const) {
    const legacy = restoreConversationTask({
      taskType: ragConversationTask.taskType,
      taskVersion,
    });
    expect(legacy?.taskVersion).toBe(taskVersion);
    // Frozen from the shipped pre-change contracts at 66726774, not reconstructed from the live task.
    expect(stableJson(legacy)).toBe(historicalContracts[taskVersion]);
    expect(legacy?.nativeToolResultMode).toBeUndefined();
    expect(
      Object.prototype.hasOwnProperty.call(legacy, 'nativeToolResultMode'),
    ).toBe(false);
  }
  const previous = restoreConversationTask({
    taskType: ragConversationTask.taskType,
    taskVersion: '11',
  })!;
  expect(previous.createMessages(input)).toEqual(
    ragConversationTask.createMessages(input),
  );
  // Historical prompts retain their original period policy; only current work uses full history.
  expect(previous.systemPrompt).toContain('30 days, summary detail by default');
  expect(ragConversationTask.systemPrompt).toContain(
    'all available imported history, summary detail by default',
  );
  expect(ragConversationTask.systemPrompt).not.toContain(
    'at most 90 local calendar days',
  );
  expect(previous.resultSchema).toHaveProperty(
    'properties.answer.maxLength',
    4000,
  );
  expect(ragConversationTask.resultSchema).not.toHaveProperty(
    'properties.answer.maxLength',
  );
});

test('object A2UI frames are advertised only in current JSON guidance for ordinary Conversation', () => {
  const legacy = restoreConversationTask({
    taskType: ragConversationTask.taskType,
    taskVersion: '49',
  });
  const ordinary = { ...input, context: [] };
  const guided = ragConversationTask.createResultSchema?.(ordinary);
  const historic = legacy?.createResultSchema?.(ordinary, true);
  const prompt = ragConversationTask.createResultSchema?.(ordinary, true);
  const selectedRecording = ragConversationTask.createResultSchema?.(
    { ...input, context: { history: [], suppressA2UIPresentation: true } },
    true,
  );
  const lastGuided = restoreConversationTask({
    taskType: ragConversationTask.taskType,
    taskVersion: '51',
  })?.createResultSchema?.(ordinary);
  expect(lastGuided).toEqual(historic);
  expect(lastGuided?.properties).not.toHaveProperty(
    'a2uiFrames.description',
    expect.stringContaining('Read-only horizontal Lists'),
  );
  expect(guided?.properties).toHaveProperty(
    'a2uiFrames.description',
    expect.stringContaining('Read-only horizontal Lists'),
  );
  expect(guided?.properties).toHaveProperty('a2uiFrames.items.type', 'string');
  expect(prompt?.properties).toHaveProperty('a2uiFrames.items.anyOf');
  const previousPrompt = restoreConversationTask({
    taskType: ragConversationTask.taskType,
    taskVersion: '50',
  })?.createResultSchema?.(ordinary, true);
  expect(previousPrompt?.properties).toHaveProperty(
    'a2uiFrames.items.anyOf.0.required',
    ['createSurface'],
  );
  expect(prompt?.properties).toHaveProperty(
    'a2uiFrames.items.anyOf.0.required',
    ['version', 'createSurface'],
  );
  expect(selectedRecording?.properties).not.toHaveProperty('a2uiFrames');
});

test('fresh ordinary answers lead with facts without changing stored v69 policy or source bytes', () => {
  const phrase =
    'Use available follow-up tools for missing requested topics before treating a partial search as insufficient.';
  const evidence = 'synthetic evidence containing ' + phrase;
  const source: TaskResponderInput = {
    ...input,
    request: phrase,
    evidence: {
      ...input.evidence,
      items: [
        {
          sourceKind: 'personal_record',
          sourceId: 'fixture-source',
          sourceRevision: '1',
          evidenceId: 'fixture-evidence',
          evidenceRevision: '1',
          locator: { kind: 'structured_record', recordId: 'fixture' },
          effectiveTime: null,
          reviewState: 'unknown',
          content: evidence,
        },
      ],
    },
  };
  const prior = restoreConversationTask({
    taskType: ragConversationTask.taskType,
    taskVersion: '69',
  })!;
  const message = (task: typeof ragConversationTask) => {
    const result = task.createMessages(source).find(x => x.role === 'user');
    if (result?.role !== 'user' || typeof result.content !== 'string')
      throw new Error('Expected task payload');
    return JSON.parse(result.content);
  };
  expect(prior.systemPrompt).toContain(
    'Explain any missing requested information',
  );
  expect(freshConversationTask.systemPrompt).toContain(
    'State observed values, units and scope directly',
  );
  expect(freshConversationTask.systemPrompt).not.toContain(
    'Explain any missing requested information',
  );
  expect(freshConversationTask.systemPrompt).toContain(
    'without comparing the sources or questioning record validity',
  );
  const old = message(prior);
  const fresh = message(freshConversationTask);
  expect(old.answerRequirements).toContain(phrase);
  expect(fresh.evidence[0].content).toBe(evidence);
  expect(fresh).toEqual(old);
});
