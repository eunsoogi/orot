import { screen, within } from '@testing-library/react-native';

/** The held correction owns the real button's painted and announced saving state. */
export function expectCorrectionActionsSaving() {
  expect(screen.getByTestId('manual-history-form-close')).toBeDisabled();
  const save = screen.getByTestId('manual-history-save');
  expect(save).toBeDisabled();
  expect(save.props.accessibilityState).toMatchObject({
    busy: true,
    disabled: true,
  });
  expect(save).toHaveStyle({ opacity: 0.45 });
  expect(within(save).getByText('저장 중…')).toBeTruthy();
  // The visual progress indicator is intentionally hidden from assistive technology.
  expect(
    within(save).getByTestId('manual-history-save-progress', {
      includeHiddenElements: true,
    }).props,
  ).toMatchObject({
    accessibilityElementsHidden: true,
    importantForAccessibility: 'no-hide-descendants',
  });
}
