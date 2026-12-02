jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { VoiceConversationScreen } from '../VoiceConversationScreen';
import { RealtimeVoiceSurface } from '../RealtimeVoiceSurface';
import { t } from '../../i18n';

const callbacks = () => ({
  onEnd: jest.fn(),
  onMute: jest.fn(),
  onResume: jest.fn(),
  onInterrupt: jest.fn(),
  onFinish: jest.fn(),
});

/** UI-only sessions never request audio; lifecycle actions remain explicit callbacks. */
test('realtime shows its actual model and does not offer manual finish', async () => {
  const actions = callbacks();
  await render(
    <VoiceConversationScreen
      visible
      phase="listening"
      status="듣고 있어요"
      manualFinish={false}
      pipeline="OpenAI selected-model API 음성 처리"
      {...actions}
    />,
  );
  expect(screen.getByText('실시간 음성 대화')).toBeTruthy();
  expect(screen.getByText('OpenAI selected-model API 음성 처리')).toBeTruthy();
  expect(screen.queryByTestId('voice-call-finish')).toBeNull();
  expect(actions.onMute).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('voice-call-mute'));
  await fireEvent.press(screen.getByTestId('voice-call-end'));
  expect(actions.onMute).toHaveBeenCalledTimes(1);
  expect(actions.onEnd).toHaveBeenCalledTimes(1);
});

test('Live call omits the pipeline row without replacing it with Apple copy', async () => {
  const action = jest.fn();
  await render(
    <RealtimeVoiceSurface
      visible
      state={{ phase: 'authorizing', identity: null }}
      status="연결 중"
      model="gpt-live-1.1"
      transcripts={[]}
      disabled={false}
      statusExternallyRendered={false}
      start={action}
      stop={action}
      mute={action}
      resume={action}
      onDismiss={action}
    />,
  );
  expect(screen.getByText('실시간 음성 대화')).toBeTruthy();
  expect(screen.getByText('연결 중')).toBeTruthy();
  expect(screen.queryByText(/API 음성 처리/)).toBeNull();
  expect(
    screen.queryByText(t('ragConversation.voice.localPipeline')),
  ).toBeNull();
  expect(screen.getByTestId('voice-call-end')).toBeTruthy();
  expect(action).not.toHaveBeenCalled();
});

test('local mode stays distinct and stopped state offers resume without listening', async () => {
  const actions = callbacks();
  const view = await render(
    <VoiceConversationScreen
      visible
      phase="listening"
      status="듣고 있어요"
      {...actions}
    />,
  );
  expect(screen.getByText('기기 음성 대화')).toBeTruthy();
  expect(
    screen.getByText(t('ragConversation.voice.localPipeline')),
  ).toBeTruthy();
  await fireEvent.press(screen.getByTestId('voice-call-finish'));
  expect(actions.onFinish).toHaveBeenCalledTimes(1);
  await view.rerender(
    <VoiceConversationScreen
      visible
      phase="stopped"
      status="듣고 있어요"
      {...actions}
    />,
  );
  expect(screen.queryByText('듣고 있어요')).toBeNull();
  expect(screen.queryByTestId('voice-call-mute')).toBeNull();
  await fireEvent.press(screen.getByTestId('voice-call-resume'));
  expect(actions.onResume).toHaveBeenCalledTimes(1);
});

test.each(['processing', 'speaking'] as const)(
  'does not expose a manual interrupt control while %s',
  async phase => {
    const actions = callbacks();
    await render(
      <VoiceConversationScreen
        visible
        phase={phase}
        status="진행 중"
        transcript={[{ id: 'synthetic', role: 'assistant', text: '합성 대화' }]}
        {...actions}
      />,
    );
    expect(screen.queryByTestId('voice-call-interrupt')).toBeNull();
    expect(screen.getByTestId('voice-transcript-scroll')).toBeTruthy();
    expect(screen.getByText('비서: 합성 대화')).toBeTruthy();
    expect(actions.onInterrupt).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId('voice-call-end'));
    expect(actions.onEnd).toHaveBeenCalledTimes(1);
  },
);

