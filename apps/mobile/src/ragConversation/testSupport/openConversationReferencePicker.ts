import { act, fireEvent, screen, within } from '@testing-library/react-native';

const windows = {
  녹음: 'conversation-recording-picker',
  '생성된 자료': 'conversation-materials-window',
  '건강 기록': 'conversation-health-window',
} as const;

/** The + menu releases its own modal before the selected reference sheet opens. */
export async function openSource(
  name: keyof typeof windows,
  dismissPicker = false,
) {
  await fireEvent.press(screen.getByRole('button', { name: '첨부 항목 선택' }));
  const sheet = screen.getByTestId('conversation-attachment-sheet');
  const dismiss = sheet.props.onDismiss;
  await fireEvent.press(screen.getByRole('button', { name }));
  await act(async () => {
    await dismiss();
    await dismiss();
  });
  const window = windows[name];
  const modal = await screen.findByTestId(window + '-sheet');
  expect(modal).toHaveProp('presentationStyle', 'pageSheet');
  expect(modal).toHaveProp('allowSwipeDismissal', true);
  expect(
    within(modal).getByTestId(window + '-grabber', {
      includeHiddenElements: true,
    }),
  ).toBeTruthy();
  if (dismissPicker) {
    // Drive the actual UIKit request-close callback, not a simulated physics claim.
    await fireEvent(modal, 'requestClose');
    expect(screen.queryByTestId(window)).toBeNull();
    expect(screen.queryByTestId('conversation-attachment-sheet')).toBeNull();
  }
}
