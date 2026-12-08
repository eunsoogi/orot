import { render, screen } from '@testing-library/react-native';
import { createNavigationController } from '../../navigation/navigationController';
import { AppOverviewRoute } from '../AppOverviewRoute';
import {
  allowsAppNavigationRoute,
  type AppNavigationRoute,
} from '../appNavigationRoute';
import type { AppRouteContentProps } from '../AppProps';

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));

test('Overview exposes the next visit without the retired buttons in its accessibility tree', async () => {
  const push = jest.fn();
  await render(
    <AppOverviewRoute
      active
      actions={
        {
          route: { name: 'root', key: 'root' },
          push,
        } as unknown as AppRouteContentProps['actions']
      }
      appointmentState="ready"
      nextAppointment={null}
    />,
  );
  expect(screen.getByRole('header', { name: '한눈에' })).toBeTruthy();
  expect(screen.getByTestId('overview-open-schedule')).toBeTruthy();
  expect(screen.queryByTestId('overview-quick-actions')).toBeNull();
  for (const name of [
    '진료 준비하기',
    '최근 건강 기록 보기',
    '건강 질문하기',
  ]) {
    expect(screen.queryByRole('button', { name })).toBeNull();
  }
});

test.each([
  'appointment-preparation',
  'visit-day-questions',
  'recent-records',
  'rag-conversation',
  // The Overview-only document import screen lost its only entry with the empty-records card.
  'medical-document-import',
])('a stale route cannot push, replace or adopt %s', retired => {
  const navigation = createNavigationController<AppNavigationRoute>(
    'root',
    allowsAppNavigationRoute,
  );
  const original = navigation.getSnapshot();
  const name = retired as AppNavigationRoute;
  expect(navigation.push(name)).toBeNull();
  expect(navigation.replace(name)).toBeNull();
  expect(navigation.pushOwned(original.currentRoute.key, name)).toBeNull();
  expect(navigation.getSnapshot()).toBe(original);
  expect(navigation.push('saved-recordings')?.name).toBe('saved-recordings');
});
