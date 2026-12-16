import { systemChoices } from '../../layout/testSupport/systemSelectionTestSupport';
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
  const modelId = 'conversation-feature-model-model';
  const row = (title: string) =>
    systemChoices(modelId).find(item => item.label === title);
  await waitFor(() => expect(row(cachedTitle)).toBeDefined());
  await openFeatureModelChoices('calendar', 'OpenAI API - Decisions');
  await waitFor(() =>
    expect(screen.getByTestId('calendar-model-refresh')).toBeEnabled(),
  );
  await openFeatureModelChoices('conversation', 'ChatGPT');

  await waitFor(() =>
    expect(row(cachedTitle)).toMatchObject({ checked: false, disabled: true }),
  );
  await waitFor(() =>
    expect(loadTitle).toHaveBeenCalledWith(awaitedSelection, 'a'.repeat(64)),
  );
  const saved = await waitFor(() => {
    const choice = row(savedTitle);
    if (!choice) throw new Error('Missing saved model in the native selector');
    expect(choice).toMatchObject({ checked: true, disabled: true });
    return choice;
  });
  await fireEvent(screen.getByTestId(modelId), 'menuChoice', {
    nativeEvent: { id: saved.id },
  });
  expect(screen.queryByTestId('provider-selection-confirm')).toBeNull();
  expect(listModels).not.toHaveBeenCalled();
  expect(selectionStore.save).not.toHaveBeenCalled();
  expect(selectionStore.clear).not.toHaveBeenCalled();
});
