import { fireEvent, render } from '@testing-library/react-native';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { ManualHistoryKindControls } from '../ManualHistoryKindControls';

test('rounds the filled selection but preserves the historical outline choices', async () => {
  const select = jest.fn();
  const controls = (kind: 'note' | 'procedure') => (
    <ManualHistoryKindControls
      kind={kind}
      disabled={false}
      inline
      onChange={select}
    />
  );
  const view = await render(controls('note'));
  const note = view.getByTestId('manual-history-kind-note');
  const procedure = view.getByTestId('manual-history-kind-procedure');
  expect(note).toHaveStyle({
    borderRadius: appRadii.full,
    backgroundColor: appColors.primarySoft,
    minHeight: 48,
  });
  expect(procedure).toHaveStyle({ borderRadius: appRadii.md, minHeight: 48 });
  await fireEvent.press(procedure);
  expect(select).toHaveBeenCalledWith('procedure');
  await view.rerender(controls('procedure'));
  expect(procedure.props.accessibilityState).toMatchObject({ selected: true });
  expect(procedure).toHaveStyle({ borderRadius: appRadii.full, minHeight: 48 });
  expect(note).toHaveStyle({ borderRadius: appRadii.md, minHeight: 48 });
});
