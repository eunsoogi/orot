import type { SettingsVoicePairSelection } from '../src/storage/settingsVoicePairSelection';
import {
  parseCanonicalHealthBinding,
  type CanonicalHealthBinding,
} from '../src/voiceSettings/liveCanonicalHealthBinding';
import {
  databaseLibraryPath,
  isSQLCipher,
  open,
} from '../src/storage/officialDatabaseClient';
import {
  ACCESSIBLE,
  getGenericPassword,
  resetGenericPassword,
  setGenericPassword,
} from '../src/storage/deviceKeychain';
import type { ConsentAuthorityPersistence } from '../src/agent/execution/consentAuthority';
import type { ProviderSelectionStore } from '../src/providers/selection/types';

export const consentFixtureSlots = [
  'conversation',
  'calendar',
  'voice',
] as const;
type ConsentFixtureSlot = (typeof consentFixtureSlots)[number];

/** Exact UUID namespaces are the only resources this fixture can open or remove.
 * No application credential service, model catalog or normal database is consulted. */
export function consentFixtureIdentity(value: unknown) {
  if (
    typeof value !== 'string' ||
    !/^test-settings-consent-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(
      value,
    )
  )
    throw new Error('Settings consent fixture requires an isolated UUID');
  return value.toLowerCase();
}

export async function openSettingsConsentNativeStore(
  identifier: unknown,
  create: boolean,
) {
  const name = consentFixtureIdentity(identifier);
  if (!isSQLCipher())
    throw new Error('Settings consent fixture requires SQLCipher');
  const prefix = `com.orot.test.${name}`;
  const service = (suffix: string) => `${prefix}.${suffix}`;
  const write = async (suffix: string, value: unknown) => {
    const result = await setGenericPassword(
      'synthetic-settings-consent',
      JSON.stringify(value),
      {
        service: service(suffix),
        accessible: ACCESSIBLE.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      },
    );
    if (!result) throw new Error('Synthetic protected write failed');
  };
  const read = async (suffix: string): Promise<unknown> => {
    const row = await getGenericPassword({ service: service(suffix) });
    return row ? (JSON.parse(row.password) as unknown) : null;
  };
  let key = await read('database-key');
  if (create) {
    if (key !== null) throw new Error('Synthetic namespace already exists');
    const random = new Uint8Array(32);
    globalThis.crypto.getRandomValues(random);
    key = Array.from(random, byte => byte.toString(16).padStart(2, '0')).join(
      '',
    );
    await write('database-key', key);
  }
  if (typeof key !== 'string' || !/^[0-9a-f]{64}$/.test(key))
    throw new Error('Synthetic encryption key unavailable');
  const database = open({
    name: `${name}.db`,
    location: databaseLibraryPath(),
    encryptionKey: key,
  });
  const slotName = (slot: ConsentFixtureSlot) => {
    if (!consentFixtureSlots.includes(slot))
      throw new Error('Unknown synthetic slot');
    return slot;
  };
  return {
    database,
    authority(slot: ConsentFixtureSlot): ConsentAuthorityPersistence {
      const suffix = `authority-${slotName(slot)}`;
      return { read: () => read(suffix), write: value => write(suffix, value) };
    },
    voiceResponsesAuthority: {
      read: () => read('authority-voice-responses'),
      write: (value: unknown) => write('authority-voice-responses', value),
    },
    canonicalHealthAuthority: {
      read: () => read('authority-voice-responses-health-context'),
      write: (value: unknown) =>
        write('authority-voice-responses-health-context', value),
    },
    // This mirrors an already committed synthetic SQL pair/companion. It never
    // creates a grant and does not access normal credential services.
    async stageCanonicalNativeWitness(input: {
      pair: SettingsVoicePairSelection;
      companion: CanonicalHealthBinding;
      current: () => boolean;
    }) {
      const { pair, current } = input;
      const companion = parseCanonicalHealthBinding(input.companion);
      if (
        !current() ||
        !companion ||
        companion.legacyGeneration !== pair.responsesGeneration ||
        companion.credentialEpoch !== pair.credentialEpoch ||
        companion.backendModel !== pair.backendModel ||
        pair.speechModel !== 'gpt-live-1.1'
      )
        return false;
      await write('canonical-synthetic-health-binding', companion);
      if (!current()) return false;
      await write('canonical-synthetic-voice-settings', {
        apiKey: 'synthetic-live-' + name,
        credentialEpoch: pair.credentialEpoch,
        effectiveResponsesGeneration: pair.responsesGeneration,
        pairCandidates: [{ pair }],
      });
      if (!current()) return false;
      await write('canonical-synthetic-common-policy', {
        scope: 'selected-live-conversation-local-tools-v3',
        providerId: 'openai-live-responses',
        recipient: 'OpenAI Responses (Live)',
        backendModel: pair.backendModel,
        credentialEpoch: pair.credentialEpoch,
        generation: pair.responsesGeneration,
        grantID: pair.responsesGeneration + '-model',
        voiceGeneration: pair.voiceGeneration,
      });
      return current();
    },
    selection(slot: ConsentFixtureSlot): ProviderSelectionStore {
      const suffix = `selection-${slotName(slot)}`;
      return {
        async load() {
          const value = await read(suffix);
          if (value === null) return null;
          if (
            !value ||
            typeof value !== 'object' ||
            !('providerId' in value) ||
            !('modelId' in value) ||
            typeof value.providerId !== 'string' ||
            typeof value.modelId !== 'string'
          )
            throw new Error('Synthetic selection malformed');
          return { providerId: value.providerId, modelId: value.modelId };
        },
        save: value => write(suffix, value),
        async clear() {
          await resetGenericPassword({ service: service(suffix) });
        },
      };
    },
    // A separate synthetic epoch, never an API secret or normal credential service.
    recoveryCredential: {
      read: () => read('recovery-credential'),
      write: (value: string) => write('recovery-credential', value),
    },
    async close() {
      await database.closeAsync();
    },
    async remove() {
      await database.deleteSynthetic!();
      for (const slot of consentFixtureSlots) {
        await resetGenericPassword({ service: service(`authority-${slot}`) });
        await resetGenericPassword({ service: service(`selection-${slot}`) });
      }
      await resetGenericPassword({
        service: service('authority-voice-responses'),
      });
      for (const suffix of [
        'authority-voice-responses-health-context',
        'canonical-synthetic-health-binding',
        'canonical-synthetic-voice-settings',
        'canonical-synthetic-common-policy',
      ])
        await resetGenericPassword({ service: service(suffix) });
      await resetGenericPassword({ service: service('recovery-credential') });
      await resetGenericPassword({ service: service('database-key') });
    },
  };
}
