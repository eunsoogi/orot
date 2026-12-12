import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { HealthKitImportScreen } from '../../healthkit/unifiedImport/HealthKitImportScreen';
import { unifiedHealthImportCopy } from '../../healthkit/unifiedImport/copy';
import { NavigationContentFrameContext } from '../../navigation/navigationContentFrame';
import type { NavigationContentFrame } from '../../navigation/navigationContentFrame';
import { NavigationOcclusionContext } from '../../navigation/useNavigationContentInset';
import { resolveNavigationOcclusion } from '../../navigation/navigationLayout';

const outer = { x: 0, y: 0, width: 466, height: 678 };
const right = {
  side: 'right',
  windowFrame: outer,
  viewportFrame: outer,
  availableContentFrame: { ...outer, width: 382 },
  navigationFrame: null,
  reservedRegions: [],
} satisfies NavigationContentFrame;
const bottom = {
  ...right,
  side: 'bottom',
  availableContentFrame: outer,
} satisfies NavigationContentFrame;
const occlusion = resolveNavigationOcclusion({
  placement: 'right',
  reservedRightWidth: 84,
  systemBottomInset: 34,
  measuredBottomActionOcclusion: 40,
  systemInsets: { top: 0, right: 0, bottom: 34, left: 0 },
});
const page = (child: ReactNode, frame: NavigationContentFrame = right) => (
  <NavigationContentFrameContext.Provider value={frame}>
    <NavigationOcclusionContext.Provider value={occlusion}>
      {child}
    </NavigationOcclusionContext.Provider>
  </NavigationContentFrameContext.Provider>
);

function expectRailScroll(id: string) {
  const scroll = screen.getByTestId(id);
  expect(StyleSheet.flatten(scroll.props.style)?.marginRight).toBe(-84);
  expect(StyleSheet.flatten(scroll.props.contentContainerStyle)).toMatchObject({
    paddingRight: 108,
    paddingBottom: 56,
  });
  expect(scroll.props.scrollIndicatorInsets).toMatchObject({
    right: 0,
    bottom: 40,
  });
}

test('whole import route extends only its own edge while source selection and Back survive reflow', async () => {
  const onBack = jest.fn();
  const start = jest.fn();
  const screenContent = (
    <HealthKitImportScreen
      copy={unifiedHealthImportCopy}
      coordinator={{ start }}
      onBack={onBack}
    />
  );
  const rendered = await render(page(screenContent));
  const scroll = screen.getByTestId('unified-import-scroll');
  expectRailScroll('unified-import-scroll');
  await fireEvent.press(screen.getByTestId('unified-import-toggle-heartRate'));
  await rendered.rerender(page(screenContent, bottom));
  expect(screen.getByTestId('unified-import-scroll')).toBe(scroll);
  expect(StyleSheet.flatten(scroll.props.style)?.marginRight).toBeUndefined();
  expect(
    screen.getByTestId('unified-import-toggle-heartRate').props
      .accessibilityState.checked,
  ).toBe(true);
  await fireEvent.press(screen.getByTestId('healthkit-unified-import-back'));
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(start).not.toHaveBeenCalled();
});
