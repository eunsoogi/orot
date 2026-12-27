import {
  isCatalogPermission,
  isCatalogDomainPermission,
  publicSearchSettingsPermissions,
  settingsPermissionsForFeature,
  type ReviewedModelInputs,
} from '../settingsConsentCatalog';
import { selectedFilePermissions } from '../selectedFileConsentScope';

test('settings catalogs keep feature and external-search recipient permissions separate', () => {
  for (const feature of ['conversation', 'calendar', 'voice'] as const) {
    const permissions = settingsPermissionsForFeature(feature);
    expect(permissions.length).toBeGreaterThan(0);
    expect(permissions.every(isCatalogPermission)).toBe(true);
    expect(permissions.some(value => value.purpose.includes('search'))).toBe(
      false,
    );
  }
  expect(isCatalogPermission(publicSearchSettingsPermissions.web)).toBe(true);
  expect(isCatalogPermission(publicSearchSettingsPermissions.medical)).toBe(
    true,
  );
  expect(
    settingsPermissionsForFeature('calendar').map(value => value.purpose),
  ).toEqual(['calendar_classification']);
});

test('known version does not admit unknown purposes, expanded data or kinds', () => {
  const example = settingsPermissionsForFeature('conversation')[0];
  expect(isCatalogPermission({ ...example, purpose: 'arbitrary-send' })).toBe(
    false,
  );
  expect(isCatalogPermission({ ...example, policyVersion: 'unknown' })).toBe(
    false,
  );
  expect(
    isCatalogPermission({ ...example, dataCategories: ['raw_photo'] }),
  ).toBe(false);
  expect(isCatalogPermission({ ...example, sourceKinds: ['secret'] })).toBe(
    false,
  );
  expect(isCatalogPermission({ ...example, dataCategories: [] })).toBe(false);
  expect(
    settingsPermissionsForFeature('voice').some(value =>
      value.dataCategories.includes('photo_ocr'),
    ),
  ).toBe(false);
});

test('callers receive copies, not mutable shared catalog arrays', () => {
  const values = settingsPermissionsForFeature('conversation');
  const next = settingsPermissionsForFeature('conversation');
  expect(values).toEqual(next);
  expect(values[0]).not.toBe(next[0]);
  expect(values[0].dataCategories).not.toBe(next[0].dataCategories);
});

test('a known permission cannot cross recipient domains or feature slots', () => {
  expect(
    isCatalogDomainPermission(
      'conversation',
      'model',
      publicSearchSettingsPermissions.web,
    ),
  ).toBe(false);
  expect(
    isCatalogDomainPermission(
      'conversation',
      'public-web',
      publicSearchSettingsPermissions.web,
    ),
  ).toBe(true);
  expect(
    isCatalogDomainPermission(
      'conversation',
      'medical-search',
      publicSearchSettingsPermissions.web,
    ),
  ).toBe(false);
  expect(
    isCatalogDomainPermission(
      'voice',
      'public-web',
      publicSearchSettingsPermissions.web,
    ),
  ).toBe(false);
});

test('reviewed model inputs are named, so meal, file and image choices never stand in for each other', () => {
  const providerId = 'chatgpt-plan:synthetic';
  const fileProvider = 'anthropic-api';
  const categories = (
    value: ReturnType<typeof settingsPermissionsForFeature>,
  ) => value.flatMap(row => row.purpose + ':' + row.dataCategories.join('+'));
  const base = settingsPermissionsForFeature('conversation', providerId);
  const positional = settingsPermissionsForFeature(
    'conversation',
    providerId,
    // @ts-expect-error A bare positional boolean is not a reviewed choice.
    true,
  );
  expect(positional).toEqual(base);
  const fileBase = settingsPermissionsForFeature('conversation', fileProvider);
  const positionalFile = settingsPermissionsForFeature(
    'conversation',
    fileProvider,
    true,
    // @ts-expect-error The former photo/file positional pair is not accepted.
    true,
  );
  expect(positionalFile).toEqual(fileBase);
  const unknown = settingsPermissionsForFeature('conversation', fileProvider, {
    // @ts-expect-error A new data kind must declare its own named key first.
    documents: true,
  });
  expect(unknown).toEqual(fileBase);
  const only = (provider: string, reviewed: ReviewedModelInputs) =>
    categories(
      settingsPermissionsForFeature('conversation', provider, reviewed),
    ).filter(
      row =>
        !categories(
          settingsPermissionsForFeature('conversation', provider),
        ).includes(row),
    );
  const meal = only(fileProvider, { mealRecords: true });
  const file = only(fileProvider, { selectedFile: 'original' });
  const image = only(providerId, { analysisPhotos: true });
  expect(meal.length).toBeGreaterThan(0);
  expect(meal.every(row => row.includes('meal_records'))).toBe(true);
  expect(file).toEqual([
    selectedFilePermissions.original.purpose +
      ':' +
      selectedFilePermissions.original.dataCategories.join('+'),
  ]);
  expect(image.length).toBeGreaterThan(0);
  expect(image.every(row => row.includes('sent_conversation_image'))).toBe(
    true,
  );
  expect(
    only(fileProvider, { mealRecords: true, selectedFile: 'original' }).sort(),
  ).toEqual([...meal, ...file].sort());
});
