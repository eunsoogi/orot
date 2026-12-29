import { InMemoryFakeLanguageModelProvider } from '@orot/model-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import {
  fixture,
  mockSelection,
  setSelected,
} from '../testSupport/dailyRecoveryOwnerFixture';
import { settingsConsentCredential } from '../settingsConsentCredential';
import { readDailyReportWarmSettingsOwner } from '../dailyReportWarmSettingsOwner';
import { beginConsentReset, finishConsentReset } from '../consentRevision';
import { settingsConsentRecipient } from '../settingsConsentRecipient';

const selection = (
  id: string,
  remoteProcessing: boolean,
  modelId = 'synthetic-model',
  recipient = settingsConsentRecipient(id)!,
) => ({
  provider: new InMemoryFakeLanguageModelProvider({ id }),
  modelId,
  recipient,
  remoteProcessing,
});
const cloud = (changes: { modelId?: string; recipient?: string } = {}) =>
  selection('openai-api-decisions', true, changes.modelId, changes.recipient);

test.each(['selection', 'credential', 'authority', 'abort'] as const)(
  'live protected Daily grant retires on %s without provider resolution',
  async boundary => {
    const f = await fixture();
    const controller = new AbortController();
    try {
      const read = () =>
        readDailyReportWarmSettingsOwner(cloud(), controller.signal);
      const owner = await read();
      expect(owner?.isCurrent()).toBe(true);
      expect(settingsConsentCredential).toHaveBeenLastCalledWith(
        'openai-api-decisions',
        false,
      );
      if (boundary === 'selection') mockSelection.begin()();
      if (boundary === 'credential') f.credential.begin()();
      if (boundary === 'authority') await f.authority.suspend();
      if (boundary === 'abort') controller.abort();
      expect(owner?.isCurrent()).toBe(false);
    } finally {
      f.db.close();
    }
  },
);

test('declines wrong recipient, wrong model, and a saved non-Daily grant', async () => {
  const f = await fixture();
  const signal = new AbortController().signal;
  try {
    expect(
      await readDailyReportWarmSettingsOwner(
        cloud({ recipient: 'wrong' }),
        signal,
      ),
    ).toBeNull();
    expect(
      await readDailyReportWarmSettingsOwner(
        cloud({ modelId: 'wrong' }),
        signal,
      ),
    ).toBeNull();
    const token = 's'.repeat(32);
    await f.grants.stage('conversation', token, {
      ...f.grant,
      permissions: f.grant.permissions.filter(
        permission => permission.purpose !== 'daily_report',
      ),
    });
    await f.grants.activate('conversation', token, () => true);
    expect(await readDailyReportWarmSettingsOwner(cloud(), signal)).toBeNull();
  } finally {
    f.db.close();
  }
});

test('an on-device owner needs no transfer consent but still follows its selection', async () => {
  const f = await fixture();
  const signal = new AbortController().signal;
  const local = selection(APPLE_PROVIDER_ID, false);
  try {
    // The saved cloud selection does not cover the on-device model.
    expect(await readDailyReportWarmSettingsOwner(local, signal)).toBeNull();
    setSelected({
      providerId: local.provider.id,
      modelId: local.modelId,
    });
    const owner = await readDailyReportWarmSettingsOwner(local, signal);
    await f.authority.suspend();
    beginConsentReset();
    finishConsentReset();
    expect(owner?.isCurrent()).toBe(true);
    expect(
      (await readDailyReportWarmSettingsOwner(local, signal))?.identity,
    ).toBe(owner?.identity);
    // The same selection sent off the device has no matching saved consent.
    expect(
      await readDailyReportWarmSettingsOwner(
        { ...local, remoteProcessing: true },
        signal,
      ),
    ).toBeNull();
    mockSelection.begin()();
    expect(owner?.isCurrent()).toBe(false);
  } finally {
    f.db.close();
  }
});

test.each(['-v2', '-v3'])(
  'a cloud owner accepts a saved grant that holds only the %s Daily Summary rows',
  async version => {
    const f = await fixture();
    const signal = new AbortController().signal;
    try {
      const both = await readDailyReportWarmSettingsOwner(cloud(), signal);
      const token = 'v'.repeat(32);
      await f.grants.stage('conversation', token, {
        ...f.grant,
        permissions: f.grant.permissions.filter(
          permission =>
            permission.purpose !== 'daily_report' ||
            permission.policyVersion.endsWith(version),
        ),
      });
      await f.grants.activate('conversation', token, () => true);
      const owner = await readDailyReportWarmSettingsOwner(cloud(), signal);
      expect(owner?.isCurrent()).toBe(true);
      // A report paused under the wider scope does not resume under the older one.
      expect(owner?.identity === both?.identity).toBe(version === '-v3');
    } finally {
      f.db.close();
    }
  },
);
