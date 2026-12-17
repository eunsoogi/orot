import { loadLiveResponsesSettings } from '../../voiceSettings/liveResponsesSettings';
import {
  liveResponsesCommonToolsV4Permissions,
  liveResponsesPermissionVersion,
} from '../../voiceSettings/liveResponsesSettingsIdentity';
import type { createLiveConversationToolsSettingsFixture } from '../../voiceSettings/testSupport/liveConversationToolsSettingsFixture';
import { saveIntegratedVoicePair } from './saveIntegratedVoicePair';

type Settings = ReturnType<typeof createLiveConversationToolsSettingsFixture>;

/** Replace only the synthetic fixture's currently published receipt and marker
 * with the prior release's exact rows, then run the ordinary review again. */
export async function assertIntegratedV4Upgrade(settings: Settings) {
  const slot = 'voice-responses';
  const grant = await settings.store.read(slot);
  if (!grant) throw new Error('Expected a synthetic Live grant');
  const generation = grant.identity.authorityGeneration;
  const prefix = 'com.orot.mobile.live-conversation-tools-policy.';
  const key = prefix + 'v5.' + generation;
  const marker = settings.keychain.get(key);
  if (!marker) throw new Error('Expected a synthetic Live marker');
  settings.keychain.delete(key);
  settings.keychain.set(prefix + 'v4.' + generation, {
    ...marker,
    password: JSON.stringify({
      ...JSON.parse(marker.password),
      scope: 'selected-live-conversation-local-tools-v4',
    }),
  });
  await settings.db.database.execute(
    "UPDATE settings_inference_grants SET grant_json = ? WHERE slot = ? AND state = 'active'",
    [
      JSON.stringify({
        ...grant,
        permissions: liveResponsesCommonToolsV4Permissions,
      }),
      slot,
    ],
  );
  await expect(loadLiveResponsesSettings()).resolves.toMatchObject({
    kind: 'active',
    commonToolsPolicy: 'common-tools-v4',
  });
  await expect(
    loadLiveResponsesSettings(undefined, 'settings-presentation'),
  ).resolves.toMatchObject({
    kind: 'consent-required',
    searchUpgrade: true,
    preferenceGrantGeneration: generation,
  });
  await saveIntegratedVoicePair(true);
  const upgraded = await settings.store.read(slot);
  expect(upgraded && liveResponsesPermissionVersion(upgraded.permissions)).toBe(
    'common-tools-v5',
  );
  expect(upgraded?.identity.authorityGeneration).not.toBe(generation);
}
