import {
  ACCESSIBLE,
  getGenericPassword,
  setGenericPassword,
} from 'react-native-keychain';
import { isResponsesCatalogModelId } from '../providers/openAiResponses/openAiResponsesIdentity';
import {
  modelLifecycleDates,
  shutdownHasTakenEffect,
  type ModelShutdownDates,
} from '../providers/openAiResponses/openAiModelLifecycle';
import { discoverApiModels } from './voiceApiModelCatalog';
import { liveModel } from './liveVoicePreferences';
import { isLiveResponsesBackend } from './liveResponsesSettingsIdentity';
import type { StoredVoiceSettings } from './voiceSettingsTypes';

type CatalogDates = { ids: string[]; shutdownDates?: ModelShutdownDates };
type CatalogProof = {
  readonly ids: string[];
  isCurrent(id: string): boolean;
  /** Omitted by older proof fixtures; actual catalog proofs expose the date. */
  shutdownDate?(id: string): string | undefined;
};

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
    ({ revision: number; epoch: string } & CatalogDates) | undefined;
  let catalogGeneration = 0;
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
    const ids = acceptedIds(result.ids);
    const accepted = new Set(ids);
    const shutdownDates = result.shutdownDates?.filter(([id]) =>
      accepted.has(id),
    );
    if (persist && observed?.epoch) {
      const captured = observed;
      const body = JSON.stringify({
        version: 1,
        epoch: captured.epoch,
        ids,
        shutdownDates,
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
      catalogGeneration += 1;
      menuCatalog = {
        revision: result.revision,
        epoch: observed.epoch,
        ids,
        shutdownDates,
      };
      return result;
    }
    await input.settle();
    if (signal.aborted || input.revision() !== result.revision)
      throw new Error('account-changed');
    return result;
  }
  async function readDisplayCatalog(
    expected: number,
  ): Promise<CatalogDates | undefined> {
    const first = await snapshot();
    if (!first.apiKey || !first.epoch || first.revision !== expected) return;
    const currentOwner = (current: typeof first) =>
      current.revision === expected &&
      input.revision() === expected &&
      current.apiKey === first.apiKey &&
      current.epoch === first.epoch;
    if (
      menuCatalog?.revision === expected &&
      menuCatalog.epoch === first.epoch
    ) {
      const current = await snapshot();
      const latest = menuCatalog;
      return latest?.revision === expected &&
        latest.epoch === current.epoch &&
        currentOwner(current)
        ? latest
        : undefined;
    }
    const cache = await getGenericPassword({ service });
    if (
      !cache ||
      cache.username !== cacheAccount ||
      cache.password.length > maxCache
    )
      return;
    if (!currentOwner(await snapshot())) return;
    const record: unknown = JSON.parse(cache.password);
    if (!record || typeof record !== 'object') return;
    const { version, epoch, ids, shutdownDates } = record as {
      version?: unknown;
      epoch?: unknown;
      ids?: unknown;
      shutdownDates?: unknown;
    };
    if (version !== 1 || epoch !== first.epoch || !Array.isArray(ids)) return;
    const lifecycle = modelLifecycleDates(
      Array.isArray(shutdownDates) ? shutdownDates : [],
    );
    return {
      ids: acceptedIds(ids).filter(id => !lifecycle.invalid.has(id)),
      shutdownDates: [...lifecycle.dates],
    };
  }

  async function loadDisplayModelCatalogProof(
    expected: number,
  ): Promise<CatalogProof | undefined> {
    const generation = catalogGeneration;
    const catalog = await readDisplayCatalog(expected);
    if (!catalog || generation !== catalogGeneration) return;
    const dated = new Map(catalog.shutdownDates);
    const visible = catalog.ids.filter(
      id => !shutdownHasTakenEffect(dated.get(id)),
    );
    const choices = new Set(visible);
    return {
      ids: visible,
      shutdownDate: id => dated.get(id),
      // Revalidation on Save is synchronous and invalidated even if the
      // account stays connected but a newer refresh removes this model.
      isCurrent: (id: string) =>
        generation === catalogGeneration &&
        expected === input.revision() &&
        choices.has(id) &&
        !shutdownHasTakenEffect(dated.get(id)),
    };
  }

  return {
    async loadDisplayModelCatalog(expected: number): Promise<string[]> {
      return (await loadDisplayModelCatalogProof(expected))?.ids ?? [];
    },
    loadDisplayModelCatalogProof,
    discoverModels: (signal: AbortSignal) => discover(signal, false),
    refreshDisplayModels: (signal: AbortSignal) => discover(signal, true),
  };
}
