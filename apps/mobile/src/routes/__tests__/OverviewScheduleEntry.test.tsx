import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { NavigationRouteAdapter } from '../../navigation/NavigationRouteAdapter';
import { createNavigationController } from '../../navigation/navigationController';
import * as visit from '../OverviewNextVisitCard';
import { AppRouteContent } from '../AppRouteContent';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { recordsRouteTestProps } from '../testSupport/recordsRouteTestProps';
import { useAppRootTab } from '../useAppRootTab';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

afterEach(() => jest.restoreAllMocks());

test.each(['records', 'tab return', 'detail return'] as const)(
  'only a fresh schedule link can navigate after %s',
  async path => {
    const controller = createNavigationController<AppNavigationRoute>('root');
    let select!: ReturnType<typeof useAppRootTab>['selectActiveTab'];
    function Home() {
      const root = useAppRootTab();
      select = root.selectActiveTab;
      return (
        <NavigationRouteAdapter controller={controller}>
          {actions =>
            actions.route.name === 'root' ? (
              <AppRouteContent
                {...recordsRouteTestProps()}
                activeTab="overview"
                actions={actions}
                ownsHomeEntry={root.captureHomeEntry(controller)}
              />
            ) : null
          }
        </NavigationRouteAdapter>
      );
    }
    const card = jest.spyOn(visit, 'OverviewNextVisitCard');
    await render(<Home />);
    // Deliver the original press after intent changes, before a repaint can
    // replace the handler. Re-selecting the same root key must not revive it.
    const link = () => screen.getByTestId('overview-open-schedule');
    expect(link()).toBeVisible();
    const stale = card.mock.calls.at(-1)![0].onOpenSchedule;
    await act(async () => {
      if (path === 'detail return') {
        const detail = controller.push('settings-privacy')!;
        controller.registerLeaveGuard(detail.key, async () => true);
        expect(await controller.requestBack()).toBe(true);
      } else {
        select('records');
        if (path === 'tab return') select('overview');
      }
      await Promise.resolve().then(() => stale());
    });
    expect(controller.getSnapshot().currentRoute.name).toBe('root');
    if (path === 'records') await act(() => select('overview'));
    // Even after the returned home has painted, the old callback stays retired.
    await act(() => stale());
    expect(controller.getSnapshot().currentRoute.name).toBe('root');
    await fireEvent.press(link());
    expect(controller.getSnapshot().routes.map(route => route.name)).toEqual([
      'root',
      'schedule',
    ]);
  },
);
