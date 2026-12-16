import { createConsentAuthority } from '../consentAuthority';
import { commitSettingsConsent } from '../commitSettingsConsent';
import { commitJointExistingModelConsent } from '../jointExistingModelConsent';
import { mealRecordPermissions } from '../conversationSettingsPermissions';
import { savedMealRecordSettingsFixture } from '../testSupport/savedMealRecordSettingsFixture';

jest.mock('../SettingsConsentReadServices', () => ({
  productionSettingsConsentReadServices: {},
}));
jest.mock('../../../providers/selection/keychainSelectionStore', () => ({
  providerSelectionStore: {},
}));
jest.mock('../../../storage/settingsConsentAuthority', () => ({
  settingsConsentAuthority: jest.fn(),
}));
jest.mock('../../../storage/settingsConsentRepository', () => ({
  settingsConsentRepository: jest.fn(),
}));
jest.mock('../settingsConsentCredential', () => ({
  settingsConsentCredential: jest.fn(),
}));

test('existing saved owner: explicit meal update preserves exact other scopes and revokes prior witness', async () => {
  const f = await savedMealRecordSettingsFixture();
  try {
    const before = await f.read();
    expect(before?.enabled).toBe(false);
    expect(await before?.write(true, () => false)).toBe(false);
    expect(await f.repository.read('conversation')).toEqual(f.old);
    expect(await before?.write(true, () => true)).toBe(true);
    expect(before?.isCurrent()).toBe(false);
    const saved = await f.repository.read('conversation');
    expect(saved?.permissions).toEqual([
      ...f.old.permissions,
      ...mealRecordPermissions,
    ]);
    const newIdentity = saved!.identity;
    expect({
      ...newIdentity,
      authorityGeneration: f.old.identity.authorityGeneration,
    }).toEqual(f.old.identity);
    for (const row of f.search)
      expect(await f.repository.read('conversation', row.domain)).toEqual({
        ...row.grant,
        identity: {
          ...row.grant.identity,
          authorityGeneration: newIdentity.authorityGeneration,
        },
      });
    const enabled = await f.read();
    expect(enabled?.enabled).toBe(true);
    expect(await enabled?.write(false, () => true)).toBe(true);
    expect(enabled?.isCurrent()).toBe(false);
    expect((await f.repository.read('conversation'))?.permissions).toEqual(
      f.old.permissions,
    );
  } finally {
    f.close();
  }
});

test.each(['selection', 'credential', 'authority'] as const)(
  'a retired %s cannot commit to a refreshed or replaced owner',
  async change => {
    const f = await savedMealRecordSettingsFixture();
    try {
      const before = await f.read();
      expect(before?.enabled).toBe(false);
      if (change === 'selection') f.replace();
      else if (change === 'credential') f.rotate();
      else await f.authority.revoke();
      expect(await before?.write(true, () => true)).toBe(false);
      expect(await f.read()).toBeNull();
      expect(await f.repository.read('conversation')).toEqual(f.old);
    } finally {
      f.close();
    }
  },
);

test('standard and joint model saves cannot reissue a stale Diet permission', async () => {
  const f = await savedMealRecordSettingsFixture();
  try {
    const before = await f.read();
    await before?.write(true, () => true);
    const allowed = (await f.repository.read('conversation'))!;
    const enabled = await f.read();
    await enabled?.write(false, () => true);
    const off = await f.repository.read('conversation');
    const expectedGeneration = allowed.identity.authorityGeneration;
    const retained = (authorityGeneration: string) => ({
      ...allowed,
      identity: { ...allowed.identity, authorityGeneration },
    });
    let selectionSaved = false;
    const standard = await commitSettingsConsent({
      slot: 'conversation',
      expectedGeneration,
      authority: f.authority,
      grants: f.repository,
      makeGrant: retained,
      saveSelection: async () => {
        selectionSaved = true;
      },
      isSelectionCurrent: async () => true,
      isPreviousSelectionCurrent: async () => true,
      isCredentialCurrent: async () => true,
      isRequestCurrent: () => true,
      signal: new AbortController().signal,
    }).then(
      () => false,
      () => true,
    );
    expect(standard).toBe(true);
    expect(selectionSaved).toBe(false);
    const calendar = createConsentAuthority(
      {
        read: async () => null,
        write: async () => {
          throw new Error('must not write Calendar');
        },
      },
      () => 'a'.repeat(64),
    );
    const joint = await commitJointExistingModelConsent(
      [
        {
          slot: 'conversation',
          expectedGeneration,
          authority: f.authority,
          ownerCurrent: () => true,
          grants: generation => [
            { domain: 'model', grant: retained(generation) },
          ],
        },
        {
          slot: 'calendar',
          authority: calendar,
          ownerCurrent: () => true,
          grants: () => [],
        },
      ],
      f.repository,
      () => true,
    ).then(
      () => false,
      () => true,
    );
    expect(joint).toBe(true);
    expect(await f.repository.read('conversation')).toEqual(off);
  } finally {
    f.close();
  }
});

test.each([1, 3])(
  'partial grant of %s rows can revoke but not expand',
  async count => {
    const f = await savedMealRecordSettingsFixture({ initialMealRows: count });
    try {
      const value = await f.read();
      expect(value?.enabled).toBe(false);
      expect(value?.partial).toBe(true);
      expect(value?.canChange(true)).toBe(false);
      expect(value?.canChange(false)).toBe(true);
      expect(await value?.write(true, () => true)).toBe(false);
      expect(await f.repository.read('conversation')).toEqual(f.old);
      expect(await value?.write(false, () => true)).toBe(true);
      expect(value?.isCurrent()).toBe(false);
      expect((await f.repository.read('conversation'))?.permissions).toEqual(
        f.permissions,
      );
    } finally {
      f.close();
    }
  },
);

test.each(['reported', 'throws'] as const)(
  'unrelated search read failure (%s) informs fallback and never mutates consent',
  async unreadableSearch => {
    const f = await savedMealRecordSettingsFixture({
      initialMealRows: 1,
      unreadableSearch,
    });
    try {
      const value = await f.read();
      expect(value?.partial).toBe(true);
      expect(value?.searchFault).toBe(true);
      expect(value?.canChange(true)).toBe(false);
      expect(value?.canChange(false)).toBe(false);
      expect(await value?.write(true, () => true)).toBe(false);
      expect(await value?.write(false, () => true)).toBe(false);
      expect(await f.repository.read('conversation')).toEqual(f.old);
      expect(await f.repository.read('conversation', 'public-web')).toEqual(
        f.search[0]?.grant,
      );
      expect((await f.authority.current())?.generation).toBe(
        f.old.identity.authorityGeneration,
      );
    } finally {
      f.close();
    }
  },
);
