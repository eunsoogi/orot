import type { TaskResponderInput } from '@orot/agent-runtime';
import * as civilTime from '../../i18n/civilTime';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';
import { restoreConversationTask } from '../conversationTaskVersions';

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
