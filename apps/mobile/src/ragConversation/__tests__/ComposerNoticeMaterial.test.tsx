import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { ConversationComposer } from '../ConversationComposer';
import { OverviewComposerOmitsFooter } from '../ConversationOverviewContent';
import { FloatingComposerSurface } from '../FloatingComposerSurface';
import { getRagConversationCopy } from '../copy';

const hidden = { includeHiddenElements: true };
const notice = () => screen.getByText(getRagConversationCopy().disclaimer);
const frame = () =>
  screen.queryByTestId('conversation-notice-material-frame', hidden);
const height = () => StyleSheet.flatten(frame()?.props.style)?.height;
const bottomInset = () =>
  StyleSheet.flatten(
    screen.getByTestId('rag-conversation-composer').props.style,
  ).paddingBottom as number;
const measureNotice = (value: number) =>
  fireEvent(notice(), 'layout', {
    nativeEvent: { layout: { x: 20, y: 64, width: 362, height: value } },
  });
const scene = (compact = false, overview = false) => (
  <OverviewComposerOmitsFooter.Provider value={overview}>
    <FloatingComposerSurface
      composer={
        <ConversationComposer
          compact={compact}
          value=""
          busy={false}
          onChangeText={jest.fn()}
          onSend={jest.fn()}
          onCancel={jest.fn()}
        />
      }
    >
      {null}
    </FloatingComposerSurface>
  </OverviewComposerOmitsFooter.Provider>
);
// The host check of the native sources proves what this material does to the
// messages behind it; here, that it lies behind every line of the notice.
const gap = 4;
const reach = 32;

test('messages scrolled behind the notice pass under the material, on every line of it', async () => {
  await render(scene());
  await measureNotice(18);
  expect(height()).toBe(reach + gap + 18 + bottomInset());
  expect(frame()).toHaveStyle({
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
  });
  expect(frame()?.props).toMatchObject({
    pointerEvents: 'none',
    accessibilityElementsHidden: true,
    importantForAccessibility: 'no-hide-descendants',
  });
  expect(
    screen.getByTestId('conversation-notice-material', hidden).props,
  ).toMatchObject({
    taperedMaterialHeight: reach,
    solidTaperBottomInset: reach,
    tapersUpward: true,
    canvasColor: appColors.background,
  });
  // The largest text size wraps to more lines, and the material grows with it.
  await measureNotice(112);
  expect(height()).toBe(reach + gap + 112 + bottomInset());
});

test('the material is painted before the field and the notice, and covers the pane beside their column', async () => {
  await render(scene());
  await measureNotice(18);
  const overlay = screen.getByTestId('conversation-floating-composer-overlay');
  const [first, second] = overlay.children;
  expect(first).toBe(frame());
  expect(second).toBe(
    screen.getByTestId('conversation-composer-content-column'),
  );
  expect(second).toContainElement(notice());
  // The fade ends inside the smallest field, so it never rises above the composer.
  expect(reach).toBeLessThan(44);
});

test('the notice text and its own style stay without a plate', async () => {
  await render(scene());
  const style = StyleSheet.flatten(notice().props.style);
  expect(style.backgroundColor).toBeUndefined();
  expect(style.color).toBe(appColors.text);
  expect(notice().props.numberOfLines).toBeUndefined();
});

test('no material without a notice, and the same one after the notice returns', async () => {
  const view = await render(scene());
  await measureNotice(18);
  await view.rerender(scene(true));
  expect(frame()).toBeNull();
  await view.rerender(scene(false, true));
  expect(frame()).toBeNull();
  await view.rerender(scene());
  await measureNotice(18);
  expect(height()).toBe(reach + gap + 18 + bottomInset());
});

test('a resize alone keeps the material', async () => {
  const window = Dimensions.get('window');
  await render(scene());
  await measureNotice(18);
  const before = frame();
  await act(() =>
    Dimensions.set({ window: { ...window, width: 800, height: 400 } }),
  );
  expect(frame()).toBe(before);
  await act(() => Dimensions.set({ window }));
});
