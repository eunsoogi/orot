import { loadLiveResponsesSettings } from '../../voiceSettings/liveResponsesSettings';
import {
  liveResponsesCommonToolsV5Permissions,
  liveResponsesPermissionVersion,
} from '../../voiceSettings/liveResponsesSettingsIdentity';
import type { createLiveConversationToolsSettingsFixture } from '../../voiceSettings/testSupport/liveConversationToolsSettingsFixture';
import { saveIntegratedVoicePair } from './saveIntegratedVoicePair';

type Settings = ReturnType<typeof createLiveConversationToolsSettingsFixture>;

const slot = 'voice-responses';

/** Replace only the synthetic fixture's currently published receipt and marker
 * with the prior release's exact rows. */
export async function storeEarlierLiveAgreement(settings: Settings) {
  const grant = await settings.store.read(slot);
  if (!grant) throw new Error('Expected a synthetic Live grant');
  const generation = grant.identity.authorityGeneration;
  const prefix = 'com.orot.mobile.live-conversation-tools-policy.';
  const key = prefix + 'v6.' + generation;
  const marker = settings.keychain.get(key);
  if (!marker) throw new Error('Expected a synthetic Live marker');
  settings.keychain.delete(key);
  settings.keychain.set(prefix + 'v5.' + generation, {
    ...marker,
    password: JSON.stringify({
      ...JSON.parse(marker.password),
      scope: 'selected-live-conversation-local-tools-v5',
    }),
  });
  await settings.db.database.execute(
    "UPDATE settings_inference_grants SET grant_json = ? WHERE slot = ? AND state = 'active'",
    [
      JSON.stringify({
        ...grant,
        permissions: liveResponsesCommonToolsV5Permissions,
      }),
      slot,
    ],
  );
  return generation;
}

/** The earlier agreement does not count, and the ordinary review replaces it. */
export async function assertIntegratedAgreementUpgrade(settings: Settings) {
  const generation = await storeEarlierLiveAgreement(settings);
  // The agreement to the earlier text gives a call no tools at all.
  await expect(loadLiveResponsesSettings()).resolves.toMatchObject({
    kind: 'consent-required',
  });
  await expect(
    loadLiveResponsesSettings(undefined, 'settings-presentation'),
  ).resolves.toMatchObject({
    kind: 'consent-required',
    preferenceGrantGeneration: generation,
  });
  await saveIntegratedVoicePair(true);
  const upgraded = await settings.store.read(slot);
  expect(upgraded && liveResponsesPermissionVersion(upgraded.permissions)).toBe(
    'common-tools-v6',
  );
  expect(upgraded?.identity.authorityGeneration).not.toBe(generation);
}
