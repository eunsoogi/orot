import { APPLE_PCC_PROVIDER_ID, APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../../providers/selection/options';
import {
  isMealRecordSharingOn,
  mealRecordSharingWitness,
  settleMealRecordSharing,
  subscribeMealRecordSharing,
  writeMealRecordSharing,
} from '../mealRecordSharing';
import { mealRecordPermissions } from '../conversationSettingsPermissions';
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

type Fixture = Awaited<ReturnType<typeof savedMealRecordSettingsFixture>>;
const every = mealRecordPermissions.length;
let f: Fixture;
const open = async (earlierMealRows?: number) => {
  f = await savedMealRecordSettingsFixture(earlierMealRows);
};
afterEach(() => {
  f.close();
  jest.restoreAllMocks();
});
/** Presses the switch; the control must be usable. */
async function toggle(on: boolean) {
  const shown = await f.read();
  if (shown?.kind !== 'switch') throw new Error('The switch is not usable');
  await shown.write(on);
}

test.each([
  ['no meal rows', 0, false],
  ['one meal row', 1, true],
  ['every meal row', every, true],
])(
  'a database of the earlier app with %s keeps its switch, also under a new consent',
  async (_name, rows, on) => {
    await open(rows);
    const before = await f.stored();
    expect(await isMealRecordSharingOn()).toBe(on);
    expect(await f.stored()).toEqual(before);
    await settleMealRecordSharing();
    await f.consent();
    expect(await isMealRecordSharingOn()).toBe(on);
    expect(await f.read()).toMatchObject({ kind: 'switch', on });
  },
);

test('a carried value that a new consent would replace is settled only once', async () => {
  await open(every);
  await settleMealRecordSharing();
  expect(await f.sharing()).toEqual([{ singleton: 1, carried_from: null }]);
});

const noLongerCounts: [string, () => unknown][] = [
  ['withdrawn', () => f.authority.revoke()],
  ['suspended', () => f.authority.suspend()],
  ['given for another account', () => f.rotateCredential()],
];
test.each(noLongerCounts)(
  'a switch of an earlier consent that was %s is off, and a new consent leaves it off',
  async (_name, change) => {
    await open(every);
    await change();
    expect(await isMealRecordSharingOn()).toBe(false);
    await settleMealRecordSharing();
    await f.consent();
    expect(await f.read()).toMatchObject({ kind: 'switch', on: false });
  },
);

test('the switch stores only on or off, and stops carried work at once', async () => {
  await open();
  await f.consent();
  const before = await f.stored();
  const generation = (await f.authority.current())?.generation;
  expect(await mealRecordSharingWitness()).toBeNull();
  await toggle(true);
  const witness = await mealRecordSharingWitness();
  expect(witness?.()).toBe(true);

  const seen: (boolean | undefined)[] = [];
  const stop = subscribeMealRecordSharing(() => seen.push(witness?.()));
  await toggle(false);
  stop();
  expect(seen).toEqual([false]);
  expect(await mealRecordSharingWitness()).toBeNull();
  expect(await f.stored()).toEqual(before);
  expect((await f.authority.current())?.generation).toBe(generation);
});

const withoutConsent: [string, () => unknown][] = [
  ...noLongerCounts,
  ['given for another model', () => f.choose({ modelId: 'alternate' })],
  ['without meal records', () => f.consent(0)],
  ['kept back by the overseas row', () => f.selectOverseas(false)],
];
test.each(withoutConsent)(
  'a consent that is %s leaves the switch without a choice',
  async (_name, change) => {
    await open();
    await f.consent();
    const shown = await f.read();
    await change();
    const before = await f.stored();
    expect((await f.read())?.kind).toBe('needs-consent');
    expect(await f.stored()).toEqual(before);
    // A press on a control drawn before the change stores nothing either.
    if (shown?.kind === 'switch' && !shown.isCurrent())
      await expect(shown.write(true)).rejects.toThrow();
    expect(await f.sharing()).toEqual([]);
  },
);

test('only a proven on-device model needs no transfer; a lock or a failed read is unknown', async () => {
  await open();
  f.choose({
    providerId: APPLE_PROVIDER_ID,
    modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
  });
  const shown = await f.read();
  expect(shown).toMatchObject({ kind: 'no-transfer' });
  expect(shown?.isCurrent()).toBe(true);
  f.choose({ providerId: APPLE_PCC_PROVIDER_ID, modelId: 'fixture' });
  expect(shown?.isCurrent()).toBe(false);
  expect((await f.read())?.kind).not.toBe('no-transfer');
  f.lock();
  expect(await f.read()).toBeNull();
});

test('a failed read refuses sending, the control and a consent save', async () => {
  await open(every);
  await writeMealRecordSharing(true);
  const { mealRecordSharingStore } = jest.requireMock<
    typeof import('../../../storage/mealRecordSharingStorage')
  >('../../../storage/mealRecordSharingStorage');
  jest
    .mocked(mealRecordSharingStore.read)
    .mockRejectedValue(new Error('Synthetic lock'));
  expect(await mealRecordSharingWitness()).toBeNull();
  await expect(f.read()).rejects.toThrow('Synthetic lock');
  await expect(settleMealRecordSharing()).rejects.toThrow('Synthetic lock');
});
