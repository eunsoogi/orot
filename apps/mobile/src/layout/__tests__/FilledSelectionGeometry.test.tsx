import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { ManualHistoryKindControls } from '../../manualHistory/ManualHistoryKindControls';
import {
  MANUAL_HISTORY_KINDS,
  type ManualHistoryKind,
} from '../../manualHistory/types';
import { appColors } from '../appColors';
import { appRadii } from '../appRadii';
import { appSpacing } from '../appSpacing';

test('only the painted manual-health kind is a pill; its radio target is unchanged', async () => {
  const [first, second] = MANUAL_HISTORY_KINDS;
  const onChange = jest.fn();
  const controls = (kind: ManualHistoryKind = first, disabled = false) => (
    <ManualHistoryKindControls
      kind={kind}
      onChange={onChange}
      disabled={disabled}
      inline
    />
  );
  const view = await render(controls());
  const button = (kind: ManualHistoryKind) =>
    screen.getByTestId(`manual-history-kind-${kind}`);
  const style = (kind: ManualHistoryKind) =>
    StyleSheet.flatten(button(kind).props.style);
  expect(style(first)).toMatchObject({
    backgroundColor: appColors.primarySoft,
    borderColor: appColors.primaryText,
    borderRadius: appRadii.full,
    borderWidth: 1,
    minHeight: 48,
    padding: appSpacing.md,
  });
  expect(style(second)).toMatchObject({
    borderRadius: appRadii.md,
    borderWidth: 1,
    minHeight: 48,
    padding: appSpacing.md,
  });
  expect(style(second).backgroundColor).toBeUndefined();
  expect(button(first)).toBeSelected();
  await fireEvent.press(button(second));
  expect(onChange).toHaveBeenCalledWith(second);

  await view.rerender(controls(second, true));
  expect(button(second)).toBeSelected();
  expect(button(second)).toBeDisabled();
  expect(style(second).borderRadius).toBe(appRadii.full);
  expect(style(first).borderRadius).toBe(appRadii.md);
  await fireEvent.press(button(first));
  expect(onChange).toHaveBeenCalledTimes(1);
});
