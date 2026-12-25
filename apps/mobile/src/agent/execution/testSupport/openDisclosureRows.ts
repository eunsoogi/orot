import { act, fireEvent, screen } from '@testing-library/react-native';

/** Opens every folded row, vendor line and notice of the shown consent, so that a test
 * reads the same full texts a person reaches with a tap. Open rows stay open. */
export async function openDisclosureRows() {
  const folds = () =>
    screen
      .queryAllByTestId(
        /^inference-disclosure-(group-.+|vendor-line|notice-line)$/u,
      )
      .filter(row => row.props.accessibilityState?.expanded === false);
  for (const { props } of folds()) {
    const row = folds().find(
      item => item.props.accessibilityLabel === props.accessibilityLabel,
    );
    if (row) await act(async () => fireEvent.press(row));
  }
}
