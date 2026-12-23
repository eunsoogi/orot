import { fireEvent, screen, within } from '@testing-library/react-native';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';
import { leftSplitGeometry } from '../../navigation/testSupport/navigationSplitGeometry';

/** Replay both public window fixtures inside the active sheet, not its parent route. */
export async function expectPickerRailPlacement(sheet: string, dock: string) {
  const pick = within(screen.getByTestId(sheet));
  // No measured title/body clearance yet: the original compact direct dock
  // stays outside the body. Do not invent a top strip to place the action.
  expect(pick.queryByTestId(dock + '-top-lane')).toBeNull();
  const compact = pick.getByTestId(dock);
  expect(compact).toHaveProp('layoutMode', 'bottom');
  for (const action of compact.props.actions) {
    expect(within(compact).getByTestId(action.testID)).toBeVisible();
    expect(pick.getAllByTestId(action.testID)).toHaveLength(1);
  }
  for (const [side, geometry] of [
    ['left', leftSplitGeometry],
    ['right', openGeometry],
  ] as const) {
    const { width, height } = geometry.windowBounds;
    await fireEvent(
      pick.getByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      }),
      'geometryChange',
      {
        nativeEvent: {
          ...geometry,
          viewportBounds: geometry.windowBounds,
          navigationSide: side,
          navigationFrame: {
            x: side === 'left' ? 0 : width - 66,
            y: 64,
            width: 48,
            height: height - 128,
          },
        },
      },
    );
    expect(pick.getByTestId(dock)).toHaveProp('layoutMode', side);
    expect(pick.queryByTestId(dock + '-top-lane')).toBeNull();
  }
}
