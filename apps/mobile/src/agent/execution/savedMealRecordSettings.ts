import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import type { ProviderSelection } from '../../providers/selection/types';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import { settingsConsentRepository } from '../../storage/settingsConsentRepository';
import { commitSettingsConsent } from './commitSettingsConsent';
import { canReuseConsent, consentRevision } from './consentRevision';
import {
  mealRecordPermissionFor,
  mealRecordPermissions,
} from './conversationSettingsPermissions';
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
  settingsPermissionKey,
  type SettingsConsentGrant,
} from './settingsConsentGrant';
import { settingsConsentRecipient } from './settingsConsentRecipient';
import { settingsSearchGrants } from './settingsSearchGrants';

type SearchDomain = 'public-web' | 'medical-search';
const mealKeys = new Set(mealRecordPermissions.map(settingsPermissionKey));
const same = (left: ProviderSelection | null, right: ProviderSelection) =>
  left?.providerId === right.providerId && left.modelId === right.modelId;
const production = {
  read: productionSettingsConsentReadServices,
  selection: providerSelectionStore,
  authority: settingsConsentAuthority,
  repository: settingsConsentRepository,
  credential: settingsConsentCredential,
};

export type MealRecordSettingsServices = Pick<
  typeof production,
  'authority' | 'repository' | 'credential'
> & {
  readonly read: SettingsConsentReadServices;
  readonly selection: Pick<
    typeof providerSelectionStore,
    'load' | 'liveWitness' | 'subscribeChanges'
  >;
};

/** Open only the protected, already-saved conversation owner; never use pending or inferred model selections. */
export async function readSavedMealRecordSettings(
  signal: AbortSignal,
  services: MealRecordSettingsServices = production,
) {
  const { selection, read } = services;
  if (!read.resolveTarget || !read.readReviewGrant) return null;
  const revision = consentRevision();
  const live = selection.liveWitness();
  const saved = await selection.load();
  const recipient = saved && settingsConsentRecipient(saved.providerId);
  if (!saved || !recipient || !live?.() || !canReuseConsent() || signal.aborted)
    return null;
  const credential = await services.credential(saved.providerId);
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
  const retained = model.permissions.filter(
    row => !mealKeys.has(settingsPermissionKey(row)),
  );
  const permitted = new Set(
    retained.flatMap(row => {
      const exact = mealRecordPermissionFor(row);
      return exact ? [settingsPermissionKey(exact)] : [];
    }),
  );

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
    // A superseded row can remain on disk; no new generation is issued for it.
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
  const existing = new Set(model.permissions.map(settingsPermissionKey));
  // A partial historical grant can authorize the exact existing rows. It can
  // only be removed here, not upgraded into all enabled purposes.
  const count = [...mealKeys].filter(key => existing.has(key)).length;
  if (!isCurrent()) return null;
  const enabled = count === mealKeys.size;
  const partial = count > 0 && !enabled;
  const canChange = (next: boolean) =>
    !searchFault &&
    (next ? count === 0 && permitted.size === mealKeys.size : count > 0);
  const write = async (next: boolean, reviewed: () => boolean) => {
    if (!canChange(next) || !isCurrent() || !reviewed()) return false;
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
        permissions: next ? [...retained, ...mealRecordPermissions] : retained,
      }),
      additionalGrants: generation =>
        additional.map(row => ({
          domain: row.domain,
          grant: update(row.grant, generation),
        })),
      // This is a permission edit, not a model selection write. Rechecks, not save.
      saveSelection: async () => {
        if (!(await selectionCurrent()))
          throw new Error('Settings model changed');
      },
      isSelectionCurrent: selectionCurrent,
      isPreviousSelectionCurrent: selectionCurrent,
      isCredentialCurrent: async () => {
        const current = await services.credential(saved.providerId);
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
    enabled,
    partial,
    searchFault,
    canChange,
    selected: saved,
    recipient,
    isCurrent,
    subscribe: owner.subscribeInvalidation,
    write,
  };
}

export function subscribeSavedMealRecordSettings(
  listener: () => void,
  settled?: () => void,
) {
  return providerSelectionStore.subscribeChanges(listener, settled);
}
