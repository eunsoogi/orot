import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { SourceRecord } from '@orot/domain';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import type { TranscriptRecordingView } from '../transcriptEvidenceService';
import { useTranscriptRead } from '../useTranscriptRead';

jest.mock('../../ragConversation/conversationExecutionNative');

test.each(['lock', 'deletion', 'replacement'] as const)(
  '%s: only a real deletion or owner replacement retires a rendered transcript',
  async reason => {
    const native = jest.mocked(conversationExecutionNative);
    let lock = () => {};
    native.mockReturnValue({
      subscribe: listener => {
        lock = () => listener({ kind: 'protectedData', available: false });
        return () => {};
      },
    } as NonNullable<ReturnType<typeof conversationExecutionNative>>);
    const view = {
      source: { id: 'recording-A' } as SourceRecord,
      segments: [],
      staleArtifacts: [],
      ownerCurrent: () => owner,
    };
    let owner = true;
    let finish!: (next: TranscriptRecordingView) => void;
    const load = jest
      .fn(async () => view as TranscriptRecordingView)
      .mockImplementationOnce(async () => view)
      .mockImplementationOnce(
        () =>
          new Promise<TranscriptRecordingView>(resolve => {
            finish = resolve;
          }),
      );
    const service = { load };
    const setError = jest.fn();
    const hook = await renderHook(
      (status: string) =>
        useTranscriptRead(view.source.id, service, status, setError),
      { initialProps: 'running' },
    );
    await waitFor(() => expect(hook.result.current.view).toBe(view));
    await hook.rerender('complete');
    expect(hook.result.current.view).toBe(view);
    await act(() => {
      if (reason === 'lock') lock();
      else if (reason === 'deletion')
        notifyLocalSourceDeleted('local', new Set([view.source.id]));
      else owner = false;
      finish({ ...view, ownerCurrent: () => true });
    });
    if (reason === 'lock') {
      // A lock notification keeps the displayed transcript and its refresh.
      expect(hook.result.current.view?.source.id).toBe(view.source.id);
      expect(lock).toBeDefined();
    } else expect(hook.result.current.view).toBeNull();
  },
);

test('a deletion before the latest recording is known rejects its late result', async () => {
  const source = { id: 'latest-deleted' } as SourceRecord;
  let finish!: (next: TranscriptRecordingView) => void;
  const service = {
    load: () =>
      new Promise<TranscriptRecordingView>(resolve => {
        finish = resolve;
      }),
  };
  const setError = jest.fn();
  const hook = await renderHook(() =>
    useTranscriptRead(undefined, service, undefined, setError),
  );
  await act(() => {
    notifyLocalSourceDeleted('local', new Set([source.id]));
    finish({ source, segments: [], staleArtifacts: [] });
  });
  expect(hook.result.current.view).toBeNull();
  expect(hook.result.current.loading).toBe(false);
});

test('a late automatic read cannot roll back a published manual correction', async () => {
  const source = { id: 'edited' } as SourceRecord;
  const original = { source, segments: [], staleArtifacts: [] };
  const corrected = { ...original };
  let finish!: (next: TranscriptRecordingView) => void;
  const load = jest
    .fn()
    .mockResolvedValueOnce(original)
    .mockImplementationOnce(
      () =>
        new Promise<TranscriptRecordingView>(resolve => {
          finish = resolve;
        }),
    )
    .mockResolvedValueOnce(corrected);
  const service = { load };
  const setError = jest.fn();
  const hook = await renderHook(
    (status: string) => useTranscriptRead(source.id, service, status, setError),
    { initialProps: 'running' },
  );
  await waitFor(() => expect(hook.result.current.view).toBe(original));
  await hook.rerender('complete');
  await act(() => hook.result.current.prepareReload()());
  expect(hook.result.current.view).toBe(corrected);
  await act(() => finish(original));
  expect(hook.result.current.view).toBe(corrected);
  expect(hook.result.current.loading).toBe(false);
});

test('deletion retires A while a new database may restore the same source ID', async () => {
  const source = { id: 'same-id' } as SourceRecord;
  let ownsA = true;
  let finishA!: (value: TranscriptRecordingView) => void;
  const adopted = {
    source,
    segments: [],
    staleArtifacts: [],
    ownerCurrent: () => true,
  };
  const load = jest
    .fn<Promise<TranscriptRecordingView>, []>()
    .mockImplementationOnce(
      () =>
        new Promise<TranscriptRecordingView>(resolve => {
          finishA = resolve;
        }),
    )
    .mockResolvedValueOnce(adopted);
  const service = { load };
  const setError = jest.fn();
  const hook = await renderHook(
    (status: string) => useTranscriptRead(undefined, service, status, setError),
    { initialProps: 'running' },
  );
  await act(() => notifyLocalSourceDeleted('local', new Set([source.id])));
  ownsA = false;
  await hook.rerender('complete');
  expect(hook.result.current.view).toBe(adopted);

  await act(() => finishA({ ...adopted, ownerCurrent: () => ownsA }));
  expect(hook.result.current.view).toBe(adopted);
});
