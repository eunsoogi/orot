import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import {
  NavigationFloatingRouteTitle,
  NavigationRouteFloatingHeaderHost,
  useNavigationRouteFloatingHeader,
} from '../NavigationRouteFloatingHeader';

const title = 'Synthetic page title';
const actionEvent = { nativeEvent: { actionName: 'activate' } };
const header = () => screen.queryByRole('header', { name: title });

function mountedHeading(initialOffset: number, onPress?: () => void) {
  let offset = initialOffset;
  const listeners = new Set<() => void>();
  const scroll = {
    readOffset: () => offset,
    observeViewportScroll(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };

  function Donation() {
    useNavigationRouteFloatingHeader(
      <NavigationFloatingRouteTitle
        accessibilityAction={
          onPress ? { title, label: 'More page actions', onPress } : undefined
        }
      >
        <Text>{title}</Text>
      </NavigationFloatingRouteTitle>,
      true,
    );
    return null;
  }

  return {
    view: (
      <NavigationRouteFloatingHeaderHost scroll={scroll}>
        <Donation />
      </NavigationRouteFloatingHeaderHost>
    ),
    async scrollTo(next: number) {
      await act(() => {
        offset = next;
        listeners.forEach(listener => listener());
      });
    },
  };
}

test('defers the optional page actions shortcut until the scrolled title is measured', async () => {
  const onPress = jest.fn();
  const heading = mountedHeading(0, onPress);
  await render(heading.view);

  const initial = screen.getByRole('header', { name: title });
  await fireEvent(initial, 'accessibilityAction', actionEvent);
  const stale = initial.props.onAccessibilityAction;
  expect(onPress).toHaveBeenCalledTimes(1);

  await heading.scrollTo(90);
  expect(header()).toBeNull();
  await act(() => stale(actionEvent));
  expect(onPress).toHaveBeenCalledTimes(1);
  await fireEvent(screen.getByText(title), 'layout', {
    nativeEvent: { layout: { x: 0, y: 0, width: 160, height: 70 } },
  });
  expect(header()).toBeNull();

  await heading.scrollTo(20);
  const recovered = screen.getByRole('header', { name: title });
  await act(() => stale(actionEvent));
  expect(onPress).toHaveBeenCalledTimes(1);
  await fireEvent(recovered, 'accessibilityAction', actionEvent);
  expect(onPress).toHaveBeenCalledTimes(2);
});

test('does not change a stock title without a shortcut before native layout', async () => {
  const heading = mountedHeading(90);
  await render(heading.view);
  expect(screen.getByText(title)).toBeVisible();
  expect(header()).toBeNull();
});
