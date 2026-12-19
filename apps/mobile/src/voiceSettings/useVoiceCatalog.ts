import { t } from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { useModelSettingsServices } from '../agent/execution/ModelSettingsServices';
import { voiceModels } from './voiceModels';
import { voiceSettingsStore as productionVoiceStore } from './voiceSettingsStore';
import { supportedVoiceModelIds } from './voiceCatalogDisplayStore';
import { isLiveResponsesBackend } from './liveResponsesSettingsIdentity';
import { readOpenAiLiveCatalog } from './openAiLiveCatalog';

const isSpeechModel = (id: string) =>
  voiceModels.some(model => model.mode === 'openai-api' && model.id === id);

const errors: Record<string, string> = {
  access: t('modelSettings.accessError'),
  'rate-limit': t('modelSettings.rateLimitError'),
  network: t('modelSettings.networkError'),
  'account-changed': t('modelSettings.accountChanged'),
};
/** Opening Settings reads only the current account's durable display hints.
 * Only a successful explicit refresh authorizes fresh selection/save. */
export function useVoiceCatalog() {
  const { voice: voiceSettingsStore } = useModelSettingsServices();
  const [connected, setConnected] = useState(false);
  const [ids, setIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [statusCopy, setStatusCopy] = useState<{
    message: string;
    actionRequired?: true;
  }>({ message: t('modelSettings.checkingAccount') });
  const [fresh, setFresh] = useState(false);
  const owner = useRef(voiceSettingsStore);
  const revision = useRef<number | null>(null);
  const generation = useRef(0);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => {
    let alive = true;
    owner.current = voiceSettingsStore;
    // Equal numeric revisions from a different service owner are not the same account.
    revision.current = null;
    setConnected(false);
    setFresh(false);
    setIds([]);
    const load = async () => {
      const request = ++generation.current;
      controller.current?.abort();
      setBusy(false);
      try {
        const status = await voiceSettingsStore.accountStatus();
        if (!alive || request !== generation.current) return;
        setConnected(status.connected);
        if (revision.current !== status.revision || !status.connected) {
          revision.current = status.revision;
          setIds([]);
          setFresh(false);
          setStatusCopy({
            message: status.connected
              ? t('modelSettings.refreshAccountModels')
              : t('modelSettings.registerApiKey'),
          });
          if (status.connected) {
            // Cold display uses only the same owner's last successful catalog.
            const shared = voiceSettingsStore === productionVoiceStore;
            const stock = shared
              ? await readOpenAiLiveCatalog(status.revision).catch(
                  () => undefined,
                )
              : undefined;
            const saved = shared
              ? stock?.ids.filter(stock.current)
              : await voiceSettingsStore
                  .loadDisplayModelCatalog?.(status.revision)
                  ?.catch(() => []);
            if (
              alive &&
              request === generation.current &&
              revision.current === status.revision &&
              voiceSettingsStore.accountRevisionMatches?.(status.revision) ===
                true
            )
              setIds(supportedVoiceModelIds(saved ?? []));
          }
        }
      } catch {
        if (!alive || request !== generation.current) return;
        revision.current = null;
        setConnected(false);
        setIds([]);
        setFresh(false);
        // A passive owner read is not a catalogue refresh result.
        setStatusCopy({ message: t('modelSettings.accountReadFailed') });
      }
    };
    load();
    const unsubscribe = voiceSettingsStore.subscribe(() => {
      if (
        revision.current !== null &&
        voiceSettingsStore.accountRevisionMatches?.(revision.current) !== true
      ) {
        // Retire the old owner's choices before the next keychain read settles.
        revision.current = null;
        setConnected(false);
        setIds([]);
        setFresh(false);
        setStatusCopy({ message: t('modelSettings.checkingAccount') });
      }
      load();
    });
    // These refs are request state, not a mounted DOM/native node. Invalidate all
    // outstanding callbacks on unmount, even if a transport ignores cancellation.
    const invalidate = () => {
      generation.current += 1;
      controller.current?.abort();
    };
    const stopSettlement =
      voiceSettingsStore === productionVoiceStore
        ? productionVoiceStore.subscribeOpenAiCatalogSettlement?.(
            settlement => {
              const current = revision.current;
              if (
                current === null ||
                !productionVoiceStore.accountRevisionMatches(current)
              )
                return;
              if (settlement.denied) {
                // A shared denial retires discovery, not saved voice preferences.
                invalidate();
                setBusy(false);
                setFresh(false);
                setStatusCopy({ message: errors.access, actionRequired: true });
              }
              setIds(items => items.filter(settlement.retains));
            },
          )
        : undefined;
    return () => {
      alive = false;
      invalidate();
      stopSettlement?.();
      unsubscribe();
    };
  }, [voiceSettingsStore]);
  const refresh = async () => {
    if (
      owner.current !== voiceSettingsStore ||
      busy ||
      !connected ||
      revision.current === null
    )
      return;
    const request = ++generation.current;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setFresh(false);
    setStatusCopy({ message: t('modelSettings.loadingModels') });
    const timeout = setTimeout(() => {
      if (request !== generation.current) return;
      // Expire this refresh even if the account service ignores cancellation.
      generation.current += 1;
      abort.abort();
      setBusy(false);
      setStatusCopy({ message: errors.network, actionRequired: true });
    }, 15000);
    try {
      const current = () =>
        !abort.signal.aborted &&
        request === generation.current &&
        owner.current === voiceSettingsStore;
      const result = await (voiceSettingsStore === productionVoiceStore
        ? productionVoiceStore.refreshMenuResponsesCatalog(
            abort.signal,
            current,
          )
        : voiceSettingsStore.discoverModels(abort.signal));
      if (request !== generation.current) return;
      if (result.revision !== revision.current)
        throw new Error('account-changed');
      // Keep both approved subsets from the same explicit account refresh.
      const shared = voiceSettingsStore === productionVoiceStore;
      const stock = shared
        ? await readOpenAiLiveCatalog(result.revision)
        : undefined;
      if (!current()) return;
      const supported = shared
        ? stock?.ids.filter(stock.current)
        : supportedVoiceModelIds(result.ids);
      if (!supported) throw new Error('account-changed');
      setIds(supported);
      setFresh(true);
      setStatusCopy(
        supported.some(isSpeechModel)
          ? { message: t('modelSettings.modelListNotice') }
          : {
              message: t('modelSettings.noSupportedVoice'),
              actionRequired: true,
            },
      );
    } catch (error) {
      if (request !== generation.current) return;
      setStatusCopy({
        message:
          errors[error instanceof Error ? error.message : ''] ??
          t('modelSettings.modelLoadFailed'),
        actionRequired: true,
      });
    } finally {
      clearTimeout(timeout);
      if (request === generation.current) setBusy(false);
    }
  };
  const currentOwner = owner.current === voiceSettingsStore;
  return {
    connected: currentOwner && connected,
    ids: currentOwner ? ids.filter(isSpeechModel) : [],
    toolIds: currentOwner ? ids.filter(isLiveResponsesBackend) : [],
    busy,
    fresh: currentOwner && fresh,
    message: statusCopy.message,
    issue:
      currentOwner && statusCopy.actionRequired
        ? statusCopy.message
        : undefined,
    refresh,
    revision: currentOwner ? revision.current : null,
  };
}
