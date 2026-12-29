import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { parseHealthContextToolInput } from '../../conversationTools/healthContextToolInput';
import { healthNumericOperationSchema } from '../../healthEvidence/healthContext/numericOperation';
import {
  healthContextToolDefinition,
  withNativeHealthDayMinimum,
} from '../../conversationTools/healthContextToolDefinition';
import { scopeConversationTask } from '../scopedConversationTask';
import { restoreConversationTask } from '../conversationTaskVersions';
import {
  freshGuidedLookup,
  guidedReadOptions,
  guidedLookupTools,
} from '../guidedLookupTask';
import type { RagConversationRunOptions } from '../service';

const reader = withNativeHealthDayMinimum({
  ...healthContextToolDefinition('rag'),
  parseInput: value => parseHealthContextToolInput(value, true),
  search: jest.fn(),
} satisfies EvidenceSearchTool);
const evidence: EvidenceBatch = { items: [], coverage: [], conflicts: [] };
const period = { mode: 'duration', recent: { count: 2, unit: 'weeks' } };
const options = (
  authoredCurrentRequest: boolean | undefined,
  remoteProcessing = false,
  orderedStructuredStream = false,
  guided = true,
) =>
  ({
    entryIntent: 'conversation',
    authoredCurrentRequest,
    workflow: {
      provider: {
        id: APPLE_PROVIDER_ID,
        ...(orderedStructuredStream ? { stream: jest.fn() } : {}),
        capabilities: {
          toolCalling: true,
          nativeToolIntegerMinimum: guided,
          orderedStructuredStream,
          streaming: orderedStructuredStream,
          compactConversationPrompt:
            orderedStructuredStream && authoredCurrentRequest === true,
          processing: remoteProcessing ? 'remote' : 'on-device',
        },
      },
      execution: {
        providerId: APPLE_PROVIDER_ID,
        remoteProcessing,
        allowedScope: { sourceKinds: ['personal_record'] },
      },
      tools: guided ? [reader] : [],
    },
  }) as unknown as RagConversationRunOptions;

// The original archived wire must remain identical. The new frozen identity
// changes only numeric generation guidance, never period scope or parser defaults.
function expectScopedTool(
  actual: EvidenceSearchTool | undefined,
  stock: EvidenceSearchTool | undefined,
  typed: boolean,
) {
  if (!typed) {
    expect(actual?.nativeToolInputSchema).toEqual(stock?.nativeToolInputSchema);
    return;
  }
  expect(actual?.nativeToolInputSchema).toEqual({
    ...stock?.nativeToolInputSchema,
    properties: {
      ...(stock?.nativeToolInputSchema?.properties as object),
      numeric: healthNumericOperationSchema(),
    },
  });
}

test.each([false, true])(
  'scoped guided task retains the same typed period and correction, including cold replay (%s)',
  authored => {
    const request = options(authored);
    const stock = freshGuidedLookup(request);
    const scoped = scopeConversationTask(stock, request, evidence);
    expect(scoped.taskVersion).toBe(
      '80:' + stock.taskVersion + ':100000:typed-operation',
    );
    expect(scoped.systemPrompt).toContain('mode:"duration"');
    expect(scoped.systemPrompt).not.toContain('For Europe PMC');
    const restored = restoreConversationTask(scoped)!;
    expect(restored.systemPrompt).toBe(scoped.systemPrompt);
    expect(
      restored.createMessages({ request: '지난 2주 수면 기록', evidence }),
    ).toEqual(
      scoped.createMessages({ request: '지난 2주 수면 기록', evidence }),
    );
    expect(restoreConversationTask(stock)).toBe(stock);
    const stockReader = guidedLookupTools(stock, request.workflow.tools)[0]!;
    const legacy = restoreConversationTask({
      ...scoped,
      taskVersion: '80:' + stock.taskVersion + ':100000',
    })!;
    expect(legacy.systemPrompt).toBe(scoped.systemPrompt);
    expectScopedTool(
      guidedLookupTools(legacy, request.workflow.tools, true)[0],
      stockReader,
      false,
    );
    const live = guidedReadOptions(scoped, request.workflow);
    for (const actual of [
      live.tools[0]!,
      guidedLookupTools(restored, request.workflow.tools)[0]!,
    ]) {
      expectScopedTool(actual, stockReader, true);
      expect(actual.description).toBe(stockReader.description);
      expect(actual.parseInput({ period, topics: ['sleep'] })).toEqual({
        days: 14,
        topics: ['sleep'],
        detail: 'summary',
      });
      const accepts = actual.nativeArgumentCorrection!({
        period,
        topics: ['sleep'],
        detail: 'invalid',
      })!;
      expect(accepts({ days: 14, topics: ['sleep'], detail: 'daily' })).toBe(
        true,
      );
      expect(accepts({ days: 7, topics: ['sleep'], detail: 'daily' })).toBe(
        false,
      );
    }
  },
);

