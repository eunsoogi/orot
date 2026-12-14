import { coldRagFactoryFixture as fixture } from '../testSupport/coldRagFactoryFixture';
import { restoreColdRagConversationFactory } from '../restoreColdRagConversationFactory';
import { restoreConversationTask } from '../../../ragConversation/conversationTaskVersions';
import { continuationInput } from '../../../storage/conversationWorkflowContinuationIdentity';
import { fingerprint } from '../evidenceUtils';
import { freshConversationTask } from '../../../ragConversation/freshConversationTask';
import { ragConversationTask } from '../../../ragConversation/task';
test('allowlisted factory restores exact invocation with fresh adapters and no retrieval or dispatch', async () => {
  const f = await fixture();
  const restored = await restoreColdRagConversationFactory({
    descriptor: f.descriptor,
    dependencies: f.dependencies,
    signal: f.controller.signal,
    readKnownCallIds: async () => [],
  });
  expect(continuationInput(restored.options)).toBe(f.descriptor.exactInput);
  expect(restored.options.task).toBe(ragConversationTask);
  expect(restored.registry).not.toBe(f.dependencies.registry);
  expect(f.local.searchedChunks).toEqual([]);
  expect(f.local.indexedChunks).toEqual([]);
  expect(f.search).not.toHaveBeenCalled();
  expect(f.authorize).not.toHaveBeenCalled();
  await restored.validateSelection(f.controller.signal);
  f.dependencies.selectedAi.mockResolvedValue({
    ...f.selected,
    recipient: 'different-account',
  });
  await expect(restored.validateSelection(f.controller.signal)).rejects.toThrow(
    'selection',
  );
});

test.each(['photo', 'version', 'external', 'task', 'policy'])(
  'factory fails closed on %s mismatch before dispatch',
  async mismatch => {
    const f = await fixture();
    if (mismatch === 'photo') f.descriptor.submittedInput = '{}';
    if (mismatch === 'version')
      f.descriptor.reconstruction = {
        ...f.descriptor.reconstruction,
        factoryVersion: 'unknown',
      };
    if (mismatch === 'external')
      f.descriptor.reconstruction = {
        ...f.descriptor.reconstruction,
        external: null,
      };
    if (mismatch === 'task') {
      const input = f.descriptor.reconstruction.invocation as {
        task: { taskVersion: string };
      };
      input.task.taskVersion = 'unknown';
    }
    if (mismatch === 'policy')
      f.dependencies.selectedAi.mockResolvedValue({
        ...f.selected,
        recipient: 'different-account',
      });
    await expect(
      restoreColdRagConversationFactory({
        descriptor: f.descriptor,
        dependencies: f.dependencies,
        signal: f.controller.signal,
        readKnownCallIds: async () => [],
      }),
    ).rejects.toThrow();
    expect(f.search).not.toHaveBeenCalled();
    expect(f.authorize).not.toHaveBeenCalled();
    expect(f.local.searchedChunks).toEqual([]);
  },
);

// Task prompts are execution identity, not a migration hint for an old request.
test.each(['6', '7', '8', '12'])(
  'current factory refuses a version %s descriptor before consent or dispatch',
  async version => {
    const f = await fixture();
    const input = f.descriptor.reconstruction.invocation as {
      task: { taskVersion: string };
    };
    expect(input.task.taskVersion).toBe(ragConversationTask.taskVersion);
    input.task.taskVersion = version;
    await expect(
      restoreColdRagConversationFactory({
        descriptor: f.descriptor,
        dependencies: f.dependencies,
        signal: f.controller.signal,
        readKnownCallIds: async () => [],
      }),
    ).rejects.toThrow();
    expect(f.authorize).not.toHaveBeenCalled();
    expect(f.search).not.toHaveBeenCalled();
  },
);

