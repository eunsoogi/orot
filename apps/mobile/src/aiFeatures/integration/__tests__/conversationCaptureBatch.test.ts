import { conversationCaptureFixture as fixture } from '../testSupport/conversationCaptureFixture';
import { captureConversationSources } from '../captureConversationSources';
import { fingerprint } from '../evidenceUtils';
import { RetainedSourceInvalidError } from '../retainedSourceError';
import { bindConversationSources } from '../conversationSourceBindings';
import {
  conversationHistorySources,
  conversationHistoryIsCurrent,
} from '../conversationHistorySources';

/** The final batch fence must follow non-generated hydration, not just its own reads. */
test.each(['delete', 'abort', 'database-error', 'custom-error'] as const)(
  'capture rejects %s during later non-generated source hydration',
  async mode => {
    const f = await fixture();
    const controller = new AbortController();
    try {
      const personal = f.registry.add({
        reference: {
          ...f.original,
          sourceKind: 'personal_record',
          sourceId: 'unrelated',
          evidenceId: 'unrelated',
        },
        content: '',
        validate: async () => true,
        readSource: async () => {
          if (mode === 'delete')
            await f.repository.delete('health_observation', 'inside');
          else if (mode === 'abort') controller.abort();
          else if (mode === 'database-error')
            jest
              .spyOn(f.database, 'transaction')
              .mockRejectedValueOnce(new Error('synthetic stock SQL failure'));
          else
            jest
              .spyOn(f.storage, 'readMany')
              .mockRejectedValue(new Error('synthetic unknown custom failure'));
          return {
            status: 'available',
            document: { sourceKind: 'personal_record', records: [] },
          };
        },
      });
      const capture = captureConversationSources(
        [f.alias, personal],
        f.registry,
        controller.signal,
      );
      await expect(capture).rejects.toBeInstanceOf(Error);
      if (mode === 'delete' || mode === 'custom-error')
        await expect(capture).rejects.toBeInstanceOf(
          RetainedSourceInvalidError,
        );
      else
        await expect(capture).rejects.not.toBeInstanceOf(
          RetainedSourceInvalidError,
        );
      if (mode !== 'delete') {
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

test('a bound outer-parent alias cannot acquire batch authority from the same generated locator', async () => {
  const f = await fixture();
  try {
    const prepare = jest.spyOn(f.discovery.captureOwner!, 'prepare');
    const read = jest.fn(async () => null);
    const bound = bindConversationSources({
      citations: [f.alias],
      parentId: 'removed-outer',
      parentRevision: 'old',
      storage: { read },
      registry: f.registry,
    })!;
    await expect(
      captureConversationSources(
        bound,
        f.registry,
        new AbortController().signal,
      ),
    ).rejects.toThrow();
    expect(read).toHaveBeenCalled();
    expect(prepare).not.toHaveBeenCalled();
    // The unwrapped registration remains available through its own checked owner.
    expect(
      (
        await captureConversationSources(
          [f.alias],
          f.registry,
          new AbortController().signal,
        )
      ).sources,
    ).toHaveLength(1);
  } finally {
    jest.restoreAllMocks();
    f.close();
  }
});

test('history batch rechecks its session after unsupported validators run', async () => {
  const f = await fixture();
  try {
    const version = (await f.storage.activeSessionVersion('session'))!;
    const history = await conversationHistorySources({
      session: { id: 'session', version },
      retainedHistory: [{ id: f.saved.id, question: f.saved.question }],
      data: f.data,
      registry: f.registry,
      signal: new AbortController().signal,
    });
    let replaced = false;
    jest
      .spyOn(f.storage, 'activeSessionVersion')
      .mockImplementation(async () => version + (replaced ? 1 : 0));
    const fallback = f.registry.add({
      reference: {
        ...f.original,
        sourceId: 'validator',
        evidenceId: 'validator',
      },
      content: '',
      readSource: async () => {
        throw new Error('Must use original validator, not read fallback.');
      },
      validate: async () => {
        replaced = true;
        return true;
      },
    });
    expect(
      await conversationHistoryIsCurrent(
        f.registry,
        [...history.references, fallback],
        new AbortController().signal,
      ),
    ).toBe(false);
  } finally {
    jest.restoreAllMocks();
    f.close();
  }
});

test.each(['missing', 'unavailable'] as const)(
  'native-owned batches use live strict readers again after later hydration (%s)',
  async mode => {
    const f = await fixture();
    try {
      const initial = f.storage.readManyWithAncestry.bind(f.storage);
      jest
        .spyOn(f.storage, 'readManyWithAncestry')
        .mockImplementation(async ids => {
          const graph = await initial(ids);
          // Only a graph copy is marked native to prove fallback selection. This is
          // not a native/device test and never invents a consent or a medical document.
          const ancestry = new Map(graph.ancestry);
          ancestry.set('native-probe', {
            ...f.saved,
            submittedInput: {} as NonNullable<typeof f.saved.submittedInput>,
          });
          return { ...graph, ancestry };
        });
      let nativeUnavailable = false;
      const read = f.discovery.read.bind(f.discovery);
      const strict = jest
        .spyOn(f.discovery, 'read')
        .mockImplementation((id, signal) =>
          nativeUnavailable
            ? mode === 'missing'
              ? Promise.resolve(null)
              : Promise.reject(new Error('synthetic native read unavailable'))
            : read(id, signal),
        );
      const fallback = f.registry.add({
        reference: {
          ...f.original,
          sourceKind: 'personal_record',
          sourceId: 'later-source',
          evidenceId: 'later-source',
        },
        content: '',
        validate: async () => true,
        readSource: async () => {
          nativeUnavailable = true;
          return {
            status: 'available',
            document: { sourceKind: 'personal_record', records: [] },
          };
        },
      });
      const capture = captureConversationSources(
        [f.alias, fallback],
        f.registry,
        new AbortController().signal,
      );
      await expect(capture).rejects.toBeInstanceOf(Error);
      if (mode === 'missing')
        await expect(capture).rejects.toBeInstanceOf(
          RetainedSourceInvalidError,
        );
      else
        await expect(capture).rejects.not.toBeInstanceOf(
          RetainedSourceInvalidError,
        );
      expect(strict.mock.calls.length).toBeGreaterThanOrEqual(3);
      expect(fingerprint(await f.storage.read(f.saved.id))).toBe(
        fingerprint(f.saved),
      );
    } finally {
      jest.restoreAllMocks();
      f.close();
    }
  },
);
