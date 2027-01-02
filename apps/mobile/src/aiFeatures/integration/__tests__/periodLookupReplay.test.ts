import { persistConversationPeriodShape } from '../testSupport/persistConversationPeriodShape';
import { conversationToolDefinitionsForProvider } from '../../../../../../packages/agent-runtime/src/multiAgent/guidedSchema';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { healthNumericObjectToolSchema } from '../../../healthEvidence/healthContext/numericRequest';
import { healthNumericOperationSchema } from '../../../healthEvidence/healthContext/numericOperation';
import {
  savingGuidance,
  versionUnderSavingGuidance,
} from '../../../ragConversation/savingGuidanceTask';
import { restoreConversationTask } from '../../../ragConversation/conversationTaskVersions';
import { continuationInput } from '../../../storage/conversationWorkflowContinuationIdentity';
import { conversationWorkflowEvidenceCache } from '../conversationWorkflowEvidenceCache';
import { fingerprint } from '../evidenceUtils';
import { restoreColdRagConversationFactory } from '../restoreColdRagConversationFactory';
import { coldRagFactoryFixture } from '../testSupport/coldRagFactoryFixture';
import { noIO } from '../testSupport/conversationToolOfferRequests';

// The tasks of d01f109752 with the one short health description that every
// version now shares, captured when that description was introduced.
// A change to today's factory must not silently change both sides of the test.
const saved: Readonly<Record<string, string>> = {
  '75': '85c03d42c398de46',
  '76': '3a8c3dc7c4778de3',
  '84': '6081c88bd97a448f',
  '85': '22f652f83bae17f4',
  '86': 'c1533bb04576df6c',
  '87': 'dd8c26c3e9ee8087',
  '88': '471512d7931a0c6b',
  '89': 'baa1b744815bde0',
};

const bases = [
  ...Object.keys(saved),
  '86p1',
  '87p1',
  '88p1',
  '89p1',
  '84-ordered',
  '85-ordered',
  '88-ordered',
  '89-ordered',
  '88-ordered-p1',
  '89-ordered-p1',
  '75-prefix',
  '84-ordered-prefix',
  '85-ordered-prefix',
  '86p1-prefix',
  '88-ordered-p1-prefix',
  '89-ordered-p1-prefix',
];
test.each([
  ...bases.flatMap(base => [
    base,
    `79:${base}:100000`,
    ...(base.includes('p1') ? [`79:${base}:100000:typed-operation`] : []),
  ]),
  '86p1-notes',
  '79:86p1:100000-notes',
  '79:88-ordered-p1-prefix:100000:typed-operation-notes',
  '80:86p1:100000-notes',
  '80:88-ordered-p1-prefix:100000:typed-operation-notes',
  '81:86p1:100000-notes',
  '81:88-ordered-p1-prefix:100000:typed-operation-notes',
])(
  'restores the saved period contract v%s without a new model call or read',
  async taskVersion => {
    const f = await coldRagFactoryFixture(undefined, data => {
      Object.assign(data, { readHealthContext: noIO });
    });
    const task = restoreConversationTask({
      taskType: f.options.task.taskType,
      taskVersion,
    })!;
    const under = versionUnderSavingGuidance(taskVersion) ?? taskVersion;
    const base = under.split(':')[1] ?? under;
    const scoped = base !== under;
    const shared = base.replace(/-prefix$/u, '').endsWith('p1');
    const ordered = base.includes('-ordered');
    const historical = [
      '86',
      '87',
      '88',
      '89',
      '88-ordered',
      '89-ordered',
    ].includes(base);
    const health = f.options.tools.find(
      tool => tool.id === appDataReads.health,
    )!;
    const invocation = f.descriptor.reconstruction.invocation as Record<
      string,
      unknown
    >;
    invocation.task = JSON.parse(JSON.stringify(task));
    f.descriptor.exactInput = continuationInput({ ...f.options, task });
    const restored = await restoreColdRagConversationFactory({
      descriptor: await persistConversationPeriodShape(f.descriptor, {
        ...f.options,
        task,
      }),
      dependencies: f.dependencies,
      signal: f.controller.signal,
      readKnownCallIds: async () => [],
    });
    const run = conversationWorkflowEvidenceCache(restored.options);
    expect(continuationInput(run)).toBe(f.descriptor.exactInput);
    expect(run.task.taskVersion).toBe(taskVersion);
    expect(run.task.systemPrompt.includes(savingGuidance)).toBe(
      under !== taskVersion,
    );
    expect(
      run.task.systemPrompt.includes('positive integer count and unit'),
    ).toBe(shared);
    expect(run.task.systemPrompt.includes('user’s quantity and unit')).toBe(
      historical,
    );
    expect(Boolean(run.task.fullLookupAfterCompletion)).toBe(ordered);
    if (ordered) {
      expect(run.task.systemPrompt).toContain(
        'For a result, write type first, then value with answerKind before answer.',
      );
      expect(
        run.task.requiresEvidenceFromStream?.(
          '{"type":"result","value":{"answerKind":"grounded",',
        ),
      ).toBe(true);
      expect(
        run.task.requiresEvidenceFromStream?.(
          '{"type":"result","value":{"answer":"late","answerKind":"grounded",',
        ),
      ).toBe(false);
    }
    const reader = run.tools.find(tool => tool.id === appDataReads.health)!;
    expect(reader.inputSchema).toEqual(health.inputSchema);
    if (under.endsWith(':typed-operation'))
      expect(reader.normalizedInputSchema).toHaveProperty(
        'properties.numeric',
        healthNumericObjectToolSchema(),
      );
    else expect(reader.normalizedInputSchema).toBeUndefined();
    expect(Boolean(reader.nativeArgumentCorrection)).toBe(shared);
    const [declaration] = conversationToolDefinitionsForProvider(
      [reader],
      run.provider.capabilities,
    );
    if (shared) {
      if (under.endsWith(':typed-operation'))
        expect(declaration?.inputSchema).toHaveProperty(
          'properties.numeric',
          healthNumericOperationSchema(),
        );
      else
        expect(declaration?.inputSchema).toHaveProperty(
          'properties.numeric.type',
          'string',
        );
      expect(declaration?.inputSchema).toHaveProperty(
        'properties.period.anyOf',
      );
      expect(declaration?.inputSchema).not.toHaveProperty('properties.days');
    } else {
      if (!scoped && Object.hasOwn(saved, base)) {
        expect(fingerprint({ task: run.task, declaration })).toBe(saved[base]);
      }
      expect(declaration?.inputSchema).toHaveProperty('properties.days');
      expect(declaration?.inputSchema).toHaveProperty('properties.window');
      expect(declaration?.inputSchema).not.toHaveProperty('properties.period');
    }
    if (taskVersion === '79:86p1:100000' || base.endsWith('-prefix')) {
      f.dependencies.selectedAi.mockResolvedValue({
        ...f.selected,
        recipient: 'different-synthetic-recipient',
      });
      await expect(
        restored.validateSelection(f.controller.signal),
      ).rejects.toThrow('Cold selection or original sources changed.');
    }
    expect(f.local.searchedChunks).toEqual([]);
    expect(f.search).not.toHaveBeenCalled();
    expect(f.authorize).not.toHaveBeenCalled();
  },
);

