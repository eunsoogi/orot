import {
  ACCESSIBLE,
  getGenericPassword,
  resetGenericPassword,
  setGenericPassword,
} from '../storage/deviceKeychain';
import type { DeviceBinding } from './liveResponsesSettingsBinding';
import {
  type LiveCommonPolicy,
  liveResponsesProviderId,
  liveResponsesRecipient,
  widestLiveCommonPolicy,
} from './liveResponsesSettingsIdentity';
import {
  liveAggregateDeviceWitnessMatches,
  stageLiveAggregateDeviceWitness,
} from './liveAggregateDeviceWitness';

/** Each version of the agreement has its own device marker. */
const versionOf = (policy: LiveCommonPolicy) =>
  policy.slice('common-tools-'.length);
export const liveConversationToolsDevicePolicy = (policy: LiveCommonPolicy) =>
  'selected-live-conversation-local-tools-' + versionOf(policy);
const account = 'live-conversation-tools-policy';
const service = (generation: string, policy: LiveCommonPolicy) =>
  'com.orot.mobile.live-conversation-tools-policy.' +
  versionOf(policy) +
  '.' +
  generation;
const exact = (
  binding: DeviceBinding,
  voiceGeneration: string,
  policy: LiveCommonPolicy,
) => ({
  scope: liveConversationToolsDevicePolicy(policy),
  providerId: liveResponsesProviderId,
  recipient: liveResponsesRecipient,
  backendModel: binding.backendModel,
  credentialEpoch: binding.credentialEpoch,
  generation: binding.generation,
  grantID: binding.grantID,
  voiceGeneration,
});

/** Permission remains contingent on the signed protected pair publication and
 * active authority. A staged marker never admits a native call by itself. */
export async function liveConversationToolsDeviceWitnessMatches(
  binding: DeviceBinding,
  voiceGeneration: string,
  policy: LiveCommonPolicy,
) {
  try {
    const row = await getGenericPassword({
      service: service(binding.generation, policy),
    });
    if (!row || row.username !== account) return false;
    const value: unknown = JSON.parse(row.password);
    const expected = exact(binding, voiceGeneration, policy);
    return Boolean(
      value &&
      typeof value === 'object' &&
      !Array.isArray(value) &&
      Object.keys(value).length === Object.keys(expected).length &&
      Object.entries(expected).every(
        ([key, item]) =>
          Object.hasOwn(value, key) &&
          (value as Record<string, unknown>)[key] === item,
      ),
    );
  } catch {
    return false;
  }
}

/** Monotonic staged metadata for only this decision's unique generation.
 * A failed pair can clear this marker without rewriting its predecessor.
 * A common-tools pair writes only the current version marker; the heart-rate aggregate
 * witness stays with the headless v2 pair. */
export function createReviewedLivePairDevicePolicy(common: boolean) {
  let staged: { binding: DeviceBinding; voiceGeneration: string } | undefined;
  return {
    async stage(
      binding: DeviceBinding,
      voiceGeneration: string,
      current: () => boolean,
    ) {
      if (!current()) return false;
      if (!common) await stageLiveAggregateDeviceWitness(binding);
      if (!current()) return false;
      if (common) {
        staged = { binding, voiceGeneration };
        const written = await setGenericPassword(
          account,
          JSON.stringify(
            exact(binding, voiceGeneration, widestLiveCommonPolicy),
          ),
          {
            service: service(binding.generation, widestLiveCommonPolicy),
            accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
          },
        );
        if (!written || !current()) return false;
      }
      return this.matches(binding, voiceGeneration, current);
    },
    async matches(
      binding: DeviceBinding,
      voiceGeneration: string,
      current: () => boolean,
    ) {
      return (
        current() &&
        (common
          ? await liveConversationToolsDeviceWitnessMatches(
              binding,
              voiceGeneration,
              widestLiveCommonPolicy,
            )
          : await liveAggregateDeviceWitnessMatches(binding)) &&
        current()
      );
    },
    async retire() {
      const value = staged;
      staged = undefined;
      if (
        !value ||
        !(await liveConversationToolsDeviceWitnessMatches(
          value.binding,
          value.voiceGeneration,
          widestLiveCommonPolicy,
        ))
      )
        return;
      await resetGenericPassword({
        service: service(value.binding.generation, widestLiveCommonPolicy),
      }).catch(() => false);
    },
  };
}
