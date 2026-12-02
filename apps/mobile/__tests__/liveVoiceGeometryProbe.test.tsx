import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AccessibilityInfo, NativeModules } from 'react-native';
import { LiveVoiceGeometryEntry } from '../e2e/liveVoiceGeometryEntry';
import { t } from '../src/i18n';
import type { NativeRealtimeVoice } from '../src/voiceConversation/nativeRealtimeVoiceTypes';
import * as realtimeVoice from '../src/voiceConversation/realtimeVoiceSession';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

const priorTestControl = NativeModules.OrotTestControl;
afterEach(() => {
  NativeModules.OrotTestControl = priorTestControl;
  jest.restoreAllMocks();
});

test('the Live geometry fixture replaces preparing with listening and keeps call actions usable', async () => {
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
  // The real fixture drives its session and renders the call UI. Only the UIKit receipt is substituted.
  const navigationSnapshot = jest
    .fn()
    .mockResolvedValue({ status: 'available' });
  NativeModules.OrotTestControl = { navigationSnapshot };
  const view = await render(<LiveVoiceGeometryEntry />);

  const preparing = t('ragConversation.voice.authorizing');
  const listening = t('ragConversation.voice.listeningAutomatically');
  const capsule = 'rag-conversation-activity-bubble';
  const waveform = 'voice-activity-waveform';
  const decoration = { includeHiddenElements: true };
  const modals = view.container.queryAll(
    node => node.props.presentationStyle === 'fullScreen',
  );
  expect(modals.map(modal => modal.props.supportedOrientations)).toEqual([
    ['landscape-left', 'landscape-right'],
  ]);
  expect(screen.getByTestId('voice-call-screen')).toHaveProp(
    'collapsable',
    false,
  );
  expect(screen.getByTestId('voice-call-identity')).toHaveProp(
    'collapsable',
    false,
  );
  const name = await screen.findByTestId('voice-call-assistant-name');
  expect(name).toHaveTextContent('Synthetic Live assistant');
  expect(name).toHaveProp('accessibilityRole', 'header');
  const touchIdentity = () => fireEvent(name, 'touchEnd');
  const expectReceipt = (phase: 'authorizing' | 'listening') =>
    expect(screen.getByTestId('live-voice-geometry-receipt')).toHaveProp(
      'accessibilityLabel',
      JSON.stringify({ phase, geometry: { status: 'available' } }),
    );

  expect(await screen.findByText(preparing)).toBeVisible();
  expect(screen.getByTestId('voice-call-status')).toHaveTextContent(preparing);
  expect(screen.getByTestId(capsule, decoration)).toBeOnTheScreen();
  expect(screen.queryByTestId(waveform, decoration)).toBeNull();
  await touchIdentity();
  expectReceipt('authorizing');
  await touchIdentity();

  expect(await screen.findByText(listening)).toBeVisible();
  const status = screen.getByTestId('voice-call-status');
  expect(status).toHaveTextContent(listening);
  expect(status).toHaveProp('accessibilityLiveRegion', 'polite');
  expect(screen.queryByText(preparing)).toBeNull();
  expect(screen.queryByTestId(capsule, decoration)).toBeNull();
  expect(screen.getByTestId(waveform, decoration)).toBeOnTheScreen();
  await touchIdentity();
  expectReceipt('listening');
  expect(navigationSnapshot).toHaveBeenCalledTimes(2);

  const mute = screen.getByRole('button', {
    name: t('ragConversation.voice.mute'),
  });
  const endCallLabel = t('ragConversation.voice.endCall');
  expect(mute).toBeEnabled();
  expect(screen.getByRole('button', { name: endCallLabel })).toBeEnabled();
  expect(screen.queryByTestId('voice-call-finish')).toBeNull();
  await fireEvent.press(mute);
  expect(
    await screen.findByText(t('ragConversation.voice.muted')),
  ).toBeVisible();
  expect(screen.queryByTestId(waveform, decoration)).toBeNull();
  expect(screen.getByTestId('voice-call-resume')).toBeEnabled();
  const end = screen.getByRole('button', { name: endCallLabel });
  expect(end).toBeEnabled();
  await fireEvent.press(end);
  expect(screen.queryByTestId('voice-call-screen')).toBeNull();
});

