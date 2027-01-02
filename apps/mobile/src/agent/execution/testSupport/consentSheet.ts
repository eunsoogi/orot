import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';

const id = (part: string) => `inference-disclosure-${part}`;

/** Opens the full text of the first item, where a person reads everything it covers. */
export async function openDisclosureFullText() {
  if (!screen.queryByTestId(id('full-text')))
    await fireEvent.press(screen.getByTestId(id('transfer-detail')));
}

/** The disclosed information with every row opened. */
export async function openedDisclosure() {
  await screen.findByTestId(id('recipient'), undefined, { timeout: 5000 });
  await openDisclosureFullText();
  return screen.getByTestId(id('scope'));
}

/** Ticks every required item with one press, as a person does before approving. */
export async function tickDisclosureItems() {
  await screen.findByTestId(id('all-checkbox'));
  // The stored overseas choice is read first; its item may still appear.
  await act(async () => {});
  const all = screen.getByTestId(id('all-checkbox'));
  if (all.props.accessibilityState.checked !== true) await fireEvent.press(all);
  await waitFor(() => expect(screen.getByTestId(id('allow'))).toBeEnabled());
}

/** Ticks every required item, then approves. */
export async function agreeOnDisclosureSheet() {
  await tickDisclosureItems();
  await fireEvent.press(screen.getByTestId(id('allow')));
}

/** All text on screen, without line breaks. */
export function textOnScreen() {
  const texts: string[] = [];
  const walk = (node: unknown) => {
    if (typeof node === 'string') texts.push(node);
    else if (Array.isArray(node)) node.forEach(walk);
    else if (node && typeof node === 'object' && 'children' in node)
      walk(node.children);
  };
  walk(screen.toJSON());
  return texts.join(' ').replace(/\s+/g, ' ');
}
