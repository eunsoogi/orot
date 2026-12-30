import { mealPhotoSettingsFixture } from '../testSupport/mealPhotoSettingsFixture';
import { screen, waitFor } from '@testing-library/react-native';
import { dietClassificationModelStore } from '../dietClassificationModel';
import { mealMenuClassificationModelStore } from '../mealMenuClassificationModel';

/**
 * Every row the app wrote while menus asked on their own screen and day sorting on its
 * own step, for the synthetic key and model of this fixture: one receipt for each use
 * and the registration switch with the receipt it was agreed with.
 */
const menuReceipt =
  '98d312c58f19bc14cc6421d92784db1b8695eedba8e89ec221d42be40be9d796';
const dayReceipt =
  'c02e7f581543d3714f240457815b44ca345a1c7beb453645fa3010b8d22d1888';
const earlierDatabase = [
  'CREATE TABLE inference_consent_receipts (digest TEXT PRIMARY KEY NOT NULL)',
  `INSERT INTO inference_consent_receipts (digest) VALUES ('${menuReceipt}'), ('${dayReceipt}')`,
  "CREATE TABLE meal_menu_auto_analysis (singleton INTEGER PRIMARY KEY CHECK (singleton = 1), state TEXT NOT NULL CHECK (state IN ('on', 'off')), granted_digest TEXT, CHECK ((state = 'on') = (granted_digest IS NOT NULL)))",
  `INSERT INTO meal_menu_auto_analysis VALUES (1, 'on', '${menuReceipt}')`,
];

test('consents given before the change still find menus and sort a day', async () => {
  const f = await mealPhotoSettingsFixture();
  try {
    for (const statement of earlierDatabase)
      await f.database.execute(statement);
    const option = await f.connect('anthropic-api');
    const choice = { providerId: option.provider.id, modelId: option.modelId };
    await mealMenuClassificationModelStore.save(choice);
    await dietClassificationModelStore.save(choice);
    await f.addMeal('earlier', { photos: 2 });

    expect(await f.ports.automatic()).toBe(true);
    expect(await f.findMenu('earlier', 'registration')).toBe('ready');
    expect(await f.sortDay()).toEqual([['synthetic-photo', 'food']]);
    expect(f.requests.map(photos => photos.length)).toEqual([2, 1]);

    for (const kind of ['menu', 'diet'] as const) {
      // The same model saved again asks nothing.
      const view = await f.choosePanel(kind, option);
      await f.confirm();
      await waitFor(() =>
        expect(screen.queryByTestId('provider-selection-confirm')).toBeNull(),
      );
      expect(screen.queryByTestId('inference-disclosure-sheet')).toBeNull();
      await view.unmount();
    }
    // The stored rows stay as they were.
    expect(await f.setting.read()).toEqual({
      state: 'on',
      grantedDigest: menuReceipt,
    });
  } finally {
    f.end();
  }
});
