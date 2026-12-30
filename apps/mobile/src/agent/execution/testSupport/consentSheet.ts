import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

const id = (part: string) => `inference-disclosure-${part}`;

/** Opens the full text of the first item, where a person reads everything it covers. */
export async function openDisclosureFullText() {
  if (!screen.queryByTestId(id('full-text')))
    await fireEvent.press(screen.getByTestId(id('transfer-detail')));
}

/** Ticks every required item with one press, as a person does before approving. */
export async function tickDisclosureItems() {
  await screen.findByTestId(id('all-checkbox'));
  // The stored overseas choice is read first; its item may still appear.
  await act(async () => {});
  const all = screen.getByTestId(id('all-checkbox'));
  if (!all.props.accessibilityState.checked) await fireEvent.press(all);
  await waitFor(() => expect(screen.getByTestId(id('allow'))).toBeEnabled());
}

/** Ticks every required item, then approves. */
export async function agreeOnDisclosureSheet() {
  await tickDisclosureItems();
  await fireEvent.press(screen.getByTestId(id('allow')));
}
