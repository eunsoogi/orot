import { toolCaptureAuthorityFixture as fixture } from '../testSupport/toolCaptureAuthorityFixture';
import { bindConversationToolSource } from '../bindConversationToolSource';
import { captureConversationSources } from '../captureConversationSources';
import { hasConversationToolCapture } from '../evidenceCaptureBatch';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { RetainedSourceInvalidError } from '../retainedSourceError';

test.each([
  'call-delete',
  'session-hide',
  'source-delete',
  'native-change',
  'abort',
  'storage-replace',
  'registry-read-replace',
  'registry-validate-replace',
  'inner-unavailable',
  'inner-unavailable-call-delete',
  'outer-unavailable',
] as const)(
  'tool capture final fence rejects %s during another source await',
  async mutation => {
    const f = await fixture();
    const controller = new AbortController();
    try {
      const bound = bindConversationToolSource(f.input);
      expect(hasConversationToolCapture(f.registry, bound)).toBe(true);
      const later = f.registry.add({
        reference: { ...f.reference, sourceId: 'later', evidenceId: 'later' },
        content: '',
        validate: async () => true,
        readSource: async () => {
          if (
            mutation === 'call-delete' ||
            mutation === 'inner-unavailable-call-delete'
          )
            await f.database.execute('DELETE FROM conversation_tool_events');
          if (
            mutation === 'inner-unavailable' ||
            mutation === 'inner-unavailable-call-delete'
          )
            f.unavailable();
          if (mutation === 'outer-unavailable')
            jest
              .spyOn(f.database, 'transaction')
              .mockRejectedValueOnce(new Error('synthetic outer SQL failure'));
          if (mutation === 'session-hide')
            await f.database.execute(
              'UPDATE conversation_artifact_sessions SET hidden = 1',
            );
          if (mutation === 'source-delete')
            await f.repository.delete('health_observation', f.inside.id);
          if (mutation === 'native-change') f.invalidate();
          if (mutation === 'abort') controller.abort();
          if (mutation === 'storage-replace')
            f.storage.readToolTurns = async () => [];
          if (mutation === 'registry-read-replace')
            f.registry.readSource = async () => ({ status: 'unavailable' });
          if (mutation === 'registry-validate-replace')
            f.registry.revalidateEvidence = async () => false;
          return {
            status: 'available',
            document: { sourceKind: 'personal_record', records: [] },
          };
        },
      });
      const capture = captureConversationSources(
        [bound, later],
        f.registry,
        controller.signal,
      );
      await expect(capture).rejects.toThrow();
      if (mutation === 'inner-unavailable' || mutation === 'outer-unavailable')
        await expect(capture).rejects.not.toBeInstanceOf(
          RetainedSourceInvalidError,
        );
      if (
        mutation === 'inner-unavailable-call-delete' ||
        mutation === 'storage-replace'
      )
        await expect(capture).rejects.toBeInstanceOf(
          RetainedSourceInvalidError,
        );
      expect(f.read).toHaveBeenCalled();
    } finally {
      jest.restoreAllMocks();
      f.close();
    }
  },
);

test('native callbacks run again at the final fence and live reads retain strict callbacks', async () => {
  const f = await fixture();
  try {
    const bound = bindConversationToolSource(f.input);
    await captureConversationSources(
      [bound],
      f.registry,
      new AbortController().signal,
    );
    expect(f.read).toHaveBeenCalledTimes(2);
    expect(f.validate).toHaveBeenCalledTimes(2);
    f.invalidate();
    expect(
      (await f.registry.readSource(bound, new AbortController().signal)).status,
    ).not.toBe('available');
  } finally {
    f.close();
  }
});
test('custom reader and foreign registry cannot acquire tool capture authority', async () => {
  const f = await fixture();
  try {
    const strict = jest.fn(async () => []);
    const custom = bindConversationToolSource({
      ...f.input,
      storage: { readToolTurns: strict },
    });
    expect(hasConversationToolCapture(f.registry, custom)).toBe(false);
    await expect(
      captureConversationSources(
        [custom],
        f.registry,
        new AbortController().signal,
      ),
    ).rejects.toThrow();
    expect(strict).toHaveBeenCalled();
    const foreign = new LocalEvidenceReferenceRegistry();
    expect(() =>
      bindConversationToolSource({ ...f.input, registry: foreign }),
    ).toThrow();
  } finally {
    f.close();
  }
});

