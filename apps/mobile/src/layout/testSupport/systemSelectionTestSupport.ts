import { fireEvent, screen, waitFor } from '@testing-library/react-native';

type MenuChoice = Readonly<{
  id: string;
  label: string;
  checked: boolean;
  disabled?: boolean;
}>;

export function systemChoices(testID: string): readonly MenuChoice[] {
  const options = screen.getByTestId(testID).props.selector?.choices;
  if (!Array.isArray(options))
    throw new Error('Expected a native selection menu');
  return options;
}

export async function chooseSystemOption(testID: string, label: string) {
  const selected = await waitFor(() => {
    const choice = systemChoices(testID).find(item => item.label === label);
    if (!choice || choice.disabled)
      throw new Error('Native menu item unavailable: ' + label);
    return choice;
  });
  const control = screen.getByTestId(testID);
  expect(control).toBeEnabled();
  await fireEvent(control, 'menuChoice', { nativeEvent: { id: selected.id } });
}