test('older local bridges retain an explicit interruption fallback', async () => {
  const actions = callbacks();
  await render(
    <VoiceConversationScreen
      visible
      phase="speaking"
      status="합성"
      manualInterrupt
      {...actions}
    />,
  );
  await fireEvent.press(screen.getByTestId('voice-call-interrupt'));
  expect(actions.onInterrupt).toHaveBeenCalledTimes(1);
});

/** Use reported viewport heights to exercise the real screen's layout budget at different text scales. */
test.each([
  {
    width: 951,
    height: 669,
    fontScale: 2,
    measured: 254,
    preferred: 272,
    gap: 2,
  },
  {
    width: 760,
    height: 520,
    fontScale: 1,
    measured: 146,
    preferred: 152,
    gap: 6,
  },
  {
    width: 466,
    height: 678,
    fontScale: 1.5,
    measured: 173,
    preferred: 212,
    gap: 0,
  },
  {
    width: 951,
    height: 760,
    fontScale: 1,
    measured: 152,
    preferred: 152,
    gap: 24,
  },
])(
  'the fixed Live viewport uses spare chrome spacing at $width × $height with font scale $fontScale',
  async ({ width, height, fontScale, measured, preferred, gap }) => {
    const window = Dimensions.get('window');
    const screenSize = Dimensions.get('screen');
    const dimensions = { width, height, fontScale, scale: 3 };
    await act(() => Dimensions.set({ window: dimensions, screen: dimensions }));
    try {
      const actions = callbacks();
      await render(
        <VoiceConversationScreen
          visible
          fixedLiveLayout
          manualFinish={false}
          pipeline={null}
          phase="listening"
          status="Synthetic listening"
          transcript={[
            { id: 'long', role: 'user', text: 'Synthetic transcript' },
          ]}
          {...actions}
        />,
      );
      const shell = screen.getByTestId('voice-call-screen');
      const viewport = screen.getByTestId('voice-transcript-viewport');
      const scroll = screen.getByTestId('voice-transcript-scroll');
      const initialGap = height < 680 || fontScale >= 1.5 ? 8 : 24;
      const measure = (value: number) =>
        fireEvent(scroll, 'layout', {
          nativeEvent: { layout: { x: 0, y: 0, width, height: value } },
        });

      expect(viewport).toHaveStyle({ height: preferred, flexShrink: 1 });
      expect(shell).toHaveStyle({ gap: initialGap });
      if (width === 951 && height === 669) {
        // Fabric may deliver the clipped child and first safe-area layout in the same batch.
        await act(() => {
          scroll.props.onLayout({
            nativeEvent: { layout: { width: 600, height: measured } },
          });
          shell.props.onLayout({
            nativeEvent: { layout: { width: 867, height: 633 } },
          });
        });
      } else {
        await measure(measured);
      }
      expect(shell).toHaveStyle({ gap });
      if (initialGap === 8) {
        expect(viewport.parent).toHaveStyle({ gap });
        // Replay the height after the three decorative boundaries yield space.
        await measure(Math.min(preferred, measured + 3 * (initialGap - gap)));
        expect(shell).toHaveStyle({ gap });
      }
      expect(screen.getByTestId('voice-transcript-scroll')).toBe(scroll);
      expect(
        StyleSheet.flatten(scroll.props.contentContainerStyle),
      ).toMatchObject({
        paddingVertical: 16,
      });
      await fireEvent.press(screen.getByTestId('voice-call-end'));
      expect(actions.onEnd).toHaveBeenCalledTimes(1);

      // A wider, taller layout is measured independently and restores its preferred spacing.
      const tall = { ...dimensions, width: 1000, height: 950, fontScale: 1 };
      await act(() => Dimensions.set({ window: tall, screen: tall }));
      expect(shell).toHaveStyle({ gap: 24 });
      expect(viewport).toHaveStyle({ height: 152 });
    } finally {
      await act(() => Dimensions.set({ window, screen: screenSize }));
    }
  },
);
