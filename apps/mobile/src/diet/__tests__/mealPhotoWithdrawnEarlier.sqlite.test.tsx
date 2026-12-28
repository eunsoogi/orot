import { mealPhotoSettingsFixture } from '../testSupport/mealPhotoSettingsFixture';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { SettingsDietMenuAutoAnalysisSection } from '../../routes/SettingsDietMenuAutoAnalysisSection';
import { inferenceConsentReceipts } from '../../storage/inferenceConsentStorage';
import { DietMenuAnalysisContext } from '../dietMenuAnalysisPorts';
import { mealMenuClassificationModelStore } from '../mealMenuClassificationModel';

/**
 * The code before the change cleared only the receipts at a withdrawal. Its switch row
 * stayed `on`, with the receipt it was agreed with, until the switch was read again.
 */
const menuReceipt =
  '98d312c58f19bc14cc6421d92784db1b8695eedba8e89ec221d42be40be9d796';
let f: Awaited<ReturnType<typeof mealPhotoSettingsFixture>>;
beforeAll(async () => {
  f = await mealPhotoSettingsFixture();
});
beforeEach(() => f.reset());
afterAll(() => f.end());

const receipts = async () =>
  (await f.database.execute('SELECT digest FROM inference_consent_receipts'))
    .rows;
async function earlierSwitch(receipt: 'withdrawn' | 'kept') {
  await f.database.execute(
    `INSERT INTO meal_menu_auto_analysis VALUES (1, 'on', '${menuReceipt}')`,
  );
  if (receipt === 'kept')
    await f.database.execute(
      `INSERT INTO inference_consent_receipts (digest) VALUES ('${menuReceipt}')`,
    );
}
const saveMenuModel = (option: Awaited<ReturnType<typeof f.connect>>) =>
  mealMenuClassificationModelStore.save({
    providerId: option.provider.id,
    modelId: option.modelId,
  });

/** Every place where the person can agree again. */
const places = {
  async 'the offer for the saved model'() {
    const option = await f.connect('anthropic-api');
    await saveMenuModel(option);
    const view = await f.openPanel('menu', option);
    await f.press(
      await screen.findByRole('button', { name: '식단 사진 전송 동의하기' }),
    );
    return view;
  },
  async 'the menu model'() {
    const view = await f.choosePanel('menu', await f.connect('anthropic-api'));
    await f.confirm();
    return view;
  },
  async 'the Conversation model'() {
    const option = await f.connect('anthropic-api');
    const { view } = await f.chooseConversation(option);
    await f.confirm();
    return view;
  },
};

test.each(Object.keys(places) as (keyof typeof places)[])(
  'withdrawn before the update, agreed again with %s: registration sends nothing',
  async place => {
    await earlierSwitch('withdrawn');
    const view = await places[place]();
    await f.sheet();
    await f.allow();
    await waitFor(async () =>
      expect((await f.ports.check('manual')).status).toBe('ready'),
    );
    await view.unmount();
    // The new consent has the very receipt the earlier switch was agreed with.
    expect(await receipts()).toContainEqual({ digest: menuReceipt });

    await f.addMeal(place, { photos: 2 });
    expect(await f.findMenu(place, 'registration')).toBe('disabled');
    expect(f.requests).toEqual([]);
    await render(
      <DietMenuAnalysisContext.Provider value={() => f.ports}>
        <SettingsDietMenuAutoAnalysisSection onOpenModelSettings={jest.fn()} />
      </DietMenuAnalysisContext.Provider>,
    );
    await waitFor(() =>
      expect(screen.getByTestId('settings-diet-menu-auto-toggle')).toHaveProp(
        'value',
        false,
      ),
    );

    expect(await f.findMenu(place, 'manual')).toBe('ready');
    expect(f.requests.map(photos => photos.length)).toEqual([2]);
  },
);

test('never withdrawn: a consent for another model leaves the switch on', async () => {
  await earlierSwitch('kept');
  const option = await f.connect('gemini-api');
  await saveMenuModel(option);
  const view = await f.openPanel('menu', option);
  await f.press(
    await screen.findByRole('button', { name: '식단 사진 전송 동의하기' }),
  );
  await f.sheet();
  await f.allow();
  await waitFor(async () =>
    expect((await f.ports.check('manual')).status).toBe('ready'),
  );
  await view.unmount();
  await f.addMeal('kept');
  expect(await f.findMenu('kept', 'registration')).toBe('ready');
  expect(f.requests).toHaveLength(1);
  expect(await f.setting.read()).toEqual({
    state: 'on',
    grantedDigest: menuReceipt,
  });
});

test('receipts that cannot be read store no consent, and agreeing again works', async () => {
  await earlierSwitch('withdrawn');
  const view = await places['the offer for the saved model']();
  await f.sheet();
  const unreadable = jest
    .mocked(inferenceConsentReceipts.has)
    .mockRejectedValueOnce(new Error('locked'));
  await f.allow();
  await act(async () => new Promise(resolve => setTimeout(resolve, 20)));
  expect(unreadable).toHaveBeenCalledWith(menuReceipt);
  expect(await receipts()).toEqual([]);
  await view.unmount();

  const again = await places['the offer for the saved model']();
  await f.sheet();
  await f.allow();
  await waitFor(async () =>
    expect((await f.ports.check('manual')).status).toBe('ready'),
  );
  await again.unmount();
  await f.addMeal('locked');
  expect(await f.findMenu('locked', 'registration')).toBe('disabled');
  expect(f.requests).toEqual([]);
});