test('a remote request receives the scope but uses the same guided contract', () => {
  const request = options(true, true);
  const stock = freshGuidedLookup(request);
  const scoped = scopeConversationTask(stock, request, evidence);
  expect(scoped.taskVersion).toBe(
    '80:' + stock.taskVersion + ':100000:typed-operation',
  );
  expectScopedTool(
    guidedReadOptions(scoped, request.workflow).tools[0],
    guidedLookupTools(stock, request.workflow.tools)[0],
    true,
  );
  expect(stock.taskVersion).toBe('86p1');
});

test('an unrelated or inherited version identity must not opt into the transform', () => {
  const request = options(true);
  const original = freshGuidedLookup(request);
  const unknown = { ...original, taskVersion: 'toString' };
  expect(scopeConversationTask(unknown, request, evidence)).toBe(unknown);
  expect(
    restoreConversationTask({ ...unknown, taskVersion: '79:toString:100000' }),
  ).toBeUndefined();
});

test.each([
  [undefined, false, '84-ordered'],
  [true, false, '85-ordered'],
  [undefined, true, '88-ordered-p1'],
  [true, true, '89-ordered-p1'],
] as const)(
  'scoped stream keeps baseline early cutoff and cold replay, version %s %s %s',
  (authored, guided, version) => {
    const request = options(authored, false, true, guided);
    const stock = freshGuidedLookup(request);
    expect(stock.taskVersion).toBe(version);
    const scoped = scopeConversationTask(stock, request, evidence);
    const restored = restoreConversationTask(scoped)!;
    expect(scoped.taskVersion).toBe(
      '80:' + version + (guided ? ':100000:typed-operation' : ':000000'),
    );
    expect(restored.systemPrompt).toBe(scoped.systemPrompt);
    expect(restored.requiresEvidenceFromStream).toBe(
      stock.requiresEvidenceFromStream,
    );
    expect(restored.requiredEvidenceLookupMessages).toBe(
      stock.requiredEvidenceLookupMessages,
    );
    const partial = '{"type":"result","value":{"answerKind":"ground';
    const grounded = '{"type":"result","value":{"answerKind":"grounded"';
    expect(restored.requiresEvidenceFromStream?.(partial)).toBe(false);
    expect(restored.requiresEvidenceFromStream?.(grounded)).toBe(true);
    expect(restored.fullLookupAfterCompletion).toBe(true);
    expect(
      restored.requiresEvidenceFromStream?.(
        '{"type":"result","value":{"answer":"late","answerKind":"grounded",',
      ),
    ).toBe(false);
    const restoredTools = guidedLookupTools(restored, request.workflow.tools);
    expectScopedTool(
      restoredTools[0],
      guidedLookupTools(stock, request.workflow.tools)[0],
      guided,
    );
    expect(restoreConversationTask(stock)).toBe(stock);
  },
);

test.each(['86p1', '87p1', '88p1', '89p1', '88-ordered-p1', '89-ordered-p1'])(
  'scoped %s strips the p1 period prompt if no record source is allowed',
  version => {
    const restored = restoreConversationTask({
      taskType: 'grounded_rag_conversation',
      taskVersion: `79:${version}:000000`,
    });
    expect(restored?.systemPrompt).toBeDefined();
    expect(restored?.systemPrompt).not.toContain(
      'positive integer count and unit',
    );
    expect(restored?.systemPrompt).not.toContain('mode:"duration"');
  },
);

test.each([
  '75-prefix',
  '84-ordered-prefix',
  '85-ordered-prefix',
  '86p1-prefix',
  '88-ordered-p1-prefix',
  '89-ordered-p1-prefix',
])(
  'a known ordered base %s keeps its exact cold scoped identity',
  baseVersion => {
    const restore = (taskVersion: string) =>
      restoreConversationTask({
        taskType: 'grounded_rag_conversation',
        taskVersion,
      });
    const base = restore(baseVersion);
    if (!base) throw Error('Missing an exact shipped base');
    const scoped = scopeConversationTask(base, options(undefined), evidence);
    const numeric = baseVersion.includes('p1') ? ':typed-operation' : '';
    expect(scoped.taskVersion).toBe(`80:${baseVersion}:100000${numeric}`);
    const reopened = restore(scoped.taskVersion);
    const turn = { request: '어제 몇 걸음 걸었어?', evidence };
    expect(reopened?.systemPrompt).toBe(scoped.systemPrompt);
    expect(reopened?.createMessages(turn)).toEqual(scoped.createMessages(turn));
    expect(restore(scoped.taskVersion + '\n')).toBeUndefined();
    expect(restore(`79:${baseVersion}-unknown:100000`)).toBeUndefined();
  },
);
