import { alreadyApprovedModelSettings } from '../alreadyApprovedModelSettings';
import { readMealRecordGrant } from '../mealRecordGrant';
import {
  mealRecordPermissionFor,
  mealRecordPermissions,
} from '../conversationSettingsPermissions';
import type { ProviderSelectionOption } from '../../../providers/selection/types';
import {
  settingsPermissionsForFeature,
  SETTINGS_CONSENT_CATALOG_VERSION,
} from '../settingsConsentCatalog';
import { settingsSearchGrants } from '../settingsSearchGrants';
import type { SettingsConsentReadServices } from '../SettingsConsentReadServices';
import type { SettingsConsentGrant } from '../settingsConsentGrant';

const identity = {
  providerId: 'openai-api-decisions',
  modelId: 'gpt-6-luna',
  recipient: 'OpenAI API',
  authorityGeneration: 'authority',
  credentialEpoch: 'epoch',
};
const option = {
  provider: { id: identity.providerId },
  modelId: identity.modelId,
  privacyBoundary: 'selected-context-remote',
} as ProviderSelectionOption;

function fixture(slot: 'calendar' | 'conversation') {
  const grant: SettingsConsentGrant = {
    version: 1,
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
    identity,
    permissions: settingsPermissionsForFeature(slot, identity.providerId),
  };
  const byDomain = new Map<string, SettingsConsentGrant>([['model', grant]]);
  let authorized = true,
    epoch = 'epoch';
  const resolveTarget = jest.fn(
    async (
      ...[_slot, domain, request]: Parameters<
        NonNullable<SettingsConsentReadServices['resolveTarget']>
      >
    ) => ({
      slot,
      domain,
      identity: {
        ...identity,
        providerId: request.providerId,
        modelId: request.modelId,
        recipient: request.recipient,
        credentialEpoch: epoch,
      },
      isCurrent: () => authorized,
    }),
  );
  return {
    revoke: () => {
      authorized = false;
    },
    swap: () => {
      epoch = 'new-epoch';
    },
    input: {
      slot,
      option,
      signal: new AbortController().signal,
      isCurrent: () => true,
      services: {
        resolveOwner: jest.fn(),
        resolveTarget,
        readGrant: jest.fn(
          async (
            ...[_slot, domain]: Parameters<
              SettingsConsentReadServices['readGrant']
            >
          ) => byDomain.get(domain) ?? null,
        ),
      },
    },
    grant,
    byDomain,
  };
}

test('skips only complete active calendar permission; changed identity or scope requires review', async () => {
  const f = fixture('calendar');
  await expect(alreadyApprovedModelSettings(f.input)).resolves.toBe(true);
  f.byDomain.set('model', { ...f.grant, catalogVersion: 'old' });
  await expect(alreadyApprovedModelSettings(f.input)).resolves.toBe(false);
  f.byDomain.set('model', f.grant);
  f.swap();
  await expect(alreadyApprovedModelSettings(f.input)).resolves.toBe(false);
});

test('search domains selected and deselected both compare exact independent rows', async () => {
  const f = fixture('conversation');
  await expect(alreadyApprovedModelSettings(f.input)).resolves.toBe(true);
  const search = { web: true, medical: true };
  await expect(
    alreadyApprovedModelSettings({ ...f.input, search }),
  ).resolves.toBe(false);
  for (const row of settingsSearchGrants(identity, search))
    f.byDomain.set(row.domain, row.grant);
  await expect(
    alreadyApprovedModelSettings({ ...f.input, search }),
  ).resolves.toBe(true);
  await expect(
    alreadyApprovedModelSettings({
      ...f.input,
      search: { ...search, medical: false },
    }),
  ).resolves.toBe(false);
  f.revoke();
  await expect(
    alreadyApprovedModelSettings({ ...f.input, search }),
  ).resolves.toBe(false);
});

test('only the exact optional meal rows on the current model owner are reusable', async () => {
  const f = fixture('conversation');
  const read = () =>
    readMealRecordGrant(f.input.services, identity, f.input.signal);
  const meals = { ...f.input, mealRecords: true };
  expect((await read())?.permissions).toEqual([]);
  expect(await alreadyApprovedModelSettings(f.input)).toBe(true);
  expect(await alreadyApprovedModelSettings(meals)).toBe(false);
  const approved = {
    ...f.grant,
    permissions: settingsPermissionsForFeature(
      'conversation',
      identity.providerId,
      { mealRecords: true },
    ),
  };
  f.byDomain.set('model', approved);
  const live = await read();
  expect(live?.permissions).toEqual(mealRecordPermissions);
  expect(live?.isCurrent()).toBe(true);
  expect(await alreadyApprovedModelSettings(meals)).toBe(true);
  expect(await alreadyApprovedModelSettings(f.input)).toBe(false);
  const first = mealRecordPermissions[0]!;
  f.byDomain.set('model', { ...approved, permissions: [first] });
  expect((await read())?.permissions).toEqual([first]);
  expect(await alreadyApprovedModelSettings(meals)).toBe(false);
  for (const dataCategories of [
    ['meal_records'],
    [...first.dataCategories, 'photo_ocr'],
  ]) {
    f.byDomain.set('model', {
      ...approved,
      permissions: [{ ...first, dataCategories }],
    });
    expect(await read()).toBeNull();
  }
  f.byDomain.set('model', approved);
  f.swap();
  expect(await read()).toBeNull();
  f.revoke();
  expect(live?.isCurrent()).toBe(false);
});

test('only the two Daily and two Visit base policies can add meal text', () => {
  const original = settingsPermissionsForFeature(
    'conversation',
    identity.providerId,
  );
  const planned = original.flatMap(row => {
    const mealPermission = mealRecordPermissionFor(row);
    if (!['daily_report', 'visit_questions'].includes(row.purpose)) {
      expect(mealPermission).toBeUndefined();
      return [];
    }
    expect(mealPermission?.dataCategories).toEqual([
      ...row.dataCategories,
      'meal_records',
    ]);
    expect(mealPermission?.sourceKinds).toEqual(row.sourceKinds);
    expect(mealPermission?.dataCategories).not.toContain('photo_ocr');
    expect(
      mealRecordPermissionFor({ ...row, dataCategories: ['photo_ocr'] }),
    ).toBeUndefined();
    expect(
      mealRecordPermissionFor({ ...row, policyVersion: 'future' }),
    ).toBeUndefined();
    return [mealPermission?.purpose];
  });
  expect(planned.sort()).toEqual([
    'daily_report',
    'daily_report',
    'daily_report',
    'daily_report',
    'visit_questions',
    'visit_questions',
  ]);
});
