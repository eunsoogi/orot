import { screen, within } from '@testing-library/react-native';
import { styles } from '../ConversationScreen.styles';

type Element = ReturnType<typeof screen.getByTestId>;

/** Find which rendered sibling owns an element, including through a fragment or composite. */
function childUnder(owner: Element, element: Element): Element | null {
  let child: Element | null = element;
  while (child && child.parent !== owner) child = child.parent;
  return child;
}

/** Assert rendered order and separate backgrounds without relying on image or caption text order alone. */
export function expectOutgoingPhotoSequence(
  caption: string,
  previews: readonly string[],
) {
  expect(screen.getAllByText(caption)).toHaveLength(1);
  const sequences = screen
    .getAllByTestId('conversation-user-photo-sequence')
    .filter(row => within(row).queryByText(caption));
  expect(sequences).toHaveLength(1);
  const row = sequences[0]!;
  const captionText = within(row).getByText(caption);
  expect(captionText).toBeVisible();
  const captionBubble = childUnder(row, captionText);
  expect(captionBubble).not.toBeNull();
  const captionIndex = row.children.indexOf(captionBubble!);
  expect(captionIndex).toBeGreaterThanOrEqual(0);
  const captionBody = within(row).getByTestId('conversation-message-body');
  expect(captionBody).toContainElement(captionText);

  const photos = within(row).getAllByTestId('conversation-sent-photo-image');
  expect(screen.getAllByTestId('conversation-sent-photo-image')).toHaveLength(
    previews.length,
  );
  expect(photos.map(photo => photo.props.source.uri)).toEqual(
    previews.map(image => 'data:image/jpeg;base64,' + image),
  );
  const photoIndices = photos.map(photo => {
    const branch = childUnder(row, photo);
    expect(branch).not.toBeNull();
    return row.children.indexOf(branch!);
  });
  expect(photoIndices).toEqual(
    [...new Set(photoIndices)].sort((a, b) => a - b),
  );
  for (const index of photoIndices) {
    expect(index).toBeGreaterThanOrEqual(0);
    expect(index).toBeLessThan(captionIndex);
  }

  // The colored user bubble is below the photo branches, never wrapping them.
  const surface = within(row)
    .getAllByTestId('conversation-user-message')
    .find(node => within(node).queryByTestId('conversation-message-body'));
  expect(surface).toBeDefined();
  expect(surface).toHaveStyle(styles.userMessageSurface);
  expect(
    within(surface!).queryAllByTestId('conversation-sent-photo-image'),
  ).toHaveLength(0);
}
