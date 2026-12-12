import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import type { SettingsConsentReadServices } from '../../agent/execution/SettingsConsentReadServices';
import { settingsConsentRecipient } from '../../agent/execution/settingsConsentRecipient';
import { createEuropePmcMedicalEvidenceService } from '../../externalMedicalEvidence/europePmc';
import { settingsSearchGrants } from '../../agent/execution/settingsSearchGrants';

const epoch = 'synthetic-conversation-account';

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
      authorityGeneration: 'synthetic-conversation-generation',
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
    resolveTarget: async (slot, domain, target) => {
      const row = grants.find(entry => entry.domain === domain);
      return row
        ? {
            slot,
            domain,
            identity: { ...row.grant.identity, recipient: target.recipient },
            isCurrent: () => true,
          }
        : null;
    },
    readGrant: async (_slot, domain) =>
      grants.find(entry => entry.domain === domain)?.grant ?? null,
    readReviewGrant: async (_slot, domain) => {
      const row = grants.find(entry => entry.domain === domain);
      return row
        ? { status: 'present', grant: row.grant }
        : { status: 'unset' };
    },
  };
  return {
    deps: {
      resolveSelection: async () => ready,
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
