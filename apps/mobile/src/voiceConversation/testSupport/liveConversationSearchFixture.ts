import { SETTINGS_CONSENT_CATALOG_VERSION } from '../../agent/execution/settingsConsentCatalog';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { liveResponsesCommonToolsV5Permissions } from '../../voiceSettings/liveResponsesSettingsIdentity';
import type { witness } from './fakeLiveCommonNative';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import type { SettingsConsentReadServices } from '../../agent/execution/SettingsConsentReadServices';
import { settingsConsentRecipient } from '../../agent/execution/settingsConsentRecipient';
import { createEuropePmcMedicalEvidenceService } from '../../externalMedicalEvidence/europePmc';
import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
import { settingsSearchGrants } from '../../agent/execution/settingsSearchGrants';

const epoch = 'synthetic-conversation-account';
const generation = 'synthetic-conversation-generation';

export function searchFixture(choices: { web: boolean; medical: boolean }) {
  const { selected, search } = publicEvidenceFixture();
  const recipient = settingsConsentRecipient(selected.provider.id)!;
  const ready = {
    ...selected,
    recipient,
    option: { ...selected.option, modelId: selected.modelId },
  };
  const grants = settingsSearchGrants(
    {
      providerId: selected.provider.id,
      modelId: selected.modelId,
      authorityGeneration: generation,
      credentialEpoch: epoch,
      recipient,
    },
    choices,
  );
  let denied = false;
  let changedRecipient = false;
  const resolveOwner = jest.fn<
    ReturnType<SettingsConsentReadServices['resolveOwner']>,
    Parameters<SettingsConsentReadServices['resolveOwner']>
  >(async request => {
    const domain =
      request.providerId === 'europe-pmc' ? 'medical-search' : 'public-web';
    const matching = grants.find(row => row.domain === domain);
    if (!matching || denied) return null;
    return {
      slot: 'conversation',
      domain,
      identity: {
        ...matching.grant.identity,
        recipient: changedRecipient
          ? 'Changed destination'
          : matching.grant.identity.recipient,
      },
      isCurrent: () => !denied && !changedRecipient,
    };
  });
  const literature = jest.fn(async (_url: string) => ({
    ok: true,
    status: 200,
    json: async () => ({
      resultList: {
        result: [
          {
            id: '123',
            source: 'MED',
            title: 'Synthetic study',
            abstractText: 'Synthetic public abstract',
          },
        ],
      },
    }),
  }));
  const services: SettingsConsentReadServices = {
    resolveOwner,
    readGrant: async (_slot, domain) =>
      grants.find(entry => entry.domain === domain)?.grant ?? null,
  };
  return {
    deps: {
      resolveSelection: jest.fn(
        async (): Promise<SelectedAiResolution> => ready,
      ),
      readSelection: async () => ready.selection,
      authority: () => ({
        current: async () => ({
          version: 1 as const,
          status: 'active' as const,
          generation,
        }),
        witness: () => () => true,
      }),
      selectionWitness: () => () => true,
      credential: async () => ({
        epoch,
        isCurrent: () => true,
        subscribe: () => () => {},
      }),
      services,
      literature: () =>
        createEuropePmcMedicalEvidenceService({ fetcher: literature }),
    },
    search,
    literature,
    resolveOwner,
    deny: () => {
      denied = true;
    },
    changeRecipient: () => {
      changedRecipient = true;
    },
  };
}

/** Stores the consent of a Live connection with every common tool allowed.
 * The test mocks `settingsConsentRepository`. */
export function allowLiveCommonTools(
  owner: Pick<
    typeof witness,
    'backendModel' | 'generation' | 'credentialEpoch'
  >,
) {
  jest.mocked(settingsConsentRepository).mockResolvedValue({
    read: async () => ({
      version: 1,
      catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
      identity: {
        providerId: 'openai-live-responses',
        recipient: 'OpenAI Responses (Live)',
        modelId: owner.backendModel,
        authorityGeneration: owner.generation,
        credentialEpoch: owner.credentialEpoch,
      },
      permissions: liveResponsesCommonToolsV5Permissions,
    }),
  } as unknown as Awaited<ReturnType<typeof settingsConsentRepository>>);
}
