import { act, fireEvent, screen } from '@testing-library/react-native';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { conversationDirectPhotoPorts } from '../conversationDirectPhotoPorts';

const references = ['files', 'recordings', 'materials'];
const button = (name: string) => screen.getByRole('button', { name });

/** Use the real picker callback so no unrelated parent render can mask a stale menu. */
export async function stagePhotoAndOpenMenu(
  choose: (name: RegExp) => Promise<void>,
) {
  jest
    .mocked(conversationDirectPhotoPorts.pick)
    .mockResolvedValueOnce([syntheticDirectJPEG]);
  await choose(/^사진$/);
  await screen.findByTestId('conversation-photo-tray');
  await fireEvent.press(button('첨부 항목 선택'));
  for (const kind of references) {
    const row = screen.getByTestId('attachment-choice-' + kind);
    expect(row).toBeDisabled();
    expect(row.props.accessibilityLabel).toContain('아직 사용할 수 없어요.');
    await fireEvent.press(row);
    expect(screen.getByTestId('conversation-attachment-sheet')).toBeTruthy();
  }
  return () => {
    expect(screen.getByTestId('conversation-photo-tray')).toBeTruthy();
    for (const kind of references) {
      expect(screen.getByTestId('attachment-choice-' + kind)).toBeDisabled();
    }
  };
}

/** Availability must recover on removal even after an intervening parent render. */
export async function removePhotoAndCheckMenu() {
  const sheet = screen.getByTestId('conversation-attachment-sheet');
  await fireEvent.press(screen.getByTestId('conversation-attachments-outside'));
  await act(async () => {
    await sheet.props.onDismiss();
  });
  await fireEvent.press(button('첨부 사진 제거'));
  expect(screen.queryByTestId('conversation-photo-tray')).toBeNull();
  await fireEvent.press(button('첨부 항목 선택'));
  for (const kind of references) {
    const row = screen.getByTestId('attachment-choice-' + kind);
    expect(row).toBeEnabled();
    expect(row.props.accessibilityLabel).not.toContain(
      '아직 사용할 수 없어요.',
    );
  }
  expect(screen.getByTestId('attachment-choice-health')).toBeDisabled();
}
