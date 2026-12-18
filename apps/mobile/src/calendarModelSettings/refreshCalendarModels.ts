import type { MutableRefObject } from 'react';
import type { ProviderSelectionOption } from '../providers/selection/types';
import type { ModelSettingsServices } from '../agent/execution/ModelSettingsServices';
import { calendarCatalogIds } from './calendarCatalogCache';
import { t } from '../i18n';
import { voiceSettingsStore } from '../voiceSettings/voiceSettingsStore';
import { readOpenAiDecisionsWitness } from '../providers/calendarDecisions/openAiDecisionsCatalog';

/** Catalog discovery publishes only to its captured owner generation; no grant or verdict is reused. */
export async function refreshCalendarModels(input: {
  services: ModelSettingsServices;
  generation: MutableRefObject<number>;
  controller: MutableRefObject<AbortController | null>;
  accountRevision: MutableRefObject<number | null>;
  setRefreshing(value: boolean): void;
  setApiOptions(value: ProviderSelectionOption[]): void;
  setDisplayedApiOptions(value: ProviderSelectionOption[]): void;
  setMessage(value: string): void;
}) {
  const {
    generation,
    controller,
    accountRevision,
    setRefreshing,
    setApiOptions,
    setDisplayedApiOptions,
    setMessage,
  } = input;
  const request = ++generation.current;
  controller.current?.abort();
  setRefreshing(true);
  setApiOptions([]);
  accountRevision.current = null;
  const abort = new AbortController();
  controller.current = abort;
  const timeout = setTimeout(() => abort.abort(), 15000);
  try {
    const voice = input.services.voice;
    const current = () =>
      request === generation.current && !abort.signal.aborted;
    if (!current()) return;
    const result = await (voice === voiceSettingsStore
      ? voiceSettingsStore.refreshMenuResponsesCatalog(abort.signal, current)
      : voice.discoverModels(abort.signal));
    if (!current()) return;
    const account = await voice.accountStatus();
    if (
      !current() ||
      !account.connected ||
      account.revision !== result.revision
    )
      return;
    accountRevision.current = result.revision;
    const catalog =
      voice === voiceSettingsStore
        ? await readOpenAiDecisionsWitness(result.revision, 'adoption')
        : undefined;
    if (!current()) return;
    const supported =
      voice === voiceSettingsStore && !catalog?.()
        ? []
        : calendarCatalogIds(result.ids);
    const options = supported.map(id =>
      input.services.calendarOption(id, result.revision, catalog),
    );
    setApiOptions(options);
    setDisplayedApiOptions(options);
    setMessage(supported.length ? '' : t('modelSettings.noDecisionModels'));
  } catch {
    if (request === generation.current)
      setMessage(t('modelSettings.modelLoadFailed'));
  } finally {
    clearTimeout(timeout);
    if (request === generation.current) setRefreshing(false);
  }
}
