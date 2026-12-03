import { act, renderHook, waitFor } from '@testing-library/react-native';
import type { SourceRecord } from '@orot/domain';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import type {
  TranscriptEvidenceService,
  TranscriptRecordingView,
} from '../transcriptEvidenceService';
import { useTranscriptRead } from '../useTranscriptRead';

jest.mock('../../ragConversation/conversationExecutionNative');

test.each(['lock', 'deletion', 'replacement'] as const)(
  '%s retires an already rendered transcript and its pending refresh',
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
          new Promise(resolve => {
            finish = resolve;
          }),
      );
    const service = { load } as unknown as TranscriptEvidenceService;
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
    expect(hook.result.current.view).toBeNull();
  },
);
