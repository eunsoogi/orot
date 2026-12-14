import { fireEvent, render, screen } from '@testing-library/react-native';
import * as selectors from '../../layout/SectionGlassSelector';
import { StyleSheet } from 'react-native';
import { NavigationContentFrameContext } from '../../navigation/navigationContentFrame';
import { pageHeadingHorizontalInset } from '../../layout/pageHeadingPresentation';
import { HealthRecordsDetailScreen } from '../HealthRecordsDetailScreen';
import { HealthRecordsCategoryFilter } from '../HealthRecordsCategoryFilter';
import type { HealthRecordPeriod } from '../healthRecordsLibraryModel';

const periods = ['month', 'three_months', 'six_months', 'year', 'all'] as const;
const labels = ['1개월', '3개월', '6개월', '1년', '전체'];

test.each([320, 900])(
  'keeps workout periods clear of the rail at width %i',
  async width => {
    const rail = 84;
    const windowFrame = { x: 0, y: 0, width, height: 678 };
    const panel = width - rail;
    const frame = {
      side: 'right' as const,
      windowFrame,
      viewportFrame: windowFrame,
      availableContentFrame: { ...windowFrame, width: panel },
      reservedRegions: [],
      navigationFrame: { x: panel + 24, y: 174, width: 48, height: 270 },
    };
    const load = jest.fn(async () => ({ records: [], nextCursor: null }));
    const change = jest.fn();
    const detail = (period: HealthRecordPeriod) => (
      <NavigationContentFrameContext.Provider value={frame}>
        <HealthRecordsDetailScreen
          loadObservations={load}
          onBack={jest.fn()}
          onSelectionChange={change}
          selection={{ category: 'workouts', period }}
        />
      </NavigationContentFrameContext.Provider>
    );
    const view = await render(detail('month'));
    const measure = (lane: number) =>
      fireEvent(
        screen.getByTestId('health-records-detail-scroll-lane'),
        'layout',
        { nativeEvent: { layout: { width: lane } } },
      );
    await measure(panel);
    const menu = screen.getByTestId('health-record-period-filter');
    expect(menu.props.horizontal).toBe(true);
    expect(StyleSheet.flatten(menu.parent?.props.style).marginRight).toBe(
      -(rail + pageHeadingHorizontalInset),
    );
    expect(
      StyleSheet.flatten(menu.props.contentContainerStyle).paddingRight,
    ).toBe(rail + pageHeadingHorizontalInset);
    const shield = () =>
      screen.queryByTestId('navigation-edge-menu-touch-clearance', {
        includeHiddenElements: true,
      });
    expect(shield()).toHaveStyle({ width: rail, right: 0 });
    expect(menu.parent?.parent?.props.accessibilityRole).toBe('radiogroup');
    const radios = screen.getAllByRole('radio');
    expect(radios.map(item => item.props.testID)).toEqual(
      periods.map(id => `health-record-period-${id}`),
    );
    for (const [index, radio] of radios.entries()) {
      expect(radio).toHaveTextContent(labels[index]);
      expect(radio.props.accessibilityState.selected).toBe(index === 0);
      const layout = { x: index * 72, y: 4, width: 72, height: 44 };
      await fireEvent(radio, 'layout', { nativeEvent: { layout } });
      if (index > 0) {
        await fireEvent.press(radio);
        expect(change).toHaveBeenCalledTimes(index);
        expect(change).toHaveBeenLastCalledWith({
          category: 'workouts',
          period: periods[index],
        });
        await view.rerender(detail(periods[index]));
      }
      expect(screen.getByRole('radio', { selected: true })).toBe(radio);
      expect(
        screen.getByTestId('health-record-period-selection-glass', {
          includeHiddenElements: true,
        }).props.selectionTarget,
      ).toMatchObject(layout);
    }
    expect(load).toHaveBeenCalledTimes(periods.length);
    expect(load).toHaveBeenLastCalledWith(null, {
      category: 'workouts',
      toInclusive: expect.any(String),
    });
    await measure(panel - 40);
    expect(shield()).toBeNull();
    expect(
      StyleSheet.flatten(menu.parent?.props.style)?.marginRight,
    ).toBeUndefined();
    expect(screen.getByRole('radio', { selected: true })).toHaveTextContent(
      '전체',
    );
  },
);

test('matches the list glass and label styles only for workout detail', async () => {
  const selector = jest.spyOn(selectors, 'SectionGlassSelector');
  const view = await render(
    <HealthRecordsCategoryFilter selected="all" onSelect={jest.fn()} />,
  );
  expect(selector.mock.calls[0][0]).toMatchObject({
    layout: 'intrinsic',
    role: 'button',
  });
  selector.mockClear();
  const selected = StyleSheet.flatten(screen.getByText('전체').props.style);
  const idle = StyleSheet.flatten(screen.getByText('운동').props.style);
  const tab = StyleSheet.flatten(
    screen.getByTestId('health-record-filter-all').props.style,
  );
  const detail = (category: 'workouts' | 'steps') => (
    <HealthRecordsDetailScreen
      loadObservations={async () => ({ records: [], nextCursor: null })}
      onBack={jest.fn()}
      onSelectionChange={jest.fn()}
      selection={{ category, period: 'all' }}
    />
  );
  await view.rerender(detail('workouts'));
  expect(selector.mock.calls[0][0]).toMatchObject({
    layout: 'intrinsic',
    role: 'radio',
    selected: 'all',
  });
  selector.mockClear();
  expect(StyleSheet.flatten(screen.getByText('전체').props.style)).toEqual(
    selected,
  );
  expect(StyleSheet.flatten(screen.getByText('1개월').props.style)).toEqual(
    idle,
  );
  expect(
    StyleSheet.flatten(
      screen.getByTestId('health-record-period-all').props.style,
    ),
  ).toEqual(tab);
  await view.rerender(detail('steps'));
  expect(selector).not.toHaveBeenCalled();
  selector.mockRestore();
  expect(screen.queryByTestId('health-record-period-filter')).toBeNull();
  expect(screen.getByTestId('health-record-period-all')).toHaveStyle({
    borderWidth: 1,
  });
});
