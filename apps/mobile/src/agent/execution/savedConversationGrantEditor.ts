import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import type { ProviderSelection } from '../../providers/selection/types';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { commitSettingsConsent } from './commitSettingsConsent';
import { canReuseConsent, consentRevision } from './consentRevision';
import { matchesSavedSearchGrant } from './savedModelSearchChoices';
import {
  productionSettingsConsentReadServices,
  type SettingsConsentReadServices,
} from './SettingsConsentReadServices';
import {
  isCatalogDomainPermission,
  publicSearchSettingsPermissions,
  SETTINGS_CONSENT_CATALOG_VERSION,
} from './settingsConsentCatalog';
import { settingsConsentCredential } from './settingsConsentCredential';
import {
  sameSettingsIdentity,
  type SettingsConsentGrant,
  type SettingsConsentPermission,
} from './settingsConsentGrant';
import { settingsConsentRecipient } from './settingsConsentRecipient';
import { settingsSearchGrants } from './settingsSearchGrants';

type SearchDomain = 'public-web' | 'medical-search';
const same = (left: ProviderSelection | null, right: ProviderSelection) =>
  left?.providerId === right.providerId && left.modelId === right.modelId;

export const productionConversationGrantEditorServices = {
  read: productionSettingsConsentReadServices,
  selection: providerSelectionStore,
  authority: settingsConsentAuthority,
  repository: settingsConsentRepository,
  credential: settingsConsentCredential,
};

export type ConversationGrantEditorServices = Pick<
  typeof productionConversationGrantEditorServices,
  'authority' | 'repository' | 'credential'
> & {
  readonly read: SettingsConsentReadServices;
  readonly selection: Pick<
    typeof providerSelectionStore,
    'load' | 'liveWitness' | 'subscribeChanges'
  >;
};

/** Opens the already-saved conversation model grant and its matching search
 * grants for an in-place permission update, without altering model selection. */
export async function openSavedConversationGrantEditor(
  signal: AbortSignal,
  services: ConversationGrantEditorServices = productionConversationGrantEditorServices,
) {
  const { selection, read } = services;
  if (!read.resolveTarget || !read.readReviewGrant) return null;
  const revision = consentRevision();
  const live = selection.liveWitness();
  const saved = await selection.load();
  const recipient = saved && settingsConsentRecipient(saved.providerId);
  if (!saved || !recipient || !live?.() || !canReuseConsent() || signal.aborted)
    return null;
  const credential = await services.credential(saved.providerId, false);
  if (!credential || !credential.isCurrent()) return null;
  const owner = await read.resolveTarget('conversation', 'model', {
    ...saved,
    recipient,
    signal,
    selected: saved,
  });
  if (
    !owner ||
    owner.slot !== 'conversation' ||
    owner.domain !== 'model' ||
    !same(owner.identity, saved) ||
    owner.identity.recipient !== recipient ||
    owner.identity.credentialEpoch !== credential.epoch
  )
    return null;
  const requestCurrent = () =>
    !signal.aborted &&
    live() &&
    credential.isCurrent() &&
    canReuseConsent() &&
    consentRevision() === revision;
  const isCurrent = () => requestCurrent() && owner.isCurrent();
  const modelRead = await read.readReviewGrant('conversation', 'model');
  if (modelRead.status !== 'present' || !isCurrent()) return null;
  const model = modelRead.grant;
  if (
    !sameSettingsIdentity(model.identity, owner.identity) ||
    model.catalogVersion !== SETTINGS_CONSENT_CATALOG_VERSION ||
    !model.permissions.every(permission =>
      isCatalogDomainPermission(
        'conversation',
        'model',
        permission,
        saved.providerId,
      ),
    )
  )
    return null;
  const additional: { domain: SearchDomain; grant: SettingsConsentGrant }[] =
    [];
  let searchFault = false;
  for (const expected of settingsSearchGrants(owner.identity, {
    web: true,
    medical: true,
  })) {
    const row = await read
      .readReviewGrant('conversation', expected.domain)
      .catch(() => ({ status: 'unreadable' as const }));
    if (!isCurrent()) return null;
    if (row.status === 'unreadable') {
      searchFault = true;
      break;
    }
    if (row.status !== 'present') continue;
    if (
      row.grant.identity.authorityGeneration !==
      owner.identity.authorityGeneration
    )
      continue;
    const permission =
      expected.domain === 'public-web'
        ? publicSearchSettingsPermissions.web
        : publicSearchSettingsPermissions.medical;
    if (
      !matchesSavedSearchGrant(row.grant, expected.grant.identity, permission)
    ) {
      searchFault = true;
      break;
    }
    additional.push({ domain: expected.domain, grant: row.grant });
  }
  if (!isCurrent()) return null;
  const commitPermissions = async (
    nextPermissions: readonly SettingsConsentPermission[],
    reviewed: () => boolean,
  ) => {
    if (searchFault || !isCurrent() || !reviewed()) return false;
    const grants = await services.repository();
    if (!isCurrent() || !reviewed()) return false;
    const selectionCurrent = async () =>
      requestCurrent() &&
      same(await selection.load(), saved) &&
      requestCurrent();
    const update = (
      grant: SettingsConsentGrant,
      generation: string,
    ): SettingsConsentGrant => ({
      ...grant,
      identity: { ...grant.identity, authorityGeneration: generation },
    });
    await commitSettingsConsent({
      slot: 'conversation',
      expectedGeneration: owner.identity.authorityGeneration,
      authority: services.authority('conversation'),
      grants,
      makeGrant: generation => ({
        ...update(model, generation),
        permissions: [...nextPermissions],
      }),
      additionalGrants: generation =>
        additional.map(row => ({
          domain: row.domain,
          grant: update(row.grant, generation),
        })),
      // Permission edit, not a model selection write: rechecks without saving selection.
      saveSelection: async () => {
        if (!(await selectionCurrent()))
          throw new Error('Settings model changed');
      },
      isSelectionCurrent: selectionCurrent,
      isPreviousSelectionCurrent: selectionCurrent,
      isCredentialCurrent: async () => {
        const current = await services.credential(saved.providerId, false);
        return (
          current?.epoch === credential.epoch &&
          current.isCurrent() &&
          credential.isCurrent()
        );
      },
      isRequestCurrent: () => requestCurrent() && reviewed(),
      signal,
    });
    return true;
  };
  return {
    saved,
    recipient,
    owner,
    model,
    searchFault,
    isCurrent,
    requestCurrent,
    credential,
    subscribe(listener: () => void) {
      const check = () => {
        if (!isCurrent()) listener();
      };
      const a = selection.subscribeChanges(check);
      const b = owner.subscribeInvalidation?.(check) ?? (() => {});
      const c = credential.subscribe?.(check) ?? (() => {});
      return () => {
        a();
        b();
        c();
      };
    },
    commitPermissions,
  };
}
