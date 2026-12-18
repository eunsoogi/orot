import { isLiveResponsesBackend } from './liveResponsesSettingsIdentity';
import { liveModel } from './liveVoicePreferences';
import { apiCredentialMutation } from './voiceConsentIdentity';
import { voiceSettingsStore } from './voiceSettingsStore';

/** The shared successful account snapshot provides availability and lifecycle.
 * The existing Live and managed Responses contracts still define which routes
 * this app actually implements; catalog membership cannot grant microphone use. */
export async function readOpenAiLiveCatalog(revision: number) {
  const owner = apiCredentialMutation.capture();
  if (!owner) return;
  const catalog =
    await voiceSettingsStore.loadMenuResponsesCatalogProof(revision);
  if (
    !catalog ||
    !owner() ||
    !voiceSettingsStore.accountRevisionMatches(revision)
  )
    return;
  const current = (id: string) =>
    owner() &&
    (id === liveModel || isLiveResponsesBackend(id)) &&
    catalog.isCurrent(id);
  return { ids: catalog.ids.filter(current), current };
}

/** A delegate selected explicitly must pass alongside the speech model. */
export async function readOpenAiLivePairWitness(
  revision: number,
  speech: string,
  backend?: string,
) {
  if (
    speech !== liveModel ||
    (backend !== undefined && !isLiveResponsesBackend(backend))
  )
    return;
  const catalog = await readOpenAiLiveCatalog(revision).catch(() => undefined);
  const current = () =>
    catalog?.current(speech) === true &&
    (backend === undefined || catalog.current(backend));
  return current() ? current : undefined;
}

/** Runtime delegate reproof is separate from displaying historical settings. */
export async function readOpenAiLiveDelegateWitness(backend: string) {
  const account = await voiceSettingsStore.accountStatus();
  return account.connected
    ? await readOpenAiLivePairWitness(account.revision, liveModel, backend)
    : undefined;
}