test('protected scoped history rejects stale or plain replacement identities without data dispatch', async () => {
  const f = await coldRagFactoryFixture(undefined, data => {
    Object.assign(data, { readHealthContext: noIO });
  });
  const task = restoreConversationTask({
    taskType: f.options.task.taskType,
    taskVersion: '79:75:100000',
  })!;
  const options = { ...f.options, task };
  const request = f.descriptor.reconstruction.invocation as Record<
    string,
    unknown
  >;
  request.task = JSON.parse(JSON.stringify(task));
  f.descriptor.exactInput = continuationInput(options);
  const stored = await persistConversationPeriodShape(f.descriptor, options);
  const generation = jest.fn(noIO);
  f.dependencies.selectedAi.mockResolvedValue({
    ...f.selected,
    provider: { ...f.selected.provider, generate: generation },
  });
  const restore = (taskVersion: string) =>
    restoreColdRagConversationFactory({
      descriptor: {
        ...stored,
        reconstruction: {
          ...stored.reconstruction,
          invocation: {
            ...request,
            task: { taskType: task.taskType, taskVersion },
          } as typeof stored.reconstruction.invocation,
        },
      },
      dependencies: f.dependencies,
      signal: f.controller.signal,
      readKnownCallIds: async () => [],
    });
  const unknown = [
    '79:75-retired:100000',
    '79:75:10000',
    '79:75:100000\n',
    '79:86p1:100000:typed-numeric',
  ];
  for (const version of unknown)
    await expect(restore(version)).rejects.toThrow(
      'Unsupported cold task or photo.',
    );
  expect(f.dependencies.selectedAi).not.toHaveBeenCalled();

  // Both are real task identities, but not the original sealed selection.
  for (const version of ['75', '79:75:000000'])
    await expect(restore(version)).rejects.toThrow(
      'Cold invocation no longer matches current policy.',
    );
  expect(f.dependencies.selectedAi).toHaveBeenCalledTimes(2);
  expect(generation).not.toHaveBeenCalled();
  expect(f.authorize).not.toHaveBeenCalled();
  expect(f.search).not.toHaveBeenCalled();
  expect(f.local.searchedChunks).toEqual([]);
});
