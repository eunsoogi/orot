import { openFeatureModelChoices } from '../testSupport/openFeatureModelChoices';
import '../../../test-support/mocks/deviceKeychain';
import '../../../test-support/mocks/focusedRoute';
import '../../../test-support/mocks/liveVoiceRuntime';
import '../testSupport/mockSettingsCatalog';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { settingsCatalogFixture } from '../testSupport/settingsCatalogFixture';

test('returns from Schedule with an exact saved Conversation row beside a partial same-owner cache', async () => {
  const { files, listModels, selectionStore, route } = settingsCatalogFixture();
  const savedTitle = 'Synthetic exact saved model';
  const cachedTitle = 'Synthetic cached alternate model';
  const loadTitle = jest.fn(async () => savedTitle);
  Object.assign(selectionStore, { loadTitle });
  files.set('com.orot.mobile.chatgpt-display-catalog.v1.synthetic-owner', {
    username: 'chatgpt-display-catalog',
    password: JSON.stringify({
      epoch: 'a'.repeat(64),
      models: [{ slug: 'cached-alternate', displayName: cachedTitle }],
    }),
  });
  const awaitedSelection = await selectionStore.load();
  await render(route());
  await openFeatureModelChoices('conversation', 'ChatGPT');
  expect(await screen.findByText(cachedTitle)).toBeTruthy();
  await openFeatureModelChoices('calendar', 'OpenAI API');
  await waitFor(() =>
    expect(screen.getByTestId('calendar-model-refresh')).toBeEnabled(),
  );
  await openFeatureModelChoices('conversation', 'ChatGPT');

  function row(title: string) {
    return screen
      .getAllByRole('radio')
      .find(item => within(item).queryByText(title));
  }
  expect(await screen.findByText(cachedTitle)).toBeTruthy();
  expect(row(cachedTitle)).not.toBeSelected();
  expect(row(cachedTitle)).toBeDisabled();
  await waitFor(() =>
    expect(loadTitle).toHaveBeenCalledWith(awaitedSelection, 'a'.repeat(64)),
  );
  expect(
    await within(
      screen.getByTestId('conversation-feature-model-model-choices'),
    ).findByText(savedTitle),
  ).toBeTruthy();
  expect(row(savedTitle)).toBeSelected();
  expect(row(savedTitle)).toBeDisabled();
  await fireEvent.press(row(savedTitle)!);
  expect(screen.queryByTestId('provider-selection-confirm')).toBeNull();
  expect(listModels).not.toHaveBeenCalled();
  expect(selectionStore.save).not.toHaveBeenCalled();
  expect(selectionStore.clear).not.toHaveBeenCalled();
});
