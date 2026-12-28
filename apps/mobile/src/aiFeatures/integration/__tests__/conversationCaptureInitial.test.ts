import { toolCaptureAuthorityFixture } from '../testSupport/toolCaptureAuthorityFixture';
import { bindConversationToolSource } from '../bindConversationToolSource';
import { conversationCaptureFixture } from '../testSupport/conversationCaptureFixture';
import { captureConversationSources } from '../captureConversationSources';
import { RetainedSourceInvalidError } from '../retainedSourceError';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';

test.each(['stock-unavailable', 'custom-error', 'missing'] as const)(
  'initial generated parent capture refuses %s with the actual cause',
  async mode => {
    const f = await conversationCaptureFixture();
    try {
      if (mode === 'stock-unavailable')
        jest
          .spyOn(f.database, 'transaction')
          .mockRejectedValueOnce(new Error('synthetic initial SQLite error'));
      else if (mode === 'custom-error')
        jest
          .spyOn(f.storage, 'readManyWithAncestry')
          .mockRejectedValue(new Error('unknown custom failure'));
      else await f.repository.delete('health_observation', 'inside');
      const capture = captureConversationSources(
        [f.alias],
        f.registry,
        new AbortController().signal,
      );
      await expect(capture).rejects.toBeInstanceOf(Error);
      if (mode === 'stock-unavailable')
        await expect(capture).rejects.not.toBeInstanceOf(
          RetainedSourceInvalidError,
        );
      else
        await expect(capture).rejects.toBeInstanceOf(
          RetainedSourceInvalidError,
        );
      if (mode !== 'missing') {
        jest.restoreAllMocks();
        expect(
          (
            await captureConversationSources(
              [f.alias],
              f.registry,
              new AbortController().signal,
            )
          ).sources,
        ).toHaveLength(1);
      }
    } finally {
      jest.restoreAllMocks();
      f.close();
    }
  },
);

test('a prepared missing parent dominates an earlier unavailable input', async () => {
  const f = await conversationCaptureFixture();
  try {
    const unavailable = f.registry.add({
      reference: {
        ...f.original,
        sourceId: 'unavailable',
        evidenceId: 'unavailable',
      },
      content: '',
      validate: async () => true,
      readSource: async () => ({ status: 'unavailable' }),
    });
    const signal = new AbortController().signal;
    await expect(
      captureConversationSources([unavailable], f.registry, signal),
    ).rejects.not.toBeInstanceOf(RetainedSourceInvalidError);
    await f.repository.delete('health_observation', 'inside');
    await expect(
      captureConversationSources([unavailable, f.alias], f.registry, signal),
    ).rejects.toBeInstanceOf(RetainedSourceInvalidError);
  } finally {
    f.close();
  }
});

test('a retired stock archive stays permanently refused in capture, but display still reports unavailable', async () => {
  const f = await conversationCaptureFixture();
  try {
    let live = true;
    const storage = createConversationArtifactStorage(f.database, () => live);
    const fallback = f.registry.add({
      reference: f.original,
      content: '',
      validate: async () => true,
      readSource: async signal => {
        await storage.read(f.saved.id);
        return f.registry.readSource(f.alias, signal);
      },
    });
    const signal = new AbortController().signal;
    expect((await f.registry.readSource(fallback, signal)).status).toBe(
      'available',
    );
    live = false;
    const transaction = jest.spyOn(f.database, 'transaction');
    expect((await f.registry.readSource(fallback, signal)).status).toBe(
      'unavailable',
    );
    await expect(
      captureConversationSources([fallback], f.registry, signal),
    ).rejects.toBeInstanceOf(RetainedSourceInvalidError);
    expect(transaction).not.toHaveBeenCalled();
  } finally {
    jest.restoreAllMocks();
    f.close();
  }
});

test('the custom generated fallback retains the exact legacy registry call', async () => {
  const f = await conversationCaptureFixture();
  try {
    const fallback = f.registry.add({
      reference: f.original,
      content: '',
      validate: async () => true,
      readSource: signal => f.registry.readSource(f.alias, signal),
    });
    const read = jest.spyOn(f.registry, 'readSource');
    const signal = new AbortController().signal;
    expect(
      (await captureConversationSources([fallback], f.registry, signal))
        .sources,
    ).toHaveLength(1);
    expect(read.mock.calls.filter(args => args[0] === fallback)).toEqual([
      [fallback, signal],
    ]);
  } finally {
    jest.restoreAllMocks();
    f.close();
  }
});

test('a prepared personal tool parent deletion keeps the cited-source rejection', async () => {
  const f = await toolCaptureAuthorityFixture();
  try {
    const bound = bindConversationToolSource(f.input);
    await f.database.execute('DELETE FROM conversation_tool_events');
    const capture = captureConversationSources(
      [bound],
      f.registry,
      new AbortController().signal,
    );
    await expect(capture).rejects.toBeInstanceOf(RetainedSourceInvalidError);
    await expect(capture).rejects.toThrow(
      'The cited source changed before saving.',
    );
  } finally {
    f.close();
  }
});
