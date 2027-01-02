import { BaseNavigationContainer } from '@react-navigation/core';
import { render, screen } from '@testing-library/react-native';
import {
  NavigationRootLayoutContext,
  type NavigationRootLayout,
} from '../../navigation/navigationRootLayout';
import { AppOverviewRoute } from '../../routes/AppOverviewRoute';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

const rightRail: NavigationRootLayout = {
  placement: 'right',
  reservedRightWidth: 60,
  contentWidth: 662,
  windowHeight: 603,
  railTopInset: 0,
  railBottomInset: 0,
  railRightInset: 0,
  systemBottomInset: 0,
};

test('the live window prevents a stale wide rail measurement from shrinking the portrait Add button', async () => {
  const dimensions = jest.spyOn(require('react-native'), 'useWindowDimensions');
  const fixture = await dietScreenFixture();
  const wide = { width: 722, height: 603, scale: 3, fontScale: 1 };
  function route(layout: NavigationRootLayout = rightRail) {
    return (
      <BaseNavigationContainer>
        <NavigationRootLayoutContext.Provider value={layout}>
          <DietProviders
            repository={fixture.repository}
            session={fixture.session}
          >
            <AppOverviewRoute
              active
              actions={{
                ...fixture.actions,
                route: { key: 'root', name: 'root' },
                registerLeaveState: () => () => {},
              }}
              appointmentState="ready"
              nextAppointment={null}
              onOpenDiet={jest.fn()}
            />
          </DietProviders>
        </NavigationRootLayoutContext.Provider>
      </BaseNavigationContainer>
    );
  }

  dimensions.mockReturnValue(wide);
  const view = await render(route());
  try {
    const add = screen.getByRole('button', { name: '식단 추가' });
    expect(add).toHaveStyle({ alignSelf: 'flex-end' });

    // Native layout is still publishing the old unfolded lane.
    dimensions.mockReturnValue({ ...wide, width: 393, height: 852 });
    await view.rerender(route());
    expect(screen.getByRole('button', { name: '식단 추가' })).toBe(add);
    expect(add).toHaveStyle({ alignSelf: 'stretch' });

    // A left rail also consumes live width before the updated measurement.
    dimensions.mockReturnValue({ ...wide, width: 570 });
    await view.rerender(
      route({
        ...rightRail,
        railSide: 'left',
        reservedRightWidth: 0,
        reservedLeftWidth: 60,
      }),
    );
    expect(add).toHaveStyle({ alignSelf: 'stretch' });

    dimensions.mockReturnValue(wide);
    await view.rerender(route());
    expect(add).toHaveStyle({ alignSelf: 'flex-end' });
    await view.rerender(route({ ...rightRail, contentWidth: 510 }));
    expect(add).toHaveStyle({ alignSelf: 'stretch' });

    dimensions.mockReturnValue({ ...wide, fontScale: 3.12 });
    await view.rerender(route());
    expect(add).toHaveStyle({ alignSelf: 'stretch' });
  } finally {
    await view.unmount();
    fixture.close();
    dimensions.mockRestore();
  }
});
