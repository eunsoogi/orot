import { getGenericPassword } from '../storage/deviceKeychain';
import { writeVoiceCatalogCache } from './writeVoiceCatalogCache';
import {
  createVoiceCatalogMembership,
  type VoiceCatalogDates,
  type VoiceCatalogSettlement,
} from './voiceCatalogMembership';
import { isResponsesCatalogModelId } from '../providers/openAiResponses/openAiResponsesIdentity';
import { modelLifecycleDates } from '../providers/openAiResponses/openAiModelLifecycle';
import {
  discoverApiModels,
  OpenAiCatalogAccessDenied,
} from './voiceApiModelCatalog';
import { liveModel } from './liveVoicePreferences';
import { isLiveResponsesBackend } from './liveResponsesSettingsIdentity';
import type { StoredVoiceSettings } from './voiceSettingsTypes';

type CatalogOwner = { revision: number; apiKey: string; epoch?: string };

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
    ({ revision: number; epoch: string } & VoiceCatalogDates) | undefined;
  const membership = createVoiceCatalogMembership(input.revision);
  const snapshot = async () => {
    await input.settle();
    const revision = input.revision();
    const record = await input.read();
    return { revision, apiKey: record.apiKey, epoch: record.credentialEpoch };
  };
  let refreshSequence = 0;
  let retirePriorCache = false;
  const settlements = new Set<(settlement: VoiceCatalogSettlement) => void>();
  const shared = input.catalogPurpose === 'meal-menu';
  async function remember(
    owner: CatalogOwner & { epoch: string },
    catalog: VoiceCatalogDates,
    current: () => boolean,
    denied: boolean,
  ) {
    const { revision, apiKey, epoch } = owner;
    const body = JSON.stringify({ version: 1, epoch, ...catalog });
    const fitsCache = body.length <= maxCache;
    if (!fitsCache && !shared) throw new Error('invalid');
    const admitted = () => current() && revision === input.revision();
    let accepted = false;
    await input
      .enqueue(async () => {
        if (!admitted()) return;
        const record = await input.read();
        if (
          !admitted() ||
          record.apiKey !== apiKey ||
          record.credentialEpoch !== epoch
        )
          return;
        accepted = true;
        if (shared) {
          menuCatalog = { revision, epoch, ...catalog };
          const { settlement, retiresPrior } = membership.accept(
            revision,
            catalog,
            denied,
          );
          retirePriorCache ||= retiresPrior;
          // Publish only after the exact account settles; UI cannot veto proof.
          for (const listener of settlements) {
            try {
              listener(settlement);
            } catch {
              /* One view cannot prevent other views from retiring rows. */
            }
          }
        }
        const cacheSettled = await writeVoiceCatalogCache(
          service,
          cacheAccount,
          fitsCache ? body : undefined,
          retirePriorCache,
        );
        if (cacheSettled) retirePriorCache = false;
      })
      .catch(() => {});
    return accepted;
  }

  async function discover(
    signal: AbortSignal,
    persist: boolean,
    routeCurrent = () => true,
  ) {
    const ticket = persist && shared ? ++refreshSequence : undefined;
    const current = () =>
      !signal.aborted &&
      routeCurrent() &&
      (ticket === undefined || refreshSequence === ticket);
    let observed: CatalogOwner | undefined;
    let result: Awaited<ReturnType<typeof discoverApiModels>>;
    try {
      result = await discoverApiModels(
        signal,
        async () => (observed = await snapshot()),
        async revision => {
          await input.settle();
          return current() && input.revision() === revision;
        },
        shared ? isResponsesCatalogModelId : undefined,
      );
    } catch (error) {
      if (
        ticket !== undefined &&
        error instanceof OpenAiCatalogAccessDenied &&
        observed?.epoch
      ) {
        await remember(
          { ...observed, epoch: observed.epoch },
          { ids: [] },
          current,
          true,
        );
      }
      throw error;
    }
    if (persist && observed?.epoch) {
      const ids = acceptedIds(result.ids);
      const accepted = new Set(ids);
      const shutdownDates = result.shutdownDates?.filter(([id]) =>
        accepted.has(id),
      );
      const saved = await remember(
        { ...observed, epoch: observed.epoch },
        { ids, shutdownDates },
        current,
        false,
      );
      if (shared && !saved) throw new Error('account-changed');
    }
    await input.settle();
    if (!current() || input.revision() !== result.revision)
      throw new Error('account-changed');
    return result;
  }
  async function readDisplayCatalog(
    expected: number,
  ): Promise<VoiceCatalogDates | undefined> {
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

  async function loadDisplayModelCatalogProof(expected: number) {
    const stamp = shared ? membership.stamp() : undefined;
    const catalog = await readDisplayCatalog(expected);
    return catalog && membership.proof(expected, catalog, stamp);
  }

  return {
    async loadDisplayModelCatalog(expected: number): Promise<string[]> {
      return (await loadDisplayModelCatalogProof(expected))?.ids ?? [];
    },
    loadDisplayModelCatalogProof,
    subscribeSettlement(
      listener: (settlement: VoiceCatalogSettlement) => void,
    ) {
      settlements.add(listener);
      return () => {
        settlements.delete(listener);
      };
    },
    discoverModels: (signal: AbortSignal) => discover(signal, false),
    refreshDisplayModels: (signal: AbortSignal, current?: () => boolean) =>
      discover(signal, true, current),
  };
}
