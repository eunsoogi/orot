import { fireEvent, screen } from '@testing-library/react-native';
import { View, type HostInstance } from 'react-native';
import { PageHeading } from '../../layout/PageHeading';
import { NavigationPinnedRouteHeading } from '../NavigationRegisteredRouteHeading';

/** Use a real registered heading, not an inferred top rectangle. */
export function RegisteredActionHeading() {
  return (
    <NavigationPinnedRouteHeading topGutter={24}>
      <PageHeading>Fixture title</PageHeading>
    </NavigationPinnedRouteHeading>
  );
}

export async function reportRegisteredActionHeading(
  width: number,
  height: number,
  titleWidth = 100,
) {
  const native = View as unknown as {
    prototype: {
      measureLayout(
        ancestor: HostInstance,
        accept: (x: number, y: number, w: number, h: number) => void,
      ): void;
    };
  };
  const measure = jest
    .spyOn(native.prototype, 'measureLayout')
    .mockImplementation((_host, accept) => accept(0, 0, width, 90));
  try {
    await fireEvent(
      screen.getByTestId('navigation-visible-viewport'),
      'layout',
      {
        nativeEvent: { layout: { x: 0, y: 0, width, height } },
      },
    );
    await fireEvent(
      screen.getByTestId('navigation-registered-heading-band'),
      'layout',
      {
        nativeEvent: { layout: { x: 0, y: 0, width, height: 90 } },
      },
    );
    await fireEvent(
      screen.getByTestId('navigation-registered-heading-title'),
      'layout',
      {
        nativeEvent: {
          layout: { x: 20, y: 24, width: titleWidth, height: 42 },
        },
      },
    );
    expect(measure).toHaveBeenCalled();
  } finally {
    measure.mockRestore();
  }
}
