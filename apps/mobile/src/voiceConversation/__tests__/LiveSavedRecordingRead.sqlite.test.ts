import { act, waitFor } from '@testing-library/react-native';
import { Alert } from 'react-native';
import {
  chosen,
  chosenTime,
  removeRecording,
  transcripts,
  withSavedRecordings,
} from '../../conversationTools/testSupport/savedRecordingFixture';
import { liveConversationReadCatalog } from '../liveConversationReadCatalog';
import {
  recordingToolName,
  withRecordingCall,
} from '../testSupport/savedRecordingCallFixture';

const mockAuthorize = jest.fn();
const mockReview = jest.fn();
jest.mock('../../voiceSettings/liveConversationToolsAuthorization', () => ({
  liveConversationToolsAuthorization: (_: unknown, current: () => boolean) => ({
    authorize: mockAuthorize,
    reviewRead: mockReview,
    isAuthorizationCurrent: current,
  }),
}));

const inCall = { protectedReads: true };
beforeEach(() => {
  mockAuthorize.mockReset().mockResolvedValue('authorized');
  mockReview.mockReset().mockImplementation(async ({ request, current }) => ({
    status: 'allowed',
    current,
    request,
  }));
});

test('a call that names one saved recording gets its transcript as evidence', () =>
  withSavedRecordings(
    (data, database) =>
      withRecordingCall(data, database, async ({ say }) => {
        const result = await say('request-1', { title: '무릎 재활' });
        expect(result).toEqual({
          tool: recordingToolName,
          complete: expect.any(Boolean),
          items: [
            {
              evidenceId: expect.stringMatching(/^e\d+$/u),
              evidenceRevision: expect.any(String),
              content: expect.stringContaining(transcripts[chosen]),
            },
          ],
        });
        expect(JSON.stringify(result)).not.toContain('audio-source');
      }),
    inCall,
  ));

test('two matches return candidates only, until the user answers in the next request', () =>
  withSavedRecordings(
    (data, database) =>
      withRecordingCall(data, database, async ({ say }) => {
        const read = jest.spyOn(data, 'readCandidates');
        const asked = await say('request-1', { title: '재활 상담' });
        expect(asked.complete).toBe(false);
        expect(asked.items).toHaveLength(2);
        for (const item of asked.items)
          expect(Object.keys(JSON.parse(item.content))).toEqual([
            'type',
            'title',
            'recordedAt',
            'durationSeconds',
          ]);
        expect(JSON.stringify(asked)).not.toContain('Synthetic transcript');
        const answer = { title: '무릎 재활 상담', recordedAt: chosenTime };
        const again = await say('request-1', answer);
        expect(again.items.map(item => item.content)).toEqual(
          asked.items.map(item => item.content),
        );
        expect(read).not.toHaveBeenCalled();
        const answered = await say('request-2', answer);
        expect(answered.items).toHaveLength(1);
        expect(answered.items[0]!.content).toContain(transcripts[chosen]);
      }),
    { ...inCall, otherTitle: '무릎 재활 상담' },
  ));

test('without recipient consent nothing is read, sent or asked during the call', () =>
  withSavedRecordings(
    (data, database) =>
      withRecordingCall(data, database, async ({ send, bridge }) => {
        mockReview.mockResolvedValue({ status: 'missing' });
        const alert = jest.spyOn(Alert, 'alert');
        const find = jest.spyOn(data, 'findSavedRecordings' as never);
        const read = jest.spyOn(data, 'readCandidates');
        await send('request-1', { title: '무릎 재활' });
        await waitFor(() => expect(mockReview).toHaveBeenCalledTimes(1));
        await act(async () => {
          await new Promise<void>(resolve => setImmediate(resolve));
        });
        expect(find).not.toHaveBeenCalled();
        expect(read).not.toHaveBeenCalled();
        expect(mockAuthorize).not.toHaveBeenCalled();
        expect(alert).not.toHaveBeenCalled();
        for (const sent of [
          bridge.claimLiveCommonConversationResult,
          bridge.settleLiveCommonConversationResult,
        ])
          expect(sent).not.toHaveBeenCalled();
        alert.mockRestore();
      }),
    inCall,
  ));

test('a deleted recording is unavailable, not empty', () =>
  withSavedRecordings(
    (data, database) =>
      withRecordingCall(data, database, async ({ say }) => {
        await removeRecording(database, chosen);
        expect(await say('request-1', { title: '무릎 재활' })).toEqual({
          tool: recordingToolName,
          items: [],
          complete: false,
          unavailable: true,
        });
      }),
    inCall,
  ));

test('a recording without a transcript is unavailable, not empty', () =>
  withSavedRecordings(
    (data, database) =>
      withRecordingCall(data, database, async ({ say }) => {
        expect(await say('request-1', { title: '무릎 재활' })).toEqual({
          tool: recordingToolName,
          items: [],
          complete: false,
          unavailable: true,
        });
      }),
    { ...inCall, withoutTranscript: true },
  ));

test('only an empty, incomplete result can say its source was unavailable', () => {
  const accepts = (body: object) =>
    liveConversationReadCatalog.acceptsResult(
      recordingToolName,
      JSON.stringify({
        tool: recordingToolName,
        items: [],
        complete: false,
        ...body,
      }),
    );
  const item = { evidenceId: 'e1', evidenceRevision: 'r1', content: 'x' };
  expect(accepts({})).toBe(true);
  expect(accepts({ unavailable: true })).toBe(true);
  expect(accepts({ unavailable: false })).toBe(false);
  expect(accepts({ unavailable: true, complete: true })).toBe(false);
  expect(accepts({ unavailable: true, items: [item] })).toBe(false);
  expect(accepts({ unavailable: true, reason: 'x' })).toBe(false);
});
