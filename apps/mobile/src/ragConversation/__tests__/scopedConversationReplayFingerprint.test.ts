import type { TaskResponderInput } from '@orot/agent-runtime';
import * as civilTime from '../../i18n/civilTime';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import { restoreConversationTask } from '../conversationTaskVersions';
import { withOrdinaryEvidenceIntent } from '../ordinaryEvidenceIntentTask';
import { guidedLookupTools } from '../guidedLookupTask';
import { withSavingGuidance } from '../savingGuidanceTask';
import { healthContextToolDefinition } from '../../conversationTools/healthContextToolDefinition';
import { parseHealthContextToolInput } from '../../conversationTools/healthContextToolInput';

type HostHash = {
  update(value: string): HostHash;
  digest(encoding: 'hex'): string;
};
const { createHash } = require('node:crypto') as {
  createHash(algorithm: 'sha256'): HostHash;
};

const bases = [
  '75',
  '76',
  '84',
  '85',
  '84-ordered',
  '85-ordered',
  '75-prefix',
  '84-ordered-prefix',
  '85-ordered-prefix',
  '86',
  '87',
  '88',
  '89',
  '88-ordered',
  '89-ordered',
  '86p1',
  '87p1',
  '88p1',
  '89p1',
  '88-ordered-p1',
  '89-ordered-p1',
  '86p1-prefix',
  '88-ordered-p1-prefix',
  '89-ordered-p1-prefix',
];
const input: TaskResponderInput = {
  request: '최근 기록의 변화가 있었나요?',
  evidence: { items: [], coverage: [], conflicts: [] },
};

// Both digests were independently reproduced on the pre-v81 task source.
// The device zone is intentionally read on every request; control the test
// input rather than changing the historical wire or depending on runner TZ.
test.each([
  ['UTC', '7f50f05147a9e85e29cf204b82a2dbacefd435ade171d4eddcfacaa05460ef60'],
  [
    'Asia/Seoul',
    'bbedb0d9f093e6c1c81076cb5b6b00d9c761a10a02abdd6b05386556176df784',
  ],
])(
  'earlier scoped identities keep exact prompt, schema and user messages in %s',
  (zone, sha256) => {
    const timezone = jest
      .spyOn(civilTime, 'deviceTimeZone')
      .mockReturnValue(zone);
    try {
      const hash = createHash('sha256');
      let count = 0;
      for (const revision of ['79', '80'])
        for (const base of bases)
          for (let bits = 0; bits < 64; bits++)
            for (const suffix of [
              '',
              ':no-page',
              ':typed-operation',
              ':no-page:typed-operation',
            ]) {
              const taskVersion = `${revision}:${base}:${bits.toString(2).padStart(6, '0')}${suffix}`;
              const task = restoreConversationTask({
                taskType: 'grounded_rag_conversation',
                taskVersion,
              });
              if (!task) continue;
              count++;
              hash.update(
                stableJson({
                  taskVersion,
                  prompt: task.systemPrompt,
                  schema: task.resultSchema,
                  freshSchema: task.createResultSchema?.(input),
                  messages: task.createMessages(input),
                }),
              );
            }
      expect({ count, sha256: hash.digest('hex') }).toEqual({
        count: 5472,
        sha256,
      });
    } finally {
      timezone.mockRestore();
    }
  },
);

test('fresh scoped guidance aligns the existing result contract and necessary record reads only', () => {
  const restore = (taskVersion: string) =>
    restoreConversationTask({
      taskType: 'grounded_rag_conversation',
      taskVersion,
    })!;
  const old = restore('80:76:100000');
  const current = restore('81:76:100000');
  for (const clause of [
    'never read personal records for ordinary dialogue or when the user excludes them',
    'when the evidence answers the question, stop searching',
    'use its supported computed facts, including both periods for a comparison',
  ])
    expect(current.systemPrompt).toContain(clause);
  const stock = restore('76');
  const message = stock.createMessages(input).find(m => m.role === 'user');
  if (message?.role !== 'user' || typeof message.content !== 'string')
    throw Error('Missing stock user payload');
  expect(
    old.systemPrompt.split(JSON.parse(message.content).answerRequirements),
  ).toHaveLength(2);
  expect(old.resultSchema).toBe(stock.resultSchema);
  expect(current.resultSchema).toEqual({
    ...old.resultSchema,
    properties: {
      ...(old.resultSchema.properties as object),
      answerKind: {
        type: 'string',
        enum: ['conversation', 'grounded', 'prior_output'],
        description: expect.stringContaining('empty top-level citations'),
      },
      answer: {
        type: 'string',
        minLength: 1,
        description: expect.stringContaining(
          'Answer the actual question directly',
        ),
      },
    },
  });
  expect(current.resultSchema).toHaveProperty(
    'properties.answerKind.description',
    expect.stringContaining('Prior_output'),
  );
  expect(current.createResultSchema?.(input)).toEqual(current.resultSchema);
  expect(current.validateResult).toBe(old.validateResult);
  expect(current.isEvidenceIndependentResult).toBe(
    old.isEvidenceIndependentResult,
  );
  expect(current.createMessages(input)).toEqual(old.createMessages(input));
});

