import { fireEvent, render, screen } from '@testing-library/react-native';
import type { ComponentRef } from 'react';
import { ScrollView } from 'react-native';
import { DietDateHeader } from '../DietDateHeader';

afterEach(() => jest.restoreAllMocks());

test.each(['content-first', 'viewport-first'] as const)(
  'center changes after both measured sizes at 320 pt, even if %s',
  async order => {
    const scroll = jest
      .spyOn(ScrollView.prototype, 'scrollTo')
      .mockImplementation(() => {});
    const header = (date: string) => (
      <DietDateHeader
        date={date}
        today="2026-12-20"
        datesWithMeals={[]}
        onChange={jest.fn()}
      />
    );
    const view = await render(header('2026-12-17'));
    scroll.mockClear();
    const width = (value: number) =>
      fireEvent(screen.getByTestId('diet-week-strip'), 'layout', {
        nativeEvent: { layout: { width: value } },
      });
    const content = () =>
      fireEvent(
        screen.getByTestId('diet-week-strip'),
        'contentSizeChange',
        370,
        44,
      );
    await (order === 'content-first' ? content() : width(320));
    expect(scroll).not.toHaveBeenCalled();
    await (order === 'content-first' ? width(320) : content());
    const target = {
      x: 25,
      animated: false,
    } satisfies Parameters<ComponentRef<typeof ScrollView>['scrollTo']>[0];
    expect(scroll.mock.lastCall?.[0]).toEqual(
      expect.objectContaining({ ...target, x: expect.closeTo(target.x) }),
    );
    await view.rerender(header('2026-12-14'));
    expect(scroll).toHaveBeenLastCalledWith({ x: 0, animated: false });
    await view.rerender(header('2026-12-18'));
    expect(scroll).toHaveBeenLastCalledWith({ x: 50, animated: false });
    await width(520);
    expect(scroll).toHaveBeenLastCalledWith({ x: 0, animated: false });
  },
);
