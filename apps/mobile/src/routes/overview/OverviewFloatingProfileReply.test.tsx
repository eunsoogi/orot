import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet, UIManager, View } from 'react-native';
import { t } from '../../i18n';
import { appColors } from '../../layout/appColors';
import { layoutScreen } from '../../layout/testSupport/measuredLayout';
import { OverviewFloatingProfileReply } from './OverviewFloatingProfileReply';

test.each([false, undefined])(
  'an iOS build with absent native manager capability (%s) retains the neutral readable bubble',
  async present => {
    const platform = Platform.OS;
    const key = 'hasViewManagerConfig';
    const registry = Object.getOwnPropertyDescriptor(UIManager, key);
    const hasManager =
      present === undefined ? undefined : jest.fn(() => present);
    try {
      Platform.OS = 'ios';
      Object.defineProperty(UIManager, key, {
        configurable: true,
        value: hasManager,
      });
      await render(
        <OverviewFloatingProfileReply
          text="Complete fallback reply"
          floatingMaterial
        />,
      );
      const options = { includeHiddenElements: true };
      if (hasManager)
        expect(hasManager).toHaveBeenCalledWith('OverviewReplyGlassView');
      expect(
        screen.queryByTestId('overview-assistant-reply-glass', options),
      ).toBeNull();
      expect(
        screen.getByTestId('overview-assistant-reply-tail', options).children,
      ).not.toHaveLength(0);
      expect(screen.getByTestId('conversation-message-body')).toHaveStyle({
        backgroundColor: appColors.surface,
        borderColor: appColors.border,
      });
      const shell = screen.getByTestId('overview-assistant-reply-bubble');
      expect(StyleSheet.flatten(shell.props.style)).not.toHaveProperty(
        'shadowOpacity',
      );
      const reply = screen.getByTestId('overview-assistant-reply');
      expect(reply).toHaveTextContent('Complete fallback reply');
      expect(reply.props.numberOfLines).toBeUndefined();
    } finally {
      Platform.OS = platform;
      if (registry) Object.defineProperty(UIManager, key, registry);
      else Reflect.deleteProperty(UIManager, key);
    }
  },
);

test('a floating error shows its reason, reads it aloud and goes away on a tap', async () => {
  const onDismiss = jest.fn();
  await render(
    <OverviewFloatingProfileReply
      text="Synthetic floating error"
      error
      onDismiss={onDismiss}
    />,
  );
  expect(screen.getByText('Synthetic floating error')).toBeVisible();
  const bubble = screen.getByRole('button', {
    name: 'Synthetic floating error',
  });
  expect(bubble.props.accessibilityHint).toBe(
    t('ragConversation.dismissFloatingReply'),
  );
  await fireEvent.press(bubble);
  expect(onDismiss).toHaveBeenCalledTimes(1);
});

test.each([320, 393, 744])(
  'a failure text has room in the bubble of a window %s wide',
  async width => {
    const text = '답변을 만들지 못했어요. 잠시 후 다시 시도해 주세요.';
    await render(
      // As under the avatar: the bubble takes only the width that it needs.
      <View style={{ alignItems: 'center' }}>
        <OverviewFloatingProfileReply text={text} error onDismiss={jest.fn()} />
      </View>,
    );
    const drawn = layoutScreen({ width, height: 852, fontScale: 1 }).find(
      node => node.text === text,
    )!;
    expect(drawn.width).toBeGreaterThan(200);
  },
);
