import {
  ACCESSIBLE,
  getGenericPassword,
  resetGenericPassword,
  setGenericPassword,
} from '../../storage/deviceKeychain';
import type { ApiKeyConsentCredential } from './apiKeyCredentialStore';
import type {
  ApiKeyProviderDescriptor,
  ApiModelSummary,
} from './apiKeyProviderTypes';
import { isRecord, isSafeModelId } from './wireJson';
import { declaredPositiveReportMaximum } from '@orot/model-runtime';
import { declaredContextWindow } from '../selection/contextWindow';

const cacheOwner = 'api-key-model-catalog';
const upperBound = 65_536;
type Snapshot = { epoch: string; models: readonly ApiModelSummary[] };
type State = {
  sequence: number;
  revision: number;
  memory?: Snapshot;
  write?: Promise<boolean>;
  blocked: boolean;
};
const states = new Map<string, State>();

function stateFor(service: string) {
  let state = states.get(service);
  if (!state) {
    state = { sequence: 0, revision: 0, blocked: false };
    states.set(service, state);
  }
  return state;
}

function cacheFor(descriptor: ApiKeyProviderDescriptor) {
  return descriptor.keychainService + '.model-catalog.v1';
}

function shape(
  value: unknown,
  includeCapabilities: boolean,
): ApiModelSummary | undefined {
  if (
    !isRecord(value) ||
    !isSafeModelId(value.id) ||
    typeof value.displayName !== 'string' ||
    !value.displayName.trim() ||
    value.displayName.length > 200
  )
    return;
  return {
    id: value.id,
    displayName: value.displayName,
    ...(includeCapabilities &&
    (value.lifecycle === 'active' || value.lifecycle === 'deprecated')
      ? { lifecycle: value.lifecycle }
      : {}),
    ...declaredContextWindow(value.contextWindowTokens),
    ...(includeCapabilities
      ? declaredPositiveReportMaximum(value.reportOutputMaximum)
      : {}),
    // These are positive facts from the vendor list, not execution grants.
    ...(includeCapabilities && value.directPhoto === true
      ? { directPhoto: true as const }
      : {}),
    ...(includeCapabilities && value.structuredPhoto === true
      ? { structuredPhoto: true as const }
      : {}),
    ...(includeCapabilities && value.publicSearch === true
      ? { publicSearch: true as const }
      : {}),
  };
}

function rows(value: unknown, includeCapabilities: boolean) {
  if (!Array.isArray(value)) return;
  const clean: ApiModelSummary[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    const model = shape(entry, includeCapabilities);
    if (!model || seen.has(model.id)) return;
    seen.add(model.id);
    clean.push(model);
  }
  return clean;
}

function writeSnapshot(service: string, body: string) {
  return setGenericPassword(cacheOwner, body, {
    service,
    accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  });
}

/** Store only raw account rows and a durable credential epoch, never the key,
 * proof of tool/modality support, generation authorization, or data grants. */
export function beginApiKeyAccountCatalogRefresh(
  descriptor: ApiKeyProviderDescriptor,
  credential: ApiKeyConsentCredential,
  signal?: AbortSignal,
) {
  const service = cacheFor(descriptor);
  const state = stateFor(service);
  const sequence = ++state.sequence;
  const current = () =>
    credential.isCurrent() && state.sequence === sequence && !signal?.aborted;
  function remember(models: readonly ApiModelSummary[]) {
    const clean = rows(models, descriptor.id === 'anthropic-api');
    if (!clean) return Promise.resolve(false);
    const next = { epoch: credential.epoch, models: clean };
    const body = JSON.stringify(next);
    if (body.length > upperBound) return Promise.resolve(false);
    const write = (state.write ?? Promise.resolve(false))
      .then(async () => {
        if (!current()) return false;
        const wasBlocked = state.blocked;
        state.revision += 1;
        state.blocked = true;
        try {
          const previous = await getGenericPassword({ service });
          if (!current()) {
            state.blocked = wasBlocked;
            return false;
          }
          if (!(await writeSnapshot(service, body))) return false;
          if (!current()) {
            // A late Keychain completion must not be the next launch's proof.
            const restored =
              previous && previous.username === cacheOwner
                ? await writeSnapshot(service, previous.password)
                : await resetGenericPassword({ service });
            state.blocked = wasBlocked || !restored;
            return false;
          }
          state.memory = next;
          state.blocked = false;
          return true;
        } catch {
          return false;
        }
      })
      .finally(() => {
        if (state.write === write) state.write = undefined;
      });
    state.write = write;
    return write;
  }
  return { current, remember };
}

export async function readApiKeyAccountCatalog(
  descriptor: ApiKeyProviderDescriptor,
  credential: ApiKeyConsentCredential,
) {
  const service = cacheFor(descriptor);
  const state = stateFor(service);
  await state.write;
  const revision = state.revision;
  const isCurrent = () =>
    credential.isCurrent() &&
    revision === state.revision &&
    !state.write &&
    !state.blocked;
  if (!isCurrent()) return;
  const memory = state.memory;
  if (memory?.epoch === credential.epoch)
    return { models: memory.models, isCurrent };
  const item = await getGenericPassword({ service }).catch(
    () => false as const,
  );
  if (
    !isCurrent() ||
    !item ||
    item.username !== cacheOwner ||
    item.password.length > upperBound
  )
    return;
  let decoded: unknown;
  try {
    decoded = JSON.parse(item.password);
  } catch {
    return;
  }
  if (
    !isRecord(decoded) ||
    decoded.epoch !== credential.epoch ||
    !Array.isArray(decoded.models)
  )
    return;
  const models = rows(decoded.models, descriptor.id === 'anthropic-api');
  return models && isCurrent() ? { models, isCurrent } : undefined;
}

/** A selected-model observation cannot cross the start or commit of a newer
 * full inventory. A refresh already fetching pages can still settle while
 * the exact-model lookup is in flight. */
export function captureApiKeyCatalogSequence(
  descriptor: ApiKeyProviderDescriptor,
) {
  const state = stateFor(cacheFor(descriptor));
  const { sequence, revision } = state;
  return () =>
    sequence === state.sequence && revision === state.revision && !state.write;
}
