import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Dimensions, StyleSheet } from 'react-native';
import { appColors } from '../../layout/appColors';
import { resolveNavigationOcclusion } from '../../navigation/navigationLayout';
import { NavigationOcclusionContext } from '../../navigation/useNavigationContentInset';
import { ConversationComposer } from '../ConversationComposer';
import { OverviewComposerOmitsFooter } from '../ConversationOverviewContent';
import { FloatingComposerSurface } from '../FloatingComposerSurface';
import { getRagConversationCopy } from '../copy';

// Jest's host-only file access; the app's TS target has no Node types.
declare const __dirname: string;
const { readFileSync } = require('node:fs') as {
  readFileSync(path: string, encoding: 'utf8'): string;
};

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
  // The largest text size wraps to more lines, none is cut, and the material grows with it.
  expect(notice().props.numberOfLines).toBeUndefined();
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
  expect(
    screen.getByTestId('conversation-notice-material', hidden).props
      .taperedMaterialHeight,
  ).toBeLessThan(
    StyleSheet.flatten(screen.getByTestId('rag-conversation-input').props.style)
      .minHeight as number,
  );
});

// The keyboard and a Duo side rail only change what the composer keeps clear below the notice.
test.each([
  ['keyboard open', 'bottom', 0, 0],
  ['keyboard closed', 'bottom', 34, 86],
  ['Duo side rail', 'right', 34, null],
] as const)(
  'the material reaches the bottom edge: %s',
  async (_name, placement, bottom, measuredBottomActionOcclusion) => {
    const occlusion = resolveNavigationOcclusion({
      placement,
      reservedRightWidth: placement === 'right' ? 80 : 0,
      systemBottomInset: bottom,
      systemInsets: { top: 0, right: 0, bottom, left: 0 },
      measuredBottomActionOcclusion,
    });
    await render(
      <NavigationOcclusionContext.Provider value={occlusion}>
        {scene()}
      </NavigationOcclusionContext.Provider>,
    );
    await measureNotice(18);
    expect(bottomInset()).toBe((measuredBottomActionOcclusion ?? 0) + gap);
    expect(height()).toBe(reach + gap + 18 + bottomInset());
  },
);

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

test('the composer material forwards the upward taper to the native view', () => {
  const source = readFileSync(
    `${__dirname}/../../../ios/Navigation/NavigationGlassViewManager.m`,
    'utf8',
  );
  const manager = source.match(
    /@interface\s+RCT_EXTERN_MODULE\s*\(\s*ComposerGlassViewManager\s*,\s*RCTViewManager\s*\)([\s\S]*?)@end/,
  )?.[1];
  expect(manager).toMatch(
    /^\s*RCT_EXPORT_VIEW_PROPERTY\(tapersUpward,\s*BOOL\)\s*$/m,
  );
});
