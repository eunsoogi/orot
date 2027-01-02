import { BaseNavigationContainer } from '@react-navigation/core';
import { emptyMealNutrients } from '@orot/domain';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Dimensions } from 'react-native';
import { createNavigationController } from '../../navigation/navigationController';
import { NavigationOcclusionContext } from '../../navigation/useNavigationContentInset';
import { ConversationComposer } from '../../ragConversation/ConversationComposer';
import type { ConversationSession } from '../../ragConversation/conversationSessionTypes';
import { AppOverviewRoute } from '../../routes/AppOverviewRoute';
import type { AppNavigationRoute } from '../../routes/appNavigationRoute';
import { OverviewConversationSurface } from '../../routes/overview/OverviewConversationSurface';
import { localDateKey } from '../dietSession';
import { saveExportMeal } from '../testSupport/dietExportSupport';
import {
  DietProviders,
  dietScreenFixture,
} from '../testSupport/dietScreenSupport';

const session: ConversationSession = {
  id: 1,
  title: 'Overview',
  createdAt: '2026-01-01T00:00:00Z',
  draft: '',
  pendingMessage: null,
  busy: false,
  error: '',
  messages: [],
};

test('the portrait meal tail stays above the same composer clearance before and after loading nutrients', async () => {
  const original = Dimensions.get('window');
  Dimensions.set({
    window: { ...original, width: 390, height: 844, fontScale: 1 },
  });
  const today = localDateKey();
  const fixture = await dietScreenFixture(today);
  const loadDay = jest.spyOn(fixture.repository, 'loadDay');
  const openDiet = jest.fn();
  const nav = createNavigationController<AppNavigationRoute>('root');

  const view = await render(
    <BaseNavigationContainer>
      <NavigationOcclusionContext.Provider
        value={{
          placement: 'bottom',
          systemInsets: { top: 0, right: 0, bottom: 34, left: 0 },
          viewportInsets: { top: 0, right: 0, bottom: 0, left: 0 },
          scrollContentInsets: { top: 0, right: 0, bottom: 52, left: 0 },
        }}
      >
        <DietProviders
          repository={fixture.repository}
          session={fixture.session}
        >
          <OverviewConversationSurface
            session={session}
            composer={
              <ConversationComposer
                value=""
                busy={false}
                onChangeText={jest.fn()}
                onSend={jest.fn()}
                onCancel={jest.fn()}
              />
            }
          >
            <AppOverviewRoute
              active
              actions={{
                ...fixture.actions,
                route: nav.getSnapshot().currentRoute,
                registerLeaveState: () => () => {},
              }}
              appointmentState="ready"
              nextAppointment={null}
              onOpenDiet={openDiet}
            />
          </OverviewConversationSurface>
        </DietProviders>
      </NavigationOcclusionContext.Provider>
    </BaseNavigationContainer>,
  );

  try {
    const scroll = screen.getByTestId('navigation-route-scroll');
    const dock = screen.getByTestId('conversation-floating-composer-overlay');
    const endpoint = 'overview-today-meals-add';
    const spacer = 'overview-composer-end-clearance';
    const add = within(scroll).getByTestId(endpoint);
    const carbs = within(scroll).getByTestId('overview-meal-carbohydrateG');
    await fireEvent(dock, 'layout', {
      nativeEvent: { layout: { height: 88 } },
    });
    await waitFor(() => expect(loadDay).toHaveBeenCalledTimes(1));

    // The actual route owns exactly one spacer after its newly inserted, interactive tail.
    // A native test measures the final button rather than relying on host layout.
    function checkEndpoint(height: number) {
      expect(within(scroll).getByTestId(endpoint)).toBe(add);
      expect(add).toHaveStyle({ alignSelf: 'stretch', borderRadius: 9999 });
      expect(within(scroll).getAllByTestId(spacer)).toHaveLength(1);
      expect(within(scroll).getByTestId(spacer)).toHaveStyle({ height });
      const ordered = within(scroll).getAllByTestId(
        /^(overview-today-meals-add|overview-composer-end-clearance)$/,
      );
      expect(ordered.map(node => node.props.testID)).toEqual([
        endpoint,
        spacer,
      ]);
      expect(within(scroll).queryByTestId('rag-conversation-input')).toBeNull();
    }

    expect(within(carbs).getByText('- g')).toBeVisible();
    checkEndpoint(88);

    await act(async () => {
      const { mealId } = await saveExportMeal(
        fixture,
        `${today}T03:00:00.000Z`,
        1,
      );
      const record = await fixture.repository.readMeal(mealId);
      if (!record) throw new Error('Expected the saved synthetic meal');
      await fixture.repository.updateMeal({
        ...record.meal,
        menuItems: [
          {
            name: '합성 식단',
            nameSource: 'manual',
            nutritionSource: 'user_custom',
            servingLabel: '1회',
            servingAmount: null,
            servingUnit: null,
            foodRef: null,
            nutrientsPerServing: {
              ...emptyMealNutrients(),
              carbohydrateG: 12,
            },
            portion: 1,
            shareTotal: null,
            sharePeople: null,
          },
        ],
      });
      fixture.session.changed();
    });
    expect(await within(carbs).findByText('12 g')).toBeVisible();
    checkEndpoint(88);

    // Accessibility text docks the same composer outside the scroll instead.
    // The retained meal endpoint must not acquire a second clearance below it.
    await act(async () => {
      Dimensions.set({
        window: { ...Dimensions.get('window'), fontScale: 3.12 },
      });
    });
    expect(dock).not.toHaveStyle({ position: 'absolute' });
    expect(screen.getByTestId('navigation-route-scroll')).toBe(scroll);
    expect(within(carbs).getByText('12 g')).toBeVisible();
    checkEndpoint(0);
    await fireEvent.press(add);
    expect(openDiet).toHaveBeenCalledTimes(1);
    expect(fixture.session.getState().pendingOverviewAdd).toBe(true);
  } finally {
    await view.unmount();
    fixture.close();
    Dimensions.set({ window: original });
  }
});
