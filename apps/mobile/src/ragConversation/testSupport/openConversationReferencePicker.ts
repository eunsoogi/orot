import { act, fireEvent, screen, within } from '@testing-library/react-native';

/** The + menu releases its own modal before the selected reference sheet opens. */
export async function openSource(
  name: '녹음' | '생성된 자료',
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
  const window =
    name === '녹음'
      ? 'conversation-recording-picker'
      : 'conversation-materials-window';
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
