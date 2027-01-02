import * as Keychain from '../../../storage/deviceKeychain';
import type { SqlExecutor } from '@orot/storage';
import { setupMealRecordSharing } from '../../../storage/mealRecordSharingStorage';
import { mealRecordPermissions } from '../conversationSettingsPermissions';
import {
  isMealRecordSharingOn,
  mealRecordSharingWitness,
  settleMealRecordSharing,
} from '../mealRecordSharing';
import { savedMealRecordSettingsFixture } from '../testSupport/savedMealRecordSettingsFixture';

jest.mock('../../../storage/settingsConsentAuthority', () => ({
  settingsConsentAuthority: jest.fn(),
}));
jest.mock('../../../storage/settingsConsentRepository', () => ({
  settingsConsentRepository: jest.fn(),
}));
jest.mock('../settingsConsentCredential', () => ({
  settingsConsentCredential: jest.fn(),
}));

const every = mealRecordPermissions.length;
const on = [{ singleton: 1, carried_from: null }];
let f: Awaited<ReturnType<typeof savedMealRecordSettingsFixture>>;
let carried: unknown;
beforeEach(async () => {
  f = await savedMealRecordSettingsFixture(every);
  carried = await f.sharing();
  expect(carried).toEqual([
    { singleton: 1, carried_from: expect.any(String) as string },
  ]);
});
afterEach(() => {
  f.close();
  jest.restoreAllMocks();
});

/** No account is saved, or its Keychain item cannot be read now. */
const account = (saved: false | Error) => {
  f.signOut();
  const read = jest.spyOn(Keychain, 'getGenericPassword');
  if (saved) read.mockRejectedValue(saved);
  else read.mockResolvedValue(saved);
};

test.each([
  ['the same model again', 'synthetic'],
  ['another model now', 'alternate'],
])(
  'a switch that is on stays on when the person saves %s',
  async (_name, modelId) => {
    await f.saveModel(modelId);
    expect((await f.stored())?.identity.modelId).toBe(modelId);
    expect(await f.sharing()).toEqual(on);
    expect(await f.read()).toMatchObject({ kind: 'switch', on: true });
  },
);

test.each<[string, () => unknown, () => unknown]>([
  [
    'names another model than the saved one',
    () => f.choose({ modelId: 'alternate' }),
    () => undefined,
  ],
  [
    'names another service than the saved one',
    () => f.choose({ providerId: 'gemini-api' }),
    () => undefined,
  ],
  ['has no account', () => account(false), () => f.rotateCredential()],
  [
    'is kept back by the overseas row',
    () => f.selectOverseas(false),
    () => f.selectOverseas(true),
  ],
])(
  'an earlier consent that %s is a switch that is off, also after the next consent',
  async (_name, change, undo) => {
    await change();
    // Showing the page says where to consent and changes nothing.
    expect((await f.read())?.kind).toBe('needs-consent');
    expect(await f.sharing()).toEqual(carried);
    await settleMealRecordSharing();
    expect(await f.sharing()).toEqual([]);
    await undo();
    await f.saveModel('alternate');
    expect(await f.read()).toMatchObject({ kind: 'switch', on: false });
    expect(await mealRecordSharingWitness()).toBeNull();
  },
);

const unreadable = new Error('Synthetic locked Keychain');
test.each<[string, () => unknown]>([
  ['saved model', () => f.readSelection.mockRejectedValue(unreadable)],
  ['account', () => account(unreadable)],
  ['overseas row', () => f.readOverseas.mockRejectedValue(unreadable)],
])(
  'a failed read of the %s settles nothing, sends nothing and stores no new consent',
  async (_name, fail) => {
    const before = await f.stored();
    await fail();
    await expect(isMealRecordSharingOn()).rejects.toThrow();
    expect(await mealRecordSharingWitness()).toBeNull();
    // Unknown on the page: no value, and never the text for a missing consent.
    expect(await f.read().catch(() => null)).toBeNull();
    await expect(f.saveModel('alternate')).rejects.toThrow();
    expect(await f.stored()).toEqual(before);
    expect(await f.sharing()).toEqual(carried);
  },
);

test('a lock during the read leaves the missing consent unknown', async () => {
  f.choose({ modelId: 'alternate' });
  f.readOverseas.mockImplementation(async () => {
    f.lock();
    return true;
  });
  expect(await f.read()).toBeNull();
});

test('a later start reads the table and writes nothing', async () => {
  const ran: string[] = [];
  await f.database.transaction(tx => {
    const watched: SqlExecutor = {
      execute: (query, parameters) => {
        ran.push(query);
        return tx.execute(query, parameters);
      },
    };
    return setupMealRecordSharing(watched);
  });
  expect(ran).toEqual([expect.stringMatching(/^SELECT name FROM/)]);
  expect(await f.sharing()).toEqual(carried);
});
