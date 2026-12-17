import {
  ACCESSIBLE,
  getGenericPassword,
  setGenericPassword,
} from 'react-native-keychain';
import { isResponsesCatalogModelId } from '../providers/openAiResponses/openAiResponsesIdentity';
import { discoverApiModels } from './voiceApiModelCatalog';
import { liveModel } from './liveVoicePreferences';
import { isLiveResponsesBackend } from './liveResponsesSettingsIdentity';
import type { StoredVoiceSettings } from './voiceSettingsTypes';

export const supportedVoiceModelIds = (ids: readonly unknown[]) => [
  ...new Set(
    ids.filter(
      (id): id is string => id === liveModel || isLiveResponsesBackend(id),
    ),
  ),
];

const cacheAccount = 'voice-model-catalog-display';

/** Account-bound display hints. Never return a key/epoch or treat remembered rows as a
 * fresh discovery. Unversioned legacy credentials cannot read or write cache. */
export function createVoiceCatalogDisplayStore(input: {
  service: string;
  revision(): number;
  settle(): Promise<unknown>;
  read(): Promise<StoredVoiceSettings>;
  enqueue(work: () => Promise<void>): Promise<void>;
  catalogPurpose?: 'meal-menu';
  acceptedIds?: (ids: readonly unknown[]) => string[];
}) {
  const service =
    input.service +
    (input.catalogPurpose === 'meal-menu'
      ? '.meal-menu-model-catalog.v1'
      : '.model-catalog-display.v1');
  const acceptedIds = input.acceptedIds ?? supportedVoiceModelIds;
  // Menu can list the entire provider catalogue; Voice still stores a few IDs.
  const maxCache = input.catalogPurpose === 'meal-menu' ? 65_536 : 4096;
  let menuCatalog:
    { revision: number; epoch: string; ids: string[] } | undefined;
  const snapshot = async () => {
    await input.settle();
    const revision = input.revision();
    const record = await input.read();
    return { revision, apiKey: record.apiKey, epoch: record.credentialEpoch };
  };
  async function discover(signal: AbortSignal, persist: boolean) {
    let observed: Awaited<ReturnType<typeof snapshot>> | undefined;
    const result = await discoverApiModels(
      signal,
      async () => (observed = await snapshot()),
      async revision => {
        await input.settle();
        return !signal.aborted && input.revision() === revision;
      },
      input.catalogPurpose === 'meal-menu'
        ? isResponsesCatalogModelId
        : undefined,
    );
    if (persist && observed?.epoch) {
      const captured = observed;
      const body = JSON.stringify({
        version: 1,
        epoch: captured.epoch,
        ids: acceptedIds(result.ids),
      });
      const fitsCache = body.length <= maxCache;
      if (!fitsCache && input.catalogPurpose !== 'meal-menu')
        throw new Error('invalid');
      // Order cache publication with existing account writes. Failure to store
      // presentation data never invalidates otherwise fresh network discovery.
      if (fitsCache)
        await input
          .enqueue(async () => {
            if (signal.aborted || input.revision() !== result.revision) return;
            const current = await input.read();
            if (
              signal.aborted ||
              captured.apiKey !== current.apiKey ||
              captured.epoch !== current.credentialEpoch
            )
              return;
            await setGenericPassword(cacheAccount, body, {
              service,
              accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
            });
          })
          .catch(() => {});
    }
    if (persist && input.catalogPurpose === 'meal-menu' && observed?.epoch) {
      const current = await snapshot();
      if (
        signal.aborted ||
        current.revision !== result.revision ||
        input.revision() !== result.revision ||
        current.apiKey !== observed.apiKey ||
        current.epoch !== observed.epoch
      )
        throw new Error('account-changed');
      // Discovery succeeded even if the secure display cache could not be written.
      menuCatalog = {
        revision: result.revision,
        epoch: observed.epoch,
        ids: acceptedIds(result.ids),
      };
      return result;
    }
    await input.settle();
    if (signal.aborted || input.revision() !== result.revision)
      throw new Error('account-changed');
    return result;
  }
  return {
    async loadDisplayModelCatalog(expected: number): Promise<string[]> {
      const first = await snapshot();
      if (!first.apiKey || !first.epoch || first.revision !== expected)
        return [];
      if (
        menuCatalog?.revision === expected &&
        menuCatalog.epoch === first.epoch
      ) {
        const current = await snapshot();
        const latest = menuCatalog;
        return latest?.revision === expected &&
          latest.epoch === current.epoch &&
          current.revision === expected &&
          input.revision() === expected &&
          current.apiKey === first.apiKey &&
          current.epoch === first.epoch
          ? [...latest.ids]
          : [];
      }
      const cache = await getGenericPassword({ service });
      if (
        !cache ||
        cache.username !== cacheAccount ||
        cache.password.length > maxCache
      )
        return [];
      const current = await snapshot();
      if (
        current.revision !== expected ||
        input.revision() !== expected ||
        current.apiKey !== first.apiKey ||
        current.epoch !== first.epoch
      )
        return [];
      const record: unknown = JSON.parse(cache.password);
      if (!record || typeof record !== 'object') return [];
      const { version, epoch, ids } = record as {
        version?: unknown;
        epoch?: unknown;
        ids?: unknown;
      };
      return version === 1 && epoch === current.epoch && Array.isArray(ids)
        ? acceptedIds(ids)
        : [];
    },
    discoverModels: (signal: AbortSignal) => discover(signal, false),
    refreshDisplayModels: (signal: AbortSignal) => discover(signal, true),
  };
}
