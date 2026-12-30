import '../../../test-support/mocks/safeArea';
import { pairRows } from '../../../test-support/pairRows';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import {
  AppState,
  DeviceEventEmitter,
  NativeModules,
  type AppStateStatus,
} from 'react-native';
import type { ConversationSessions } from '../../ragConversation/conversationSessionTypes';
import type { ConversationVoiceProps } from '../conversationVoiceDependencies';
import { LocalConversationVoiceEntry } from '../LocalConversationVoiceEntry';
import { callScreen, endedCall, mutedCall } from '../testSupport/endedCallText';
import { press } from '../testSupport/liveSaveInterruptions';
import { registerLocalSystemEndActionTests } from '../testSupport/localSystemEndActionTests';

// No saved voice settings: the device's own voice conversation is selected.
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: async () => false,
  setGenericPassword: jest.fn(),
}));
jest.mock('../VoiceCallIdentity', () => ({ VoiceCallIdentity: () => null }));

const ready = { status: 'ready', provider: { id: 'p' }, modelId: 'm' };

/** The shipping entry and native adapter over a synthetic native module. */
async function localCall(opening?: Promise<void>) {
  const listeners = new Set<(phase: AppStateStatus) => void>();
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((
    _: string,
    listener: (phase: AppStateStatus) => void,
  ) => {
    listeners.add(listener);
    return { remove: () => listeners.delete(listener) };
  }) as never);
  AppState.currentState = 'active';
  const native = {
    openCall: jest.fn((_id: string, _language: string) =>
      opening ? opening : Promise.resolve(),
    ),
    stopCall: jest.fn(async () => {}),
    interruptOutput: jest.fn(async () => {}),
    speakCall: jest.fn(async () => true),
    finishCallCapture: jest.fn(),
    addListener: jest.fn(),
    removeListeners: jest.fn(),
  };
  NativeModules.VoiceConversationModule = native;
  let activeId = 1;
  let routeOwned = true;
  let selection: object = ready;
  let props = { busy: false, photoPending: false };
  const store = {
    getSnapshot: () => ({ activeId, sessions: [{ id: 1, messages: [] }] }),
    photoDrafts: { get: () => ({ status: 'empty' }) },
    sendOwnedPrompt: () => ({
      completion: Promise.resolve({
        status: 'completed',
        answer: 'Synthetic answer',
      }),
      cancel: jest.fn(),
    }),
  } as unknown as ConversationSessions;
  // The stock guard: actions need the app in front, the route alone does not.
  const isEntryCurrent = Object.assign(
    () => routeOwned && AppState.currentState === 'active',
    { routeOwnsDraft: () => routeOwned },
  );
  const resolveSelectedAi = (async () =>
    selection) as ConversationVoiceProps['resolveSelectedAi'];
  const entry = () => (
    <LocalConversationVoiceEntry
      store={store}
      sessionId={1}
      selectionRevision={0}
      isEntryCurrent={isEntryCurrent}
      resolveSelectedAi={resolveSelectedAi}
      onSend={jest.fn()}
      {...props}
    />
  );
  const view = await render(entry());
  await press('conversation-voice-control');
  await waitFor(() => expect(native.openCall).toHaveBeenCalledTimes(1));
  const callId = native.openCall.mock.calls[0]![0];
  const emit = (event: string, fields = {}) =>
    act(async () => DeviceEventEmitter.emit(event, { callId, ...fields }));
  const say = (generation: number) =>
    emit('VoiceCallTranscript', { generation, text: '질문' });
  if (!opening) {
    await emit('VoiceCallSystemCall', { active: true });
    await say(1);
    expect(screen.getAllByTestId('voice-transcript-line')).toHaveLength(2);
  }
  const call = {
    native,
    say,
    lines: () => screen.queryAllByTestId('voice-transcript-line'),
    nativeEnds: (fields = {}) => emit('VoiceCallInterrupted', fields),
    systemActive: (systemCallId: string) =>
      emit('VoiceCallSystemCall', { callId: systemCallId, active: true }),
    move: (phase: AppStateStatus) =>
      act(async () => {
        AppState.currentState = phase;
        for (const listener of [...listeners]) listener(phase);
      }),
    rerender: () => view.rerender(entry()),
    change: (next: Partial<typeof props>) => {
      props = { ...props, ...next };
      return view.rerender(entry());
    },
    loseRoute: () => {
      routeOwned = false;
      return view.rerender(entry());
    },
    openAnotherConversation: () => {
      activeId = 2;
      return view.rerender(entry());
    },
    losesModel: () => {
      selection = { status: 'unavailable' };
      return say(2);
    },
  };
  return call;
}
registerLocalSystemEndActionTests(localCall);
type Call = Awaited<ReturnType<typeof localCall>>;
type Step = (call: Call) => Promise<unknown>;