test.each([
  [
    'record-aggregate',
    'Summarize recorded exercise duration last month.',
    'Prefer local-health-context',
  ],
  [
    'record-detail',
    '지난 화요일 기록된 맥박을 알려줘.',
    'matching health or record tool',
  ],
  [
    'general-knowledge',
    '개인 기록 없이 수면 단계의 뜻을 알려줘.',
    'not personal records',
  ],
  [
    'social',
    'Thanks, see you later.',
    'Reply naturally without an evidence search',
  ],
] as const)(
  'fresh %s guidance preserves the common writer and exact replay',
  (kind, request, text) => {
    const base = restoreConversationTask({
      taskType: 'grounded_rag_conversation',
      taskVersion: '81:76:100000',
    })!;
    const task = withOrdinaryEvidenceIntent(base, kind);
    expect(task.taskVersion).not.toBe(base.taskVersion);
    expect(task.systemPrompt).toContain(text);
    expect(task.systemPrompt.startsWith(base.systemPrompt)).toBe(true);
    expect(task.resultSchema).toBe(base.resultSchema);
    expect(task.validateResult).toBe(base.validateResult);
    expect(task.isEvidenceIndependentResult).toBe(
      base.isEvidenceIndependentResult,
    );
    const turn = { ...input, request };
    expect(task.createMessages(turn)).toEqual(base.createMessages(turn));
    expect(task.createResultSchema?.(turn)).toEqual(
      base.createResultSchema?.(turn),
    );
    const restored = restoreConversationTask(task)!;
    expect(restored.systemPrompt).toBe(task.systemPrompt);
    expect(restored.createMessages(turn)).toEqual(task.createMessages(turn));
    expect(withOrdinaryEvidenceIntent(base, 'uncertain')).toBe(base);
    for (const suffix of ['\n', ':unexpected'])
      expect(
        restoreConversationTask({
          ...task,
          taskVersion: task.taskVersion + suffix,
        }),
      ).toBeUndefined();
  },
);

// The fresh semantic identity must not accidentally fall back to an unguided
// numeric/period schema, including a cold saved task with memory guidance.
test('fresh semantic hint preserves canonical guided read wire and parser on reopen', () => {
  const base = restoreConversationTask({
    taskType: 'grounded_rag_conversation',
    taskVersion: '81:89p1:100000:typed-operation',
  })!;
  const task = withSavingGuidance(
    withOrdinaryEvidenceIntent(base, 'record-aggregate'),
  );
  const restored = restoreConversationTask(task)!;
  const tools = [
    {
      ...healthContextToolDefinition('rag'),
      parseInput: (value: unknown) => parseHealthContextToolInput(value, true),
      search: jest.fn(),
    },
  ];
  const [expected] = guidedLookupTools(base, tools);
  for (const current of [task, restored]) {
    const [actual] = guidedLookupTools(current, tools, true);
    expect(actual?.id).toBe(expected?.id);
    expect(actual?.description).toBe(expected?.description);
    expect(actual?.nativeToolInputSchema).toEqual(
      expected?.nativeToolInputSchema,
    );
    const queryInput = {
      period: { mode: 'duration', recent: { count: 2, unit: 'weeks' } },
      topics: ['sleep'],
    };
    expect(actual?.parseInput(queryInput)).toEqual(
      expected?.parseInput(queryInput),
    );
  }
  expect(restored.systemPrompt).toBe(task.systemPrompt);
});
