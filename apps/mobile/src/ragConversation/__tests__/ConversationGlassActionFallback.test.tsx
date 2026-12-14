import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { ComposerGlassBackground } from '../ComposerGlassBackground';
import { ConversationGlassAction } from '../ConversationGlassAction';
import { OverviewComposerOmitsFooter } from '../ConversationOverviewContent';

jest.mock('react-native', () => {
  const React = require('react');
  const ReactNative = jest.requireActual('react-native');
  const NativeSymbol = (props: Record<string, unknown>) =>
    React.createElement(ReactNative.View, {
      ...props,
      testID: 'native-app-symbol',
    });
  const mockedReactNative = Object.create(ReactNative);
  // Select the fallback branch so the test observes the non-iOS composer control.
  Object.defineProperty(mockedReactNative, 'Platform', {
    value: { ...ReactNative.Platform, OS: 'android' },
  });
  Object.defineProperty(mockedReactNative, 'requireNativeComponent', {
    value: () => NativeSymbol,
  });
  return mockedReactNative;
});

test('uses an opaque passive surface when native Glass is unavailable', async () => {
  await render(
    <ComposerGlassBackground testID="rag-conversation-composer-glass" />,
  );
  const surface = screen.getByTestId('rag-conversation-composer-glass');
  expect(surface.props.pointerEvents).toBe('none');
  expect(StyleSheet.flatten(surface.props.style)).toMatchObject({
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: appColors.surface,
  });
  expect(StyleSheet.flatten(surface.props.style).backgroundColor).not.toBe(
    'transparent',
  );
});

test('uses the shared compact icon size and preserves fallback action states', async () => {
  const onPress = jest.fn();
  const view = await render(
    <ConversationGlassAction
      busy={false}
      disabled={false}
      label="Send"
      onPress={onPress}
    />,
  );
  let action = screen.getByTestId('rag-conversation-send');
  let symbol = screen.getByTestId('native-app-symbol', {
    includeHiddenElements: true,
  });
  expect(symbol.props.pointSize).toBe(18);
  expect(StyleSheet.flatten(symbol.props.style)).toMatchObject({
    width: 18,
    height: 18,
  });
  expect(StyleSheet.flatten(action.props.style)).toMatchObject({
    minWidth: 44,
    minHeight: 44,
  });
  expect(action.props.accessibilityState).toMatchObject({
    busy: false,
    disabled: false,
  });
  await fireEvent.press(action);
  expect(onPress).toHaveBeenCalledTimes(1);

  await view.rerender(
    <ConversationGlassAction
      busy
      disabled={false}
      label="Cancel"
      onPress={onPress}
    />,
  );
  action = screen.getByTestId('rag-conversation-cancel');
  symbol = screen.getByTestId('native-app-symbol', {
    includeHiddenElements: true,
  });
  expect(symbol.props.pointSize).toBe(18);
  expect(action.props.accessibilityState).toMatchObject({
    busy: true,
    disabled: false,
  });
  await fireEvent.press(action);
  expect(onPress).toHaveBeenCalledTimes(2);

  await view.rerender(
    <ConversationGlassAction
      busy={false}
      disabled
      label="Send"
      onPress={onPress}
    />,
  );
  action = screen.getByTestId('rag-conversation-send');
  expect(action.props.accessibilityState.disabled).toBe(true);
  await fireEvent.press(action);
  expect(onPress).toHaveBeenCalledTimes(2);
});

test('shares the Overview circle between Send and Stop inside the full-size control', async () => {
  const activate = jest.fn();
  const action = (busy: boolean, disabled: boolean) => (
    <OverviewComposerOmitsFooter.Provider value={true}>
      <ConversationGlassAction
        busy={busy}
        disabled={disabled}
        label={busy ? 'Stop' : 'Send'}
        onPress={activate}
      />
    </OverviewComposerOmitsFooter.Provider>
  );
  const view = await render(action(false, false));
  const glyph = () =>
    screen.getByTestId('native-app-symbol', { includeHiddenElements: true });
  const send = screen.getByRole('button', { name: 'Send' });
  expect(StyleSheet.flatten(send.props.style)).toMatchObject({
    minWidth: 44,
    minHeight: 44,
  });
  expect(glyph().props.tintColor).toBe(appColors.onPrimary);
  const sendBacking = StyleSheet.flatten(glyph().parent?.props.style);
  expect(sendBacking).toMatchObject({
    backgroundColor: appColors.primaryAction,
    width: 32,
    height: 32,
    borderRadius: 16,
  });
  await fireEvent.press(send);
  expect(activate).toHaveBeenCalledTimes(1);

  await view.rerender(action(false, true));
  const disabled = screen.getByRole('button', { name: 'Send', disabled: true });
  await fireEvent.press(disabled);
  expect(activate).toHaveBeenCalledTimes(1);

  await view.rerender(action(true, false));
  const stop = screen.getByRole('button', { name: 'Stop', busy: true });
  expect(glyph().props.tintColor).toBe(appColors.onPrimary);
  expect(glyph().props.pointSize).toBe(18);
  expect(StyleSheet.flatten(glyph().parent?.props.style)).toEqual(sendBacking);
  expect(StyleSheet.flatten(stop.props.style).backgroundColor).toBe(
    'transparent',
  );
  await fireEvent.press(stop);
  expect(activate).toHaveBeenCalledTimes(2);
});
