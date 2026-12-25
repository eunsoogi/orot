import {
  fixture,
  mockRead,
  mockProtected,
  mockRootListeners,
  onSend,
} from '../testSupport/recordingAttachmentFixture';
import { act, renderHook } from '@testing-library/react-native';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { useConversationRecordingAttachment } from '../useConversationRecordingAttachment';
test('one explicit selected audio ID is bound only to the admitted send', async () => {
  const { store, selected } = fixture();
  mockRead.mockResolvedValue([
    selected,
    { ...selected, id: 'photo', key: 'photo', kind: 'medical_document' },
  ]);
  const { result } = await renderHook(() =>
    useConversationRecordingAttachment({
      store,
      id: 1,
      modelRevision: 4,
      enabled: true,
    }),
  );
  expect(mockRead).not.toHaveBeenCalled();
  const provider = onSend();
  expect(result.current.intercept(provider)).toBe(false);
  await act(async () => {
    result.current.openPicker();
  });
  expect(result.current.page.rows).toEqual([selected]);
  await act(async () => {
    await result.current.pick(selected);
  });
  expect(result.current.selected).toBe(selected);
  let release!: () => void;
  provider.mockImplementation(
    async (_question, _history, _signal, observer) => {
      expect(observer?.selectedRecordingTranscript?.isCurrent()).toBe(true);
      await new Promise<void>(resolve => {
        release = resolve;
      });
      return { status: 'no_evidence' };
    },
  );
  await act(async () => {
    expect(result.current.intercept(provider)).toBe(true);
    expect(result.current.intercept(provider)).toBe(true);
  });
  expect(result.current.selected).toBeNull();
  const scope = provider.mock.calls[0]![3]?.selectedRecordingTranscript;
  expect(provider).toHaveBeenCalledTimes(1);
  expect(Object.keys(scope!)).toEqual([
    'sourceId',
    'confirm',
    'holdRevision',
    'signal',
    'isCurrent',
  ]);
  expect(scope?.sourceId).toBe('selected');
  expect(scope?.isCurrent()).toBe(true);
  await act(async () => release());
  expect(scope?.isCurrent()).toBe(false);
  expect(result.current.intercept(provider)).toBe(false);
});

test('root away and back in one batch invalidates a held list response', async () => {
  const { store, selected } = fixture();
  let release!: () => void;
  mockRead.mockImplementation(
    () =>
      new Promise(done => {
        release = () => done([selected]);
      }),
  );
  const { result } = await renderHook(() =>
    useConversationRecordingAttachment({
      store,
      id: 1,
      modelRevision: 4,
      enabled: true,
    }),
  );
  await act(async () => {
    result.current.openPicker();
  });
  expect(result.current.page.loading).toBe(true);
  await act(async () => {
    mockRootListeners.forEach(listener => {
      listener(false);
      listener(true);
    });
    release();
  });
  expect(result.current.open).toBe(false);
  expect(result.current.page.rows).toEqual([]);
});

test('deleting the selected source revokes a started observer, while unrelated deletion does not', async () => {
  const { store, selected } = fixture();
  mockRead.mockResolvedValue([selected]);
  const { result } = await renderHook(() =>
    useConversationRecordingAttachment({
      store,
      id: 1,
      modelRevision: 4,
      enabled: true,
    }),
  );
  await act(async () => {
    result.current.openPicker();
  });
  await act(async () => {
    await result.current.pick(selected);
  });
  const provider = onSend();
  let release!: () => void;
  provider.mockImplementation(
    () =>
      new Promise(resolve => {
        release = () => resolve({ status: 'no_evidence' });
      }),
  );
  await act(async () => {
    result.current.intercept(provider);
  });
  const sent = provider.mock.calls[0]![3]?.selectedRecordingTranscript;
  await act(async () => notifyLocalSourceDeleted('local', new Set(['decoy'])));
  expect([sent?.isCurrent(), sent?.signal.aborted]).toEqual([true, false]);
  await act(async () =>
    notifyLocalSourceDeleted('local', new Set([selected.key])),
  );
  expect([sent?.isCurrent(), sent?.signal.aborted]).toEqual([false, true]);
  await act(async () => release());
});

test('a refused protection check forwards nothing, and the recording waits for the next Send, also after a model change', async () => {
  const { store, selected } = fixture();
  mockRead.mockResolvedValue([selected]);
  const view = await renderHook(
    ({ modelRevision }: { modelRevision: number }) =>
      useConversationRecordingAttachment({
        store,
        id: 1,
        enabled: true,
        modelRevision,
      }),
    { initialProps: { modelRevision: 4 } },
  );
  await act(async () => {
    view.result.current.openPicker();
  });
  await act(async () => {
    await view.result.current.pick(selected);
  });
  const provider = onSend();
  mockProtected.mockResolvedValueOnce(false);
  await act(async () => {
    view.result.current.intercept(provider);
  });
  expect(provider).not.toHaveBeenCalled();
  expect(view.result.current.selected).toBe(selected);
  await view.rerender({ modelRevision: 5 });
  expect(view.result.current.selected).toBe(selected);
  expect(provider).not.toHaveBeenCalled();
  // Consent belongs to the request: the new model gets its own check.
  await act(async () => {
    expect(view.result.current.intercept(provider)).toBe(true);
  });
  expect(provider).toHaveBeenCalledTimes(1);
  expect(
    provider.mock.calls[0]![3]?.selectedRecordingTranscript?.sourceId,
  ).toBe(selected.key);
  expect(view.result.current.selected).toBeNull();
  expect(view.result.current.intercept(provider)).toBe(false);
});
