import { fireEvent, render, screen } from '@testing-library/react-native';
import { Platform, StyleSheet, UIManager } from 'react-native';
import { appColors } from '../../layout/appColors';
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

test('a dismissible floating error bubble preserves alert semantics alongside an accessible close control', async () => {
  const onDismiss = jest.fn();
  await render(
    <OverviewFloatingProfileReply
      text="Synthetic floating error"
      error
      onDismiss={onDismiss}
    />,
  );
  const alert = screen.getByTestId('rag-conversation-error');
  expect(alert.props.accessibilityRole).toBe('alert');
  expect(alert.props.accessible).not.toBe(false);
  const dismiss = screen.getByTestId('overview-floating-error-dismiss');
  expect(dismiss.props.accessibilityRole).toBe('button');
  await fireEvent.press(dismiss);
  expect(onDismiss).toHaveBeenCalledTimes(1);
});
