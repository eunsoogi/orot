import { fireEvent, screen, within } from '@testing-library/react-native';

export function expectGeneratedMaterialAttachment(
  title: string,
  summary: string,
) {
  const card = within(screen.getByTestId('conversation-material-selection'));
  expect(card.getByText(title)).toBeVisible();
  expect(
    card.getByRole('button', {
      name: '선택한 생성 자료 제거, ' + title + ' ' + summary,
    }),
  ).toBeTruthy();
}

export function expectRecordingAttachment(name: string) {
  const card = screen.getByTestId('conversation-recording-selection');
  expect(within(card).getByText(name)).toBeVisible();
  expect(
    within(card).getByRole('button', { name: '선택한 녹음 제거' }),
  ).toBeEnabled();
}

export async function removeGeneratedMaterialAttachment() {
  const remove = screen.getByRole('button', {
    name: /^선택한 생성 자료 제거,/,
  });
  expect(remove).toBeVisible();
  await fireEvent.press(remove);
  expect(screen.queryByTestId('conversation-material-selection')).toBeNull();
}
