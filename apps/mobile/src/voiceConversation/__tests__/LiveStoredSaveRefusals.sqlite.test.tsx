import { liveStoredSaveCall } from '../testSupport/liveStoredSaveCall';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { DeviceEventEmitter } from 'react-native';
import { generatedSaveDeclarations } from '../../conversationTools/generatedSaveDeclarations';
import { fakeCallCaptions } from '../testSupport/fakeCallCaptions';
import { emitFakeLiveSystemCall } from '../testSupport/fakeLiveCommonNative';

const tools = generatedSaveDeclarations.map(({ name }) => name);
type Call = Parameters<Parameters<typeof liveStoredSaveCall>[1]>[0];
type Interruption = readonly [
  interrupt: (call: Call) => Promise<unknown>,
  statuses: readonly string[],
];
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const approve = () => press('voice-action-save');

/** Ask, interrupt the open confirmation, and check what the call may say. */
async function refuses(
  call: Call,
  tool: string,
  [interrupt, statuses]: Interruption,
) {
  await call.ask('first');
  await call.confirmation();
  await interrupt(call);
  await waitFor(() =>
    expect(call.results()).toEqual(statuses.map(status => ({ tool, status }))),
  );
  await waitFor(() =>
    expect(screen.queryByTestId('voice-action-save')).toBeNull(),
  );
  expect(await call.original.saved()).toEqual([]);
}

/** What happens while the confirmation is on screen, and what the call may
 * then say. An ended or superseded save has no result to send. */
const interruptions: Record<string, Interruption> = {
  declined: [() => press('voice-action-cancel'), ['not_saved']],
  'left to the background': [
    async call => {
      await act(async () => {
        emitFakeLiveSystemCall(call.callId, true);
        call.transition('background');
      });
      await approve();
      await act(async () => call.transition('active'));
      await approve();
    },
    ['not_saved'],
  ],
  'call ended': [() => press('voice-call-end'), []],
  superseded: [
    call =>
      act(async () => {
        DeviceEventEmitter.emit('VoiceRealtimeCommonToolCancelled', {
          callId: call.callId,
          challengeId: 'first',
        });
      }),
    [],
  ],
  'another session': [
    async call => {
      call.setLease({ id: 'foreign', version: 0 });
      await approve();
    },
    ['not_saved'],
  ],
  'an expired lease': [
    async call => {
      call.setLease({ ...call.original.session, version: 1 });
      await approve();
    },
    ['not_saved'],
  ],
  'another run': [
    async call => {
      call.replaceChallenge('another-run');
      await approve();
    },
    [],
  ],
  'another displayed result': [
    async call => {
      call.show([...call.original.messages]);
      await approve();
    },
    ['not_saved'],
  ],
  'a changed original': [
    async call => {
      await call.original.change();
      await approve();
    },
    ['unknown'],
  ],
};

describe.each(Object.keys(interruptions))('%s', reason => {
  test.each(tools)(
    'leaves nothing saved and claims nothing: %s',
    async tool => {
      await liveStoredSaveCall(tool, call =>
        refuses(call, tool, interruptions[reason]!),
      );
    },
  );
});

/** An answer heard on the call depends on its conversation, not on what that
 * conversation displays or stores as an answer. */
const heardInterruptions: typeof interruptions = {
  ...Object.fromEntries(
    Object.entries(interruptions).filter(
      ([reason]) =>
        ![
          'another session',
          'an expired lease',
          'another displayed result',
          'a changed original',
        ].includes(reason),
    ),
  ),
  'a deleted conversation': [
    async call => {
      await call.original.storage.deleteSession(call.original.session.id);
      await approve();
    },
    ['unknown'],
  ],
  'an expired conversation version': [
    async call => {
      await call.original.expireSession();
      await approve();
    },
    ['unknown'],
  ],
};

test.each(Object.keys(heardInterruptions))(
  'an answer heard on the call is not saved and not claimed: %s',
  async reason => {
    await liveStoredSaveCall('remember-conversation-answer', async call => {
      const captions = fakeCallCaptions(call);
      await captions.user('합성 질문');
      await captions.assistant('합성 답변');
      await captions.user('저장해 줘');
      await refuses(
        call,
        'remember-conversation-answer',
        heardInterruptions[reason]!,
      );
    });
  },
);
