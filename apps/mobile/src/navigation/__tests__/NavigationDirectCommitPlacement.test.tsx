import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { NavigationGlassSurface } from '../NavigationGlassSurface';
import { NavigationActionBarPresentation } from '../NavigationActionBarPresentation';
import {
  NavigationRootLayoutContext,
  type RightNavigationRootLayout,
} from '../navigationRootLayout';
import type { NavigationRouteAction } from '../useNavigationPrimaryAction';

const save = jest.fn();
const pageActions: readonly NavigationRouteAction[] = [
  {
    id: 'confirm-provider',
    label: 'Save test model',
    testID: 'provider-selection-confirm',
    accessibilityLabel: 'Save test model',
    systemImageName: 'checkmark',
    navigationPriority: 'primary',
    directCommit: { kind: 'save' },
    onPress: save,
  },
  {
    id: 'cancel-provider',
    label: 'Cancel test model',
    testID: 'provider-selection-cancel',
    accessibilityLabel: 'Cancel test model',
    systemImageName: 'xmark',
    directCommit: { kind: 'cancel' },
    onPress: () => {},
  },
];
const rail: RightNavigationRootLayout = {
  placement: 'right',
  reservedRightWidth: 60,
  contentWidth: 940,
  windowHeight: 900,
  railTopInset: 20,
  railBottomInset: 20,
  railRightInset: 12,
  systemBottomInset: 30,
};

function tree(
  k: {
    rail?: RightNavigationRootLayout;
    keyboard?: number;
    width?: number;
    disabled?: boolean;
  } = {},
) {
  const shared = (
    <NavigationActionBarPresentation
      actions={[
        {
          id: 'back',
          label: 'Back',
          accessibilityLabel: 'Back',
          testID: 'navigation-back',
        },
      ]}
      bottomActions={null}
      isDarkAppearance={false}
      keyboardHeight={k.keyboard ?? 0}
      keyboardVisible={Boolean(k.keyboard)}
      onAction={() => {}}
      reclaimRootTabInset={false}
      safeAreaHandledByParent
      pageActions={pageActions}
      pageActionsDisabled={k.disabled}
      availableWidthOverride={k.width}
      surface={NavigationGlassSurface}
    />
  );
  return k.rail ? (
    <NavigationRootLayoutContext.Provider value={k.rail}>
      {shared}
    </NavigationRootLayoutContext.Provider>
  ) : (
    shared
  );
}

function expectFallbackChrome(side?: 'left' | 'right') {
  const footer = screen.getByTestId('feature-model-commit');
  const edge = StyleSheet.flatten(footer.props.style);
  expect(edge.backgroundColor).toBeUndefined();
  if (side === 'left') {
    expect(edge.marginLeft).toBeGreaterThan(0);
    expect(edge.marginRight).toBeUndefined();
  } else if (side === 'right') {
    expect(edge.marginRight).toBeGreaterThan(0);
    expect(edge.marginLeft).toBeUndefined();
  }
  for (const [key, glyph, label, primary] of [
    ['confirm', 'checkmark', 'Save test model', true],
    ['cancel', 'xmark', 'Cancel test model', false],
  ] as const) {
    const button = screen.getByTestId(`provider-selection-${key}`);
    expect(button).toHaveProp('accessibilityLabel', label);
    expect(button).toHaveProp('symbolName', glyph);
    expect(button).toHaveProp(
      'navigationAction',
      expect.objectContaining({ primary, destructive: false }),
    );
    expect(StyleSheet.flatten(button.props.style)).toEqual(
      expect.objectContaining({ width: 44, height: 44 }),
    );
    expect(
      StyleSheet.flatten(button.props.style).backgroundColor,
    ).toBeUndefined();
  }
}

function assertOne(native: boolean) {
  expect(screen.getAllByTestId('provider-selection-confirm')).toHaveLength(1);
  expect(Boolean(screen.queryByTestId('feature-model-commit'))).toBe(!native);
}

test.each(['left', 'right'] as const)(
  'uses the admitted %s Duo rail',
  async side => {
    await render(tree({ rail: { ...rail, railSide: side } }));
    assertOne(true);
    expect(
      screen.getByTestId('navigation-page-action-surface').props.layoutMode,
    ).toBe(side);
  },
);

test('transfers from unmeasured compact to the verified native checkmark without a second button', async () => {
  const signal = globalThis as typeof globalThis & {
    __OROT_TEST_PAGE_METRICS__?: null;
  };
  signal.__OROT_TEST_PAGE_METRICS__ = null;
  try {
    await render(tree({ width: 390 }));
    assertOne(false);
    expectFallbackChrome();
    for (let i = 0; i < 2; i++) {
      const dock = screen.getByTestId('navigation-bar-native-surface', {
        includeHiddenElements: true,
      });
      await act(async () =>
        dock.props.onPageMetrics({
          nativeEvent: {
            revision: dock.props.pageMetricsRequest.revision,
            width: 390,
            widths: [48, 88, 88, 44],
            heights: [48, 48, 48, 48],
          },
        }),
      );
    }
    assertOne(true);
    expect(screen.getByTestId('navigation-bottom-single-row')).toBeVisible();
  } finally {
    delete signal.__OROT_TEST_PAGE_METRICS__;
  }
});

test.each(['left', 'right'] as const)(
  'uses shared chrome while keyboard occludes the admitted %s Duo rail',
  async side => {
    const split = { ...rail, railSide: side };
    save.mockClear();
    const view = await render(tree({ rail: split }));
    assertOne(true);
    await view.rerender(tree({ rail: split, keyboard: 857, disabled: true }));
    assertOne(false);
    expectFallbackChrome(side);
    expect(screen.getByTestId('provider-selection-confirm')).toBeDisabled();
    await fireEvent.press(screen.getByTestId('provider-selection-confirm'));
    expect(save).not.toHaveBeenCalled();
    await view.rerender(tree({ rail: split, keyboard: 857 }));
    assertOne(false);
    await fireEvent.press(screen.getByTestId('provider-selection-confirm'));
    expect(save).toHaveBeenCalledTimes(1);
    await view.rerender(tree({ rail: split }));
    assertOne(true);
  },
);