test.each([
  'storage',
  'registry',
  'initial-throw',
  'final-throw',
  'current',
  'abort',
] as const)('replaced owner strict fallback: %s', async kind => {
  const f = await fixture();
  const controller = new AbortController();
  try {
    const bound = bindConversationToolSource(f.input);
    const fallback = jest.fn(async () => []);
    const original = f.registry.readSource.bind(f.registry);
    let reads = 0;
    const read: typeof f.registry.readSource = jest.fn(
      async (reference, signal, scope) => {
        if (reference.evidenceId !== bound.evidenceId)
          return original(reference, signal, scope);
        reads++;
        if (kind === 'abort') controller.abort();
        if (
          kind === 'initial-throw' ||
          controller.signal.aborted ||
          (kind === 'final-throw' && reads === 2)
        )
          throw new Error('unknown replacement read failure');
        if (kind === 'registry') return { status: 'unavailable' as const };
        return original(reference, signal, scope);
      },
    );
    if (kind === 'storage') f.storage.readToolTurns = fallback;
    else f.registry.readSource = read;
    const capture = captureConversationSources(
      [bound],
      f.registry,
      controller.signal,
    );
    if (kind === 'current') await capture;
    else
      await expect(capture).rejects.toThrow(
        kind === 'abort' ? 'Saving was cancelled.' : RetainedSourceInvalidError,
      );
    expect(kind === 'storage' ? fallback : read).toHaveBeenCalled();
    if (kind === 'final-throw' || kind === 'current') expect(reads).toBe(2);
  } finally {
    f.close();
  }
});
test.each(['other-session', 'other-snapshot'] as const)(
  'capture does not share a different %s',
  async mismatch => {
    const f = await fixture();
    try {
      const original = bindConversationToolSource(f.input);
      const foreign = bindConversationToolSource({
        ...f.input,
        ...(mismatch === 'other-session'
          ? { sessionId: 'other-session' }
          : {
              snapshot: {
                ...f.input.snapshot,
                event: { ...f.input.snapshot.event, order: 99 },
              },
            }),
      });
      await expect(
        captureConversationSources(
          [original, foreign],
          f.registry,
          new AbortController().signal,
        ),
      ).rejects.toThrow();
    } finally {
      f.close();
    }
  },
);
test.each(['call-deleted', 'replaced', 'unavailable'] as const)(
  'initial tool capture distinguishes %s',
  async mode => {
    const f = await fixture();
    try {
      const bound = bindConversationToolSource(f.input);
      if (mode === 'call-deleted')
        await f.database.execute('DELETE FROM conversation_tool_events');
      else if (mode === 'replaced') {
        f.storage.readToolTurns = async () => {
          throw new Error('unknown custom failure');
        };
      } else
        jest
          .spyOn(f.database, 'transaction')
          .mockRejectedValueOnce(new Error('synthetic initial SQL failure'));
      const capture = captureConversationSources(
        [bound],
        f.registry,
        new AbortController().signal,
      );
      await expect(capture).rejects.toBeInstanceOf(Error);
      if (mode === 'unavailable')
        await expect(capture).rejects.not.toBeInstanceOf(
          RetainedSourceInvalidError,
        );
      else
        await expect(capture).rejects.toBeInstanceOf(
          RetainedSourceInvalidError,
        );
    } finally {
      jest.restoreAllMocks();
      f.close();
    }
  },
);
