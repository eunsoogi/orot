import { fireEvent, render } from '@testing-library/react-native';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { ConversationA2UIComposedChoice } from '../ConversationA2UIComposedChoice';
import {
  ConversationA2UIComposedOwner,
  ConversationA2UIComposedReset,
} from '../ConversationA2UIComposedControl';

test('rounds just the selected filled chip, not a checked list row', async () => {
  const control = {
    kind: 'choice',
    label: 'Options',
    multiple: true,
    options: [{ label: 'Example', value: 'example' }],
  } as const;
  const component = (useChips: boolean) => (
    <ConversationA2UIComposedChoice
      control={useChips ? { ...control, chips: true } : control}
      owns={() => true}
    />
  );
  const view = await render(component(true));
  const option = view.getByRole('checkbox', { name: 'Example' });
  expect(option).toHaveStyle({ borderRadius: appRadii.xxl, minHeight: 44 });
  await fireEvent.press(option);
  expect(option).toBeChecked();
  expect(option).toHaveStyle({
    borderRadius: appRadii.full,
    backgroundColor: appColors.primarySoft,
    minHeight: 44,
  });
  await view.rerender(component(false));
  expect(option).toBeChecked();
  expect(option).toHaveStyle({ borderRadius: appRadii.sm, minHeight: 44 });
});

test('rounds the painted Reset action without reviving a retired form owner', async () => {
  const reset = jest.fn();
  let current = true;
  const owner = { surface: 'test-form', current: () => current, reset };
  const draw = () => (
    <ConversationA2UIComposedOwner.Provider value={owner}>
      <ConversationA2UIComposedReset label="Reset choices" />
    </ConversationA2UIComposedOwner.Provider>
  );
  const view = await render(draw());
  const action = view.getByRole('button', { name: 'Reset choices' });
  expect(action).toHaveStyle({
    backgroundColor: appColors.primarySoft,
    borderRadius: appRadii.full,
    minHeight: 44,
  });
  await fireEvent.press(action);
  expect(reset).toHaveBeenCalledTimes(1);
  current = false;
  await fireEvent.press(action);
  expect(reset).toHaveBeenCalledTimes(1);
  await view.rerender(draw());
  expect(view.queryByRole('button', { name: 'Reset choices' })).toBeNull();
  expect(view.getByText('Reset choices')).toBeVisible();
});
