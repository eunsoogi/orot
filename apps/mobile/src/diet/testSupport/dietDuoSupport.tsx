import type { ReactNode } from 'react';
import { NavigationPageActionButtons } from '../../navigation/NavigationPageActionButtons';
import { act } from '@testing-library/react-native';
import {
  NavigationRootLayoutContext,
  type NavigationRootLayout,
} from '../../navigation/navigationRootLayout';
import {
  NavigationPrimaryActionContext,
  useNavigationPrimaryActionHost,
  type NavigationRouteAction,
} from '../../navigation/useNavigationPrimaryAction';
import { mealIdsFor } from '../dietRegistration';
import { DietProviders, type dietScreenFixture } from './dietScreenSupport';
import { preparedPhoto } from './dietTestSupport';

type Fixture = Awaited<ReturnType<typeof dietScreenFixture>>;

/** The standard Duo right rail (NavigationRightBackAnchor.test.tsx). */
export const duo = {
  placement: 'right',
  reservedRightWidth: 84,
  contentWidth: 382,
  windowHeight: 678,
  railTopInset: 192,
  railBottomInset: 38,
  railRightInset: 12,
  systemBottomInset: 34,
} as const;

/** Render actual RN rail buttons for assertions about their accessible surface. */
export function renderDuoPageActions(
  actions: readonly NavigationRouteAction[],
) {
  return (
    <NavigationPageActionButtons
      actions={actions}
      disabled={false}
      isDarkAppearance={false}
      onPress={() => {}}
      rail={{ top: duo.railTopInset, bottom: duo.railBottomInset }}
    />
  );
}

let rail: readonly NavigationRouteAction[] = [];

/** Actions the screen registered for the navigation rail, in slot order. */
export const railActions = () => rail;
export const railIds = () => rail.map(action => action.id);
export const pressRail = (id: string) =>
  act(async () => {
    await rail.find(action => action.id === id)!.onPress();
  });

/** A route action host under a chosen root layout, recording the registered actions. */
export function DuoHost({
  fixture,
  layout,
  children,
  renderActions,
}: {
  readonly fixture: Fixture;
  readonly layout: NavigationRootLayout;
  readonly children: ReactNode;
  readonly renderActions?: (
    actions: readonly NavigationRouteAction[],
  ) => ReactNode;
}) {
  const { host, actions } = useNavigationPrimaryActionHost('diet');
  rail = actions;
  return (
    <NavigationRootLayoutContext.Provider value={layout}>
      <NavigationPrimaryActionContext.Provider value={host}>
        <DietProviders
          repository={fixture.repository}
          session={fixture.session}
        >
          {children}
        </DietProviders>
        {renderActions?.(actions)}
      </NavigationPrimaryActionContext.Provider>
    </NavigationRootLayoutContext.Provider>
  );
}

export async function saveDuoMeal(fixture: Fixture) {
  const photo = preparedPhoto('a', '2026-12-07T03:34:10.000Z');
  fixture.store(photo.id);
  const drafts = [{ key: photo.id, photos: [photo] }];
  await fixture.repository.saveDrafts(
    drafts,
    mealIdsFor(drafts),
    '2026-12-07T05:00:00.000Z',
  );
  return `meal-${photo.id}`;
}
