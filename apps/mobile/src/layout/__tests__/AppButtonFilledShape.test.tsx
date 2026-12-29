import { fireEvent, render } from '@testing-library/react-native';
import { StyleSheet, type ViewStyle } from 'react-native';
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
    borderRadius: 22,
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
      borderRadius: 24,
      minHeight: 48,
      minWidth: 44,
    });
    if (variant !== 'primary') expect(button).toHaveStyle({ borderWidth });
  },
);

/** This is the circular rounded-rectangle geometry, not native text measurement.
 * Treat the whole content rectangle as ink: its far corner is a conservative
 * lower bound on clearance for the label and the adjacent progress mark.
 */
function contentClearance(style: ViewStyle, width: number, height: number) {
  const stroke = Number(style.borderWidth ?? 0);
  const radius =
    Math.min(Number(style.borderRadius), width / 2, height / 2) - stroke;
  const x = Number(style.paddingHorizontal);
  const y = Number(style.paddingVertical);
  return Math.min(
    x,
    y,
    radius - Math.hypot(Math.max(0, radius - x), Math.max(0, radius - y)),
  );
}

it.each(filledVariants)(
  'keeps a four-point fill border around the content of a tall %s button',
  async variant => {
    for (const size of ['regular', 'compact'] as const) {
      for (const busy of [false, true]) {
        const title = '건강 앱에서 확인한 기록을 다시 동기화';
        const view = await render(
          <AppButton
            busy={busy}
            size={size}
            testID="action"
            title={title}
            variant={variant}
          />,
        );
        const button = view.getByRole('button', { name: title });
        const style = StyleSheet.flatten(button.props.style) as ViewStyle;
        const baseHeight = size === 'regular' ? 48 : 44;
        // A standard one-line button is still a capsule at either hit size.
        expect(Math.min(Number(style.borderRadius), baseHeight / 2)).toBe(
          baseHeight / 2,
        );
        expect(style.minHeight).toBe(baseHeight);
        expect(style.minWidth).toBe(44);
        expect(style.paddingHorizontal).toBe(size === 'regular' ? 16 : 12);
        expect(style.paddingVertical).toBe(size === 'regular' ? 12 : 8);
        const label = view.getByText(title);
        expect(label.props.allowFontScaling).toBe(true);
        expect(label.props.numberOfLines).toBeUndefined();
        expect(label).toHaveStyle({ fontSize: 16, lineHeight: 22 });
        if (busy) {
          expect(
            view.getByTestId('action-progress', {
              includeHiddenElements: true,
            }),
          ).toBeTruthy();
        }
        // The reported two-line height and taller synthetic three-line
        // geometry bracket narrow single-device and folded layouts.
        for (const width of [320, 466]) {
          for (const height of [181, 260]) {
            expect(
              contentClearance(style, width, height),
            ).toBeGreaterThanOrEqual(4);
          }
        }
        await view.unmount();
      }
    }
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
    borderRadius: 17,
    paddingHorizontal: 8,
    paddingVertical: 8,
  });
  expect(
    contentClearance(
      StyleSheet.flatten(
        view.getByRole('button', { name: 'Custom text' }).props.style,
      ),
      240,
      181,
    ),
  ).toBeGreaterThanOrEqual(4);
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
    borderRadius: 24,
    paddingHorizontal: 12,
    paddingVertical: 8,
  });
  expect(
    contentClearance(
      StyleSheet.flatten(
        view.getByRole('button', { name: 'Custom list' }).props.style,
      ),
      240,
      181,
    ),
  ).toBeGreaterThanOrEqual(4);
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
