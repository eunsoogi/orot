import { NavigationContext } from '@react-navigation/native';
import { act, render, screen } from '@testing-library/react-native';
import { PixelRatio, Text } from 'react-native';
import { OverviewMetricTiles } from './OverviewMetricTiles';
import { installOverviewWidgetViewport } from './testSupport/installOverviewWidgetViewport';
import {
  choices,
  dragSurface,
  grid,
  layout,
  pointer,
  tile,
} from './testSupport/overviewWidgetGestureFixture';

const marker = () => screen.queryByTestId('overview-widget-insertion-slot');

// An open iPhone Duo in portrait has a 629 point grid. Its two columns snap to
// 307.67 and 307.33 points, so a card that makes room reports a new width.
test('a held card keeps its slot when another card changes column by one pixel', async () => {
  const pixel = 1 / 3;
  const ratio = jest.spyOn(PixelRatio, 'get').mockReturnValue(3);
  const viewport = installOverviewWidgetViewport(629);
  try {
    await render(
      <NavigationContext.Provider
        value={{ isFocused: () => true, addListener: () => () => {} } as never}
      >
        <OverviewMetricTiles
          compactDashboard
          choices={choices}
          renderTile={choice => <Text>{choice}</Text>}
        />
      </NavigationContext.Provider>,
    );
    await layout(grid(), 629, 360);
    for (const choice of choices)
      await layout(tile(choice), 307 + pixel * 2, 100);
    await act(async () => dragSurface('steps').begin(pointer(400, 50)));
    expect(marker()).toBeVisible();

    await act(async () => dragSurface('steps').change(pointer(100, 50)));
    await viewport.tick();
    await layout(tile('sleep'), 307 + pixel, 100);
    expect(marker()).toHaveStyle({ start: 0, top: 0 });

    // A card whose content really grew still ends the drag.
    await layout(tile('sleep'), 307 + pixel, 112);
    expect(marker()).toBeNull();
  } finally {
    viewport.restore();
    ratio.mockRestore();
  }
});
