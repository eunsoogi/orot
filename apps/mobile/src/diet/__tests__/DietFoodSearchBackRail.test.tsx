import { fireEvent, render, screen } from '@testing-library/react-native';
import { navigationText } from '../../i18n/navigation';
import { DietFoodSearchClose } from '../DietFoodSearchClose';

const mockBackSymbols = new Map<string, string>();
jest.mock('../../navigation/NavigationGlassSurface', () => {
  const actual = jest.requireActual('../../navigation/NavigationGlassSurface');
  const { createElement } = jest.requireActual('react');
  return {
    ...actual,
    NavigationGlassSurface: (props: {
      actions: { testID?: string; systemImageName: string }[];
    }) => {
      for (const action of props.actions)
        if (action.testID)
          mockBackSymbols.set(action.testID, action.systemImageName);
      return createElement(actual.NavigationGlassSurface, props);
    },
  };
});

test.each(['left', 'right'] as const)(
  'uses the Back chevron and label on the %s rail',
  async side => {
    const close = jest.fn();
    await render(
      <DietFoodSearchClose
        back
        close={close}
        rail={{
          side,
          top: 0,
          bottom: 0,
          edge: 0,
          height: 480,
          controlWidth: 72,
          laneWidth: 320,
        }}
        testID="food-rail-back"
      />,
    );
    expect(mockBackSymbols.get('food-rail-back')).toBe('chevron.backward');
    await fireEvent.press(
      screen.getByRole('button', {
        name: navigationText.back.accessibilityLabel,
      }),
    );
    expect(close).toHaveBeenCalledTimes(1);
  },
);