test.each([false, true])(
  'restores existing v9 invocation without changing its exact prompt (fallback=%s)',
  async fallback => {
    const f = await fixture();
    const legacy = restoreConversationTask({
      taskType: ragConversationTask.taskType,
      taskVersion: '9',
    })!;
    const task = fallback
      ? restoreConversationTask(
          { taskType: ragConversationTask.taskType, taskVersion: '9' },
          continuationInput(f.options),
        )!
      : legacy;
    expect(Boolean(task.acceptsIncompleteEvidence)).toBe(fallback);
    const options = { ...f.options, task };
    const invocation = f.descriptor.reconstruction.invocation as Record<
      string,
      unknown
    >;
    invocation.task = JSON.parse(JSON.stringify(task));
    f.descriptor.exactInput = continuationInput(options);
    const restored = await restoreColdRagConversationFactory({
      descriptor: f.descriptor,
      dependencies: f.dependencies,
      signal: f.controller.signal,
      readKnownCallIds: async () => [],
    });
    expect(continuationInput(restored.options)).toBe(f.descriptor.exactInput);
    expect(restored.options.task.taskVersion).toBe('9');
    expect(restored.options.task.reviewInitialToolResponse).toBe(true);
    expect(restored.options.task.initialToolResponse).toBeDefined();
    expect(restored.options.task.systemPrompt).toContain(
      'tool-call assistant message text',
    );
    expect(f.search).not.toHaveBeenCalled();
    expect(f.authorize).not.toHaveBeenCalled();
  },
);

test('rejects an altered protected task prompt rather than guessing a legacy policy', async () => {
  const f = await fixture();
  const legacy = restoreConversationTask({
    taskType: ragConversationTask.taskType,
    taskVersion: '9',
  })!;
  const invocation = f.descriptor.reconstruction.invocation as {
    task: { taskType: string; taskVersion: string };
  };
  invocation.task = { taskType: legacy.taskType, taskVersion: '9' };
  f.descriptor.exactInput = continuationInput({
    ...f.options,
    task: legacy,
  }).replace('Choose answerKind=conversation', 'Unknown task policy');
  await expect(
    restoreColdRagConversationFactory({
      descriptor: f.descriptor,
      dependencies: f.dependencies,
      signal: f.controller.signal,
      readKnownCallIds: async () => [],
    }),
  ).rejects.toThrow();
  expect(f.authorize).not.toHaveBeenCalled();
  expect(f.search).not.toHaveBeenCalled();
});

test.each(['13', '16'])(
  'v%s cold invocation retains its exact identity without the new writing policy',
  async version => {
    const f = await fixture();
    const task = restoreConversationTask({
      taskType: ragConversationTask.taskType,
      taskVersion: version,
    })!;
    const options = { ...f.options, task };
    const invocation = f.descriptor.reconstruction.invocation as Record<
      string,
      unknown
    >;
    f.descriptor.reconstruction = {
      ...f.descriptor.reconstruction,
      invocation: { ...invocation, task } as never,
    };
    f.descriptor.exactInput = continuationInput(options);
    const restored = await restoreColdRagConversationFactory({
      descriptor: f.descriptor,
      dependencies: f.dependencies,
      signal: f.controller.signal,
      readKnownCallIds: async () => [],
    });
    expect(continuationInput(restored.options)).toBe(f.descriptor.exactInput);
    expect(restored.options.task.taskVersion).toBe(version);
    expect(restored.options.task.systemPrompt).not.toContain(
      'Lead with the records',
    );
    expect(f.authorize).not.toHaveBeenCalled();
    expect(f.search).not.toHaveBeenCalled();
  },
);

test.each([
  ['17', '65274226ebcaa62a'],
  ['18', '65274226ebcaa62a'],
  ['73', '51019cae981be1ba'],
])(
  'restores the archived literal writing policy for v%s',
  async (taskVersion, savedPromptFingerprint) => {
    const f = await fixture();
    const task = restoreConversationTask({
      taskType: f.options.task.taskType,
      taskVersion,
    })!;
    expect(fingerprint(task.systemPrompt)).toBe(savedPromptFingerprint);
    const invocation = f.descriptor.reconstruction.invocation as Record<
      string,
      unknown
    >;
    f.descriptor.reconstruction = {
      ...f.descriptor.reconstruction,
      invocation: { ...invocation, task } as never,
    };
    f.descriptor.exactInput = continuationInput({ ...f.options, task });
    const result = await restoreColdRagConversationFactory({
      descriptor: f.descriptor,
      dependencies: f.dependencies,
      signal: f.controller.signal,
      readKnownCallIds: async () => [],
    });
    expect(continuationInput(result.options)).toBe(f.descriptor.exactInput);
    expect(f.search).not.toHaveBeenCalled();
    expect(f.authorize).not.toHaveBeenCalled();
  },
);

test('fresh writing has a distinct restorable task identity', () => {
  expect(freshConversationTask.taskVersion).toBe('75');
  expect(freshConversationTask.systemPrompt).toContain(
    'without comparing the sources or questioning record validity',
  );
  expect(restoreConversationTask(freshConversationTask)).toBe(
    freshConversationTask,
  );
});
