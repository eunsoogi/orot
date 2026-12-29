import { mealPhotoSettingsFixture } from '../testSupport/mealPhotoSettingsFixture';
import { screen, waitFor } from '@testing-library/react-native';
import { apiKeyCredentialStore } from '../../providers/apiKey/apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import { resetInferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import { mealMenuClassificationModelStore } from '../mealMenuClassificationModel';
import { menuText } from '../testSupport/mealPhotoConsentTexts';

/** A model that is already saved: what its earlier, missing or ended consent allows. */
let f: Awaited<ReturnType<typeof mealPhotoSettingsFixture>>;
beforeAll(async () => {
  f = await mealPhotoSettingsFixture();
});
beforeEach(() => f.reset());
afterAll(() => f.end());

test('an earlier Conversation consent stays valid and never covers meal photos', async () => {
  const menu = await f.connect('gemini-api');
  await mealMenuClassificationModelStore.save({
    providerId: menu.provider.id,
    modelId: menu.modelId,
  });
  const option = await f.connect('anthropic-api');
  // With a separate menu model this is the consent as it was before meal photos joined it.
  const { view, saved } = await f.chooseConversation(option);
  await f.confirm();
  await f.sheet();
  await f.allow();
  await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
  await view.unmount();
  await mealMenuClassificationModelStore.clear();
  const conversation = await f.grants.read('conversation');
  expect(conversation).not.toBeNull();

  await f.addMeal('earlier');
  expect(await f.findMenu('earlier', 'registration')).toBe('consent_required');
  expect(await f.findMenu('earlier', 'manual')).toBe('consent_required');
  expect(await f.ports.automatic()).toBe(true);
  expect(f.requests).toEqual([]);

  const panel = await f.choosePanel('menu', option);
  await f.confirm();
  await f.sheet();
  await f.allow();
  await waitFor(async () =>
    expect((await f.ports.check('registration')).status).toBe('ready'),
  );
  expect(await f.findMenu('earlier', 'registration')).toBe('ready');
  expect(f.requests).toHaveLength(1);
  expect(await f.grants.read('conversation')).toEqual(conversation);
  await panel.unmount();
});

test('a saved model without the consent asks when it is saved again, and sends after it was given', async () => {
  const option = await f.connect('anthropic-api');
  await mealMenuClassificationModelStore.save({
    providerId: option.provider.id,
    modelId: option.modelId,
  });
  await f.addMeal('later');
  expect(await f.findMenu('later', 'registration')).toBe('consent_required');
  expect(f.requests).toEqual([]);
  const view = await f.choosePanel('menu', option);
  // Opening the settings and choosing a model show no consent by themselves.
  expect(screen.queryByTestId('inference-disclosure-sheet')).toBeNull();
  await f.confirm();
  expect(await f.shownText()).toContain(
    menuText('Anthropic API', 'Claude Meal'),
  );
  await f.allow();
  await waitFor(() =>
    expect(screen.queryByTestId('provider-selection-confirm')).toBeNull(),
  );
  expect(await f.findMenu('later', 'registration')).toBe('ready');
  expect(f.requests).toHaveLength(1);
  await view.unmount();
});

test('another key or a withdrawal ends the consent before any photo is sent', async () => {
  const agree = async () => {
    const view = await f.choosePanel('menu', await f.connect('anthropic-api'));
    await f.confirm();
    await f.sheet();
    await f.allow();
    await waitFor(async () =>
      expect((await f.ports.check('manual')).status).toBe('ready'),
    );
    await view.unmount();
  };
  await f.addMeal('ended');
  await agree();
  await f.connect('anthropic-api', 'b'.repeat(64));
  expect(await f.findMenu('ended', 'registration')).toBe('consent_required');

  await f.reset();
  await agree();
  await resetInferenceConsentReceipts();
  expect((await f.ports.check('manual')).status).toBe('consent_required');
  expect(await f.findMenu('ended', 'registration')).toBe('disabled');
  // A later consent allows the button and leaves the registration off.
  await agree();
  expect(await f.findMenu('ended', 'registration')).toBe('disabled');
  await apiKeyCredentialStore(
    apiKeyProviderDescriptor('anthropic-api')!,
  ).removeKey();
  expect(['ready', 'consent_required']).not.toContain(
    await f.findMenu('ended', 'manual'),
  );
  expect(f.requests).toEqual([]);
});