test('a listening event for the ended Live call cannot restore its waveform or controls', async () => {
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockResolvedValue(true);
  const createSession = realtimeVoice.createRealtimeVoiceSession;
  let receiveState: Parameters<NativeRealtimeVoice['onState']>[0] | undefined;
  const changed = jest.fn();
  jest
    .spyOn(realtimeVoice, 'createRealtimeVoiceSession')
    .mockImplementation(input =>
      createSession({
        ...input,
        native: {
          ...input.native,
          onState(listener) {
            receiveState = listener;
            return input.native.onState(listener);
          },
        },
        changed(state) {
          changed(state);
          input.changed(state);
        },
      }),
    );
  await render(<LiveVoiceGeometryEntry />);
  expect(
    await screen.findByText(t('ragConversation.voice.authorizing')),
  ).toBeVisible();
  const callId = changed.mock.lastCall?.[0]?.identity?.turnId;
  if (!callId || !receiveState)
    throw new Error('Missing preparing call or native listener');

  await fireEvent.press(
    screen.getByRole('button', { name: t('ragConversation.voice.endCall') }),
  );
  expect(changed).toHaveBeenLastCalledWith(
    expect.objectContaining({ phase: 'stopped' }),
  );
  changed.mockClear();
  // Deliver the queued callback directly so the fake port cannot drop it when clearing the ended call ID.
  await act(() => receiveState?.(callId, 'listening'));

  expect(changed).not.toHaveBeenCalled();
  expect(screen.queryByTestId('voice-call-screen')).toBeNull();
  expect(
    screen.queryByTestId('voice-activity-waveform', {
      includeHiddenElements: true,
    }),
  ).toBeNull();
  expect(screen.queryByTestId('voice-call-mute')).toBeNull();
  expect(screen.queryByTestId('voice-call-end')).toBeNull();
});

test('listening waits for the synthetic connection to open', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  NativeModules.OrotTestControl = {
    navigationSnapshot: jest.fn().mockResolvedValue({ status: 'available' }),
  };
  await render(<LiveVoiceGeometryEntry openGate={() => gate} />);
  const identity = await screen.findByTestId('voice-call-assistant-name');
  const readiness = screen.getByTestId('live-voice-open-readiness');
  expect(readiness).toHaveProp('accessibilityLabel', 'pending');
  await fireEvent(identity, 'touchEnd');
  await fireEvent(identity, 'touchEnd');
  expect(
    screen.getByText(t('ragConversation.voice.authorizing')),
  ).toBeVisible();
  expect(
    screen.queryByText(t('ragConversation.voice.listeningAutomatically')),
  ).toBeNull();
  await act(async () => {
    release();
    await gate;
  });
  expect(readiness).toHaveProp('accessibilityLabel', 'ready');
  await fireEvent(identity, 'touchEnd');
  expect(
    await screen.findByText(t('ragConversation.voice.listeningAutomatically')),
  ).toBeVisible();
});

test('the expanded large-text fixture supplies a long, separately scrollable transcript', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => {
    release = resolve;
  });
  await render(<LiveVoiceGeometryEntry longTranscript openGate={() => gate} />);
  expect(
    await screen.findByText(t('ragConversation.voice.authorizing')),
  ).toBeVisible();
  expect(screen.queryAllByTestId('voice-transcript-line')).toHaveLength(0);
  await act(async () => {
    release();
    await gate;
  });
  expect(
    await screen.findByText(t('ragConversation.voice.listeningAutomatically')),
  ).toBeVisible();
  expect(screen.getByTestId('voice-call-status')).toHaveTextContent(
    t('ragConversation.voice.listeningAutomatically'),
  );
  expect(screen.getByTestId('voice-transcript-scroll')).toBeOnTheScreen();
  expect(
    screen.getAllByTestId('voice-transcript-line', {
      includeHiddenElements: true,
    }),
  ).toHaveLength(12);
  const lines = screen.getAllByTestId('voice-transcript-line', {
    includeHiddenElements: true,
  });
  expect(lines[0]).toHaveProp(
    'accessibilityLabel',
    expect.stringContaining(
      'Synthetic transcript line 1 with readable content',
    ),
  );
  expect(lines[11]).toHaveProp(
    'accessibilityLabel',
    expect.stringContaining(
      'Synthetic transcript line 12 with readable content',
    ),
  );
  // Only the endpoints need to wrap. The intervening short row is the native height comparison.
  const longSuffix =
    'The complete passage should remain visible when this transcript row wraps onto several lines at accessibility text sizes.';
  expect(lines[0]).toHaveProp(
    'accessibilityLabel',
    expect.stringContaining(longSuffix),
  );
  expect(lines[11]).toHaveProp(
    'accessibilityLabel',
    expect.stringContaining(longSuffix),
  );
  expect(lines[10]).toHaveProp(
    'accessibilityLabel',
    expect.not.stringContaining(longSuffix),
  );
});
