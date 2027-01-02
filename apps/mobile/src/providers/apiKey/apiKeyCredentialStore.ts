import {
  ACCESSIBLE,
  getGenericPassword,
  resetGenericPassword,
  setGenericPassword,
} from '../../storage/deviceKeychain';
import { createConsentGeneration } from '../../agent/execution/consentGeneration';
import { createCredentialMutationOwner } from '../../agent/execution/credentialMutation';
import { validAnthropicWorkspaceScope } from './anthropicWorkspaceScope';
import type {
  ApiKeyProviderDescriptor,
  AnthropicWorkspaceScope,
} from './apiKeyProviderTypes';

const keychainAccount = 'api-key-credential';

interface StoredApiKey {
  readonly apiKey: string;
  readonly credentialEpoch: string;
  readonly anthropicWorkspace?: AnthropicWorkspaceScope;
}

/** Keys are printable ASCII without whitespace; the bound matches the OpenAI key panel. */
export function isAcceptableApiKey(value: string): boolean {
  return (
    value.length > 0 && value.length <= 4096 && /^[\x21-\x7e]+$/.test(value)
  );
}

function parseStored(password: string): StoredApiKey {
  const parsed = JSON.parse(password) as Partial<StoredApiKey> | null;
  if (
    !parsed ||
    typeof parsed.apiKey !== 'string' ||
    !isAcceptableApiKey(parsed.apiKey) ||
    typeof parsed.credentialEpoch !== 'string' ||
    !/^[a-f0-9]{64}$/.test(parsed.credentialEpoch) ||
    (parsed.anthropicWorkspace !== undefined &&
      !validAnthropicWorkspaceScope(parsed.anthropicWorkspace))
  )
    throw new Error('API credential unavailable');
  return {
    apiKey: parsed.apiKey,
    credentialEpoch: parsed.credentialEpoch,
    ...(parsed.anthropicWorkspace && {
      anthropicWorkspace: {
        organizationId: parsed.anthropicWorkspace.organizationId,
        workspaceId: parsed.anthropicWorkspace.workspaceId,
      },
    }),
  };
}

export interface ApiKeyConsentCredential {
  readonly epoch: string;
  readonly anthropicWorkspace?: AnthropicWorkspaceScope;
  isCurrent(): boolean;
  subscribe(listener: () => void): () => void;
}

/** Per-vendor credential owner. The key and its non-secret consent epoch share one
 * device-only Keychain item, so a key replacement always yields a new epoch and any
 * earlier data-transfer grant for that vendor stops matching. The key is returned only
 * to the request builder that sends it; it never enters React state, errors or logs. */
export function createApiKeyCredentialStore(
  descriptor: ApiKeyProviderDescriptor,
) {
  const service = descriptor.keychainService;
  const mutation = createCredentialMutationOwner();
  let queue: Promise<unknown> = Promise.resolve();
  const serialize = <T>(work: () => Promise<T>): Promise<T> => {
    const next = queue.catch(() => undefined).then(work);
    queue = next;
    return next;
  };
  const read = async (): Promise<StoredApiKey | null> => {
    const stored = await getGenericPassword({ service });
    const value = stored ? parseStored(stored.password) : null;
    if (descriptor.id !== 'anthropic-api' && value?.anthropicWorkspace)
      throw new Error('API credential unavailable');
    return value;
  };
  const write = (
    apiKey: string | null,
    anthropicWorkspace?: AnthropicWorkspaceScope,
  ) => {
    // Invalidate in-flight requests and grants before the first asynchronous step.
    const finish = mutation.begin();
    return serialize(async () => {
      if (apiKey === null) {
        const removed = await resetGenericPassword({ service });
        // A false acknowledgement is not proof of absence. The stored state wins.
        if (!removed && (await read()))
          throw new Error('API credential could not be removed');
        return;
      }
      const value: StoredApiKey = {
        apiKey,
        credentialEpoch: createConsentGeneration(),
        ...(anthropicWorkspace && { anthropicWorkspace }),
      };
      const saved = await setGenericPassword(
        keychainAccount,
        JSON.stringify(value),
        {
          service,
          accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        },
      );
      if (!saved) throw new Error('API credential could not be saved');
    }).finally(finish);
  };

  return {
    descriptor,
    async status(): Promise<{ readonly connected: boolean }> {
      return serialize(async () => ({ connected: (await read()) !== null }));
    },
    saveKey(
      key: string,
      anthropicWorkspace?: AnthropicWorkspaceScope,
    ): Promise<void> {
      const apiKey = key.trim();
      if (
        !isAcceptableApiKey(apiKey) ||
        (anthropicWorkspace !== undefined &&
          (descriptor.id !== 'anthropic-api' ||
            !validAnthropicWorkspaceScope(anthropicWorkspace)))
      )
        return Promise.reject(new Error('Invalid API credential'));
      return write(
        apiKey,
        anthropicWorkspace && {
          organizationId: anthropicWorkspace.organizationId,
          workspaceId: anthropicWorkspace.workspaceId,
        },
      );
    },
    removeKey(): Promise<void> {
      return write(null);
    },
    /** Resolves the consent identity without exposing the key. */
    async consentCredential(): Promise<ApiKeyConsentCredential | null> {
      const witness = mutation.capture();
      if (!witness) return null;
      const stored = await serialize(read).catch(() => null);
      if (!stored || !witness()) return null;
      return {
        epoch: stored.credentialEpoch,
        ...(stored.anthropicWorkspace && {
          anthropicWorkspace: stored.anthropicWorkspace,
        }),
        isCurrent: witness,
        subscribe: listener => mutation.subscribe(listener),
      };
    },
    /** Reads the key for one outbound request. When an epoch is given, a replaced key
     * is refused, so a request approved for one key never goes out with another. */
    async requestKey(expectedEpoch?: string): Promise<string | null> {
      const witness = mutation.capture();
      if (!witness) return null;
      const stored = await serialize(read).catch(() => null);
      if (
        !stored ||
        !witness() ||
        (expectedEpoch !== undefined &&
          stored.credentialEpoch !== expectedEpoch)
      )
        return null;
      return stored.apiKey;
    },
    subscribe(listener: () => void, settled?: () => void): () => void {
      return mutation.subscribe(listener, settled);
    },
    /** Witness for settings review: a key change during review aborts it. */
    credentialMutation: {
      capture: () => mutation.capture(),
      subscribe: (listener: () => void) => mutation.subscribe(listener),
    },
  };
}

export type ApiKeyCredentialStore = ReturnType<
  typeof createApiKeyCredentialStore
>;

const stores = new Map<string, ApiKeyCredentialStore>();

/** One owner per vendor for the app lifetime, so mutation witnesses are shared. */
export function apiKeyCredentialStore(
  descriptor: ApiKeyProviderDescriptor,
): ApiKeyCredentialStore {
  let store = stores.get(descriptor.id);
  if (!store) {
    store = createApiKeyCredentialStore(descriptor);
    stores.set(descriptor.id, store);
  }
  return store;
}
