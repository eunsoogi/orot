import { fireEvent, render } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { AppButton } from '../AppButton';
import { appColors } from '../appColors';
import { appRadii } from '../appRadii';

it('rounds a filled primary action without changing its long frame or busy behavior', async () => {
  const onPress = jest.fn();
  const frame = { width: 260, height: 60, borderRadius: appRadii.control };
  const screen = await render(
    <AppButton
      busy
      color={appColors.primary}
      onPress={onPress}
      size="compact"
      style={frame}
      testID="continue"
      title="Continue with the current settings"
    />,
  );
  const button = screen.getByRole('button', {
    name: 'Continue with the current settings',
  });
  expect(button).toHaveStyle({
    ...frame,
    borderRadius: appRadii.full,
    backgroundColor: appColors.primary,
    minHeight: 44,
    minWidth: 44,
  });
  expect(button.props.accessibilityState).toMatchObject({
    busy: true,
    disabled: true,
  });
  expect(
    screen.getByTestId('continue-progress', { includeHiddenElements: true }),
  ).toBeTruthy();
  await fireEvent.press(button);
  expect(onPress).not.toHaveBeenCalled();
});

const filledVariants = [
  ['primary', appColors.primaryAction, 0],
  ['secondary', appColors.surface, 0],
  ['neutral', appColors.surface, 0],
  ['destructive', appColors.dangerSurface, 1],
] as const;

it.each(filledVariants)(
  'rounds the %s fill and preserves its existing surface and stroke',
  async (variant, backgroundColor, borderWidth) => {
    const view = await render(<AppButton title="Action" variant={variant} />);
    const button = view.getByRole('button', { name: 'Action' });
    expect(button).toHaveStyle({
      backgroundColor,
      borderRadius: appRadii.full,
      minHeight: 48,
      minWidth: 44,
    });
    if (variant !== 'primary') expect(button).toHaveStyle({ borderWidth });
  },
);

it.each(['text', 'list', 'cancel'] as const)(
  'does not round the transparent %s treatment',
  async variant => {
    const view = await render(<AppButton title="Action" variant={variant} />);
    expect(view.getByRole('button', { name: 'Action' })).toHaveStyle({
      backgroundColor: 'transparent',
      borderRadius: appRadii.control,
      minHeight: 48,
      minWidth: 44,
    });
  },
);

it('adopts the final painted surface of transparent variants without changing their frames', async () => {
  const styles = StyleSheet.create({
    outer: { width: 240, height: 56, backgroundColor: 'transparent' },
    painted: { backgroundColor: appColors.surface },
  });
  const view = await render(
    <AppButton
      title="Custom text"
      variant="text"
      style={[styles.outer, [false, styles.painted], null]}
    />,
  );
  expect(view.getByRole('button', { name: 'Custom text' })).toHaveStyle({
    width: 240,
    height: 56,
    backgroundColor: appColors.surface,
    borderRadius: appRadii.full,
  });
  await view.rerender(
    <AppButton
      title="Custom list"
      variant="list"
      style={styles.outer}
      color={appColors.primaryAction}
    />,
  );
  expect(view.getByRole('button', { name: 'Custom list' })).toHaveStyle({
    width: 240,
    height: 56,
    backgroundColor: appColors.primaryAction,
    borderRadius: appRadii.full,
  });
});

it('keeps original caller radius when the final background is removed', async () => {
  const painted = {
    width: 230,
    height: 58,
    borderRadius: appRadii.lg,
    backgroundColor: appColors.surface,
  };
  const view = await render(
    <AppButton
      title="No fill"
      style={[painted, { backgroundColor: 'transparent' }]}
    />,
  );
  const button = () => view.getByRole('button', { name: 'No fill' });
  const outline = {
    width: 230,
    height: 58,
    borderRadius: appRadii.lg,
    backgroundColor: 'transparent',
  };
  expect(button()).toHaveStyle(outline);
  await view.rerender(
    <AppButton title="No fill" style={painted} color="transparent" />,
  );
  expect(button()).toHaveStyle(outline);
  await view.rerender(
    <AppButton
      title="No fill"
      style={[painted, { backgroundColor: undefined }]}
    />,
  );
  expect(button()).toHaveStyle({
    width: 230,
    height: 58,
    borderRadius: appRadii.lg,
    backgroundColor: undefined,
  });
});