afterEach(() => {
  jest.restoreAllMocks();
  AppState.currentState = 'active';
  delete NativeModules.VoiceConversationModule;
});

async function expectEnded(call: Call, lines = call.lines()) {
  expect(callScreen()).toEqual(endedCall);
  await call.move('active');
  await call.rerender();
  expect(callScreen()).toEqual(endedCall);
  expect(call.lines()).toEqual(lines);
}

const releaseFails: Step = call => {
  call.native.stopCall.mockRejectedValueOnce(
    new Error('Synthetic release failure'),
  );
  return call.nativeEnds();
};
const endings: Record<string, Step> = {
  'native ends it': call => call.nativeEnds(),
  'its release fails': async call => {
    await releaseFails(call);
    await call.rerender();
  },
  'the route no longer owns it': call => call.loseRoute(),
  'another conversation owns the screen': call =>
    call.openAnotherConversation(),
  'the selected model is not available': call => call.losesModel(),
  'a photo waits in the composer': call => call.change({ photoPending: true }),
  'another request runs': call => call.change({ busy: true }),
};
const phases = ['active', 'inactive', 'background'] as const;

test.each(pairRows(Object.keys(endings), phases))(
  'a local call ends: %s, app %s',
  async (name, phase) => {
    const call = await localCall();
    const lines = call.lines();
    if (phase !== 'active') await call.move('inactive');
    if (phase === 'background') await call.move('background');
    await endings[name]!(call);
    await expectEnded(call, name.includes('model') ? call.lines() : lines);
  },
);

const connecting: Record<string, Step> = {
  'background, then native ends it': async call => {
    await call.move('inactive');
    await call.move('background');
    await call.nativeEnds();
  },
  'native ends it, then background': async call => {
    await call.nativeEnds();
    await call.move('background');
  },
  'the screen renders while inactive': async call => {
    await call.move('inactive');
    await call.rerender();
  },
  'the route no longer owns it': call => call.loseRoute(),
};

test.each(Object.keys(connecting))(
  'a connecting local call: %s',
  async name => {
    const call = await localCall(new Promise(() => {}));
    await connecting[name]!(call);
    await expectEnded(call);
  },
);

test('a local call that opens while the app is inactive ends on screen', async () => {
  let opened!: () => void;
  const call = await localCall(new Promise(done => (opened = done)));
  await call.move('inactive');
  await act(async () => opened());
  await expectEnded(call);
  expect(call.native.stopCall).toHaveBeenCalledTimes(1);
});

test('an error stays while the app is left and the audio is released', async () => {
  const call = await localCall();
  const lines = call.lines();
  await releaseFails(call);
  let release!: () => void;
  call.native.stopCall.mockImplementationOnce(
    () => new Promise(done => (release = done)),
  );
  await call.move('inactive');
  await call.move('background');
  expect(call.native.stopCall).toHaveBeenCalledTimes(2);
  expect(callScreen()).toEqual(endedCall);
  await act(async () => release());
  await expectEnded(call, lines);
  expect(call.native.stopCall).toHaveBeenCalledTimes(2);
});

test('the own mute of a local call stays a mute after the app was left', async () => {
  const call = await localCall();
  const lines = call.lines();
  await press('voice-call-mute');
  expect(callScreen()).toEqual(mutedCall);
  await call.move('inactive');
  await call.move('background');
  await call.rerender();
  await call.move('active');
  expect(callScreen()).toEqual(mutedCall);
  expect(call.lines()).toEqual(lines);
  await press('voice-call-resume');
  await waitFor(() => expect(call.native.openCall).toHaveBeenCalledTimes(2));
});
