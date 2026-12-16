import { NativeModules } from 'react-native';
import type { SelectedPlanPageBridge } from '../chatGPTPlanNativePageOwner';
import type {
  NativeChatGPTEncounterPageOwner,
  NativePlanPageSubmission,
  PreparedNativePlanPage,
} from '../chatGPTPlanPageDispatch';

/** Exercise the stock resolver through the V1 API while keeping both request
 * preparation and final response inside the synthetic fixture. */
export function installSelectedPlanPageBridge(
  prepare: NativeChatGPTEncounterPageOwner['prepare'],
  issuerReady = true,
) {
  const original = NativeModules.OrotSelectedEncounterPageOwner;
  const entries = new Map<
    string,
    { prepared: PreparedNativePlanPage; call?: NativePlanPageSubmission }
  >();
  let sequence = 0;
  const bridge: SelectedPlanPageBridge = {
    supportsSelectedEncounterPageOwnerV1: true,
    hasSelectedEncounterPageIssuer: async () => issuerReady,
    async prepareSelectedEncounterPage(entry) {
      const prepared = await prepare(entry, new AbortController().signal);
      if (!prepared) return null;
      const token = 'synthetic-page-' + ++sequence;
      entries.set(token, { prepared });
      return token;
    },
    async armSelectedEncounterPage(token) {
      const entry = entries.get(token);
      if (!entry || entry.call) return false;
      entry.call = (await entry.prepared.admitAndSubmit()) ?? undefined;
      return entry.call !== undefined;
    },
    async retireSelectedEncounterPage(token) {
      const entry = entries.get(token);
      entries.delete(token);
      if (entry?.call) entry.call.stop();
      else entry?.prepared.cancel();
    },
    async completeSelectedEncounterPage(token) {
      const entry = entries.get(token);
      const terminal = await entry?.call?.terminal;
      if (entries.get(token) !== entry) return null;
      entries.delete(token);
      return terminal?.text ?? null;
    },
  };
  NativeModules.OrotSelectedEncounterPageOwner = bridge;
  return () => {
    NativeModules.OrotSelectedEncounterPageOwner = original;
  };
}
