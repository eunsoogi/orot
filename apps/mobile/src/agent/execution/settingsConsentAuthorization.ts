import {
  isCatalogDomainPermission,
  SETTINGS_CONSENT_CATALOG_VERSION,
} from './settingsConsentCatalog';
import type {
  ExecutionConsentPort,
  OutboundProcessingRequest,
} from '@orot/agent-runtime';
import { consentSnapshot } from './consentSnapshot';
import { canReuseConsent, consentRevision } from './consentRevision';
import {
  refuseForOverseasRow,
  reportOverseasRowRefusals,
} from './overseasTransferRefusal';
import {
  mealRecordSharingWitness,
  subscribeMealRecordSharing,
} from './mealRecordSharing';
import { overseasTransferSelected } from './overseasTransferSelection';
import {
  sameSettingsIdentity,
  settingsGrantCoversRequest,
  type SettingsConsentGrant,
  type SettingsConsentIdentity,
} from './settingsConsentGrant';
import type {
  SettingsConsentDomain,
  SettingsConsentSlot,
} from '../../storage/settingsConsentStorage';

export interface SettingsConsentOwner {
  readonly slot: SettingsConsentSlot;
  readonly domain: SettingsConsentDomain;
  readonly identity: SettingsConsentIdentity;
  readonly isCurrent: () => boolean;
  /** Only the permission and the credential, whatever happens to the selection or
   * the request. Once false it stays false. */
  readonly permissionCurrent?: () => boolean;
  readonly subscribeInvalidation?: (listener: () => void) => () => void;
}
const permissions = new WeakMap<OutboundProcessingRequest, () => boolean>();
/** Whether the permission that let one request out still holds. It outlives the
 * request, so a feature can ask before it uses the answer. It approves nothing. */
export const settingsPermissionWitness = (request: OutboundProcessingRequest) =>
  permissions.get(request);

type ScopeCheckInput = Pick<
  OutboundProcessingRequest,
  | 'operationRunId'
  | 'providerId'
  | 'modelId'
  | 'recipient'
  | 'remoteProcessing'
  | 'consentScope'
  | 'allowedScope'
  | 'signal'
>;
const scopeCheckers = new WeakMap<
  ExecutionConsentPort,
  (request: ScopeCheckInput) => Promise<boolean>
>();

/** Read-only check of whether the saved consent grant covers a given scope
 * without dispatching a request or opening any prompt. For local models,
 * nothing leaves the device so no transfer consent is needed. */
export async function supportsSettingsConsentScope(
  port: ExecutionConsentPort,
  request: ScopeCheckInput,
): Promise<boolean> {
  if (!request.remoteProcessing) return !request.signal.aborted;
  const check = scopeCheckers.get(port);
  return check ? check(request) : false;
}

const sameOwner = (a: SettingsConsentOwner, b: SettingsConsentOwner | null) =>
  b !== null &&
  a.slot === b.slot &&
  a.domain === b.domain &&
  sameSettingsIdentity(a.identity, b.identity);

const inCatalog = (
  grant: SettingsConsentGrant,
  slot: Parameters<typeof isCatalogDomainPermission>[0],
  { domain, identity }: SettingsConsentOwner,
) =>
  grant.permissions.every(permission =>
    isCatalogDomainPermission(slot, domain, permission, identity.providerId),
  );

/** No prompt or cached execution verdict: each remote call rechecks its settings owner,
 * durable permission and exact payload. Source/deletion validation remains upstream.
 * The resolver must return null for pending/suspended/legacy or unavailable accounts.
 * A grant counts only while the overseas transfer row is selected. Unselecting it
 * resets the consent, so the revision retires every earlier answer. */
export function createSettingsConsentAuthorization(input: {
  readonly catalogVersion: string;
  readonly resolveOwner: (
    request: OutboundProcessingRequest,
  ) => Promise<SettingsConsentOwner | null>;
  readonly readGrant: (
    slot: SettingsConsentSlot,
    domain: SettingsConsentDomain,
  ) => Promise<SettingsConsentGrant | null>;
  /** Only for an isolated fixture. */
  readonly overseasTransferSelected?: () => Promise<boolean>;
  /** Only for an isolated fixture. */
  readonly mealRecordSharing?: typeof mealRecordSharingWitness;
}): ExecutionConsentPort {
  const selected = input.overseasTransferSelected ?? overseasTransferSelected;
  /** Meal records also need their switch, whatever the consent names. */
  const mealsShared = (request: ScopeCheckInput) =>
    request.consentScope?.dataCategories.includes('meal_records')
      ? (input.mealRecordSharing ?? mealRecordSharingWitness)()
      : Promise.resolve(() => true);
  const witnesses = new WeakMap<OutboundProcessingRequest, () => boolean>();
  const subscriptions = new WeakMap<
    OutboundProcessingRequest,
    (listener: () => void) => () => void
  >();
  const port: ExecutionConsentPort = {
    subscribeAuthorizationInvalidation(request, listener) {
      if (!request.remoteProcessing) return () => {};
      const subscribe = subscriptions.get(request);
      if (!subscribe || witnesses.get(request)?.() !== true) {
        listener();
        return () => {};
      }
      const stop = subscribe(listener);
      if (witnesses.get(request)?.() !== true) listener();
      return stop;
    },
    isAuthorizationCurrent(request) {
      if (!request.remoteProcessing) return !request.signal.aborted;
      try {
        return witnesses.get(request)?.() === true;
      } catch {
        return false;
      }
    },
    async authorize(request) {
      if (!request.remoteProcessing) return 'authorized';
      witnesses.delete(request);
      subscriptions.delete(request);
      const snapshot = consentSnapshot(request);
      const revision = consentRevision();
      const current = () =>
        Boolean(snapshot) &&
        !request.signal.aborted &&
        canReuseConsent() &&
        consentRevision() === revision &&
        consentSnapshot(request) === snapshot;
      if (!current()) return 'renewal_required';
      try {
        const owner = await input.resolveOwner(request);
        if (!owner || !current()) return 'renewal_required';
        // Copy primitives before awaiting; a mutable resolver result cannot alter this owner.
        const captured: SettingsConsentOwner = {
          slot: owner.slot,
          domain: owner.domain,
          identity: { ...owner.identity },
          isCurrent: owner.isCurrent,
          permissionCurrent: owner.permissionCurrent,
          subscribeInvalidation: owner.subscribeInvalidation,
        };
        const slot = captured.slot;
        // The dedicated Live companion cannot authorize a generic model request.
        if (slot === 'voice-responses-health-context')
          return 'renewal_required';
        const rowSelected = await selected();
        const shared = await mealsShared(request);
        const grant = await input.readGrant(slot, captured.domain);
        if (
          !grant ||
          !shared ||
          input.catalogVersion !== SETTINGS_CONSENT_CATALOG_VERSION ||
          !inCatalog(grant, slot, captured) ||
          !current() ||
          !settingsGrantCoversRequest(
            grant,
            captured.identity,
            input.catalogVersion,
            request,
          )
        )
          return 'renewal_required';
        const after = await input.resolveOwner(request);
        if (
          !current() ||
          !sameOwner(captured, after) ||
          !after ||
          !captured.isCurrent() ||
          !after.isCurrent() ||
          !shared()
        )
          return 'renewal_required';
        // Last, so that the row is known to be the only thing that is missing.
        if (!rowSelected) return refuseForOverseasRow(request);
        witnesses.set(
          request,
          () =>
            current() && captured.isCurrent() && after.isCurrent() && shared(),
        );
        permissions.set(
          request,
          () =>
            captured.permissionCurrent?.() !== false &&
            after.permissionCurrent?.() !== false,
        );
        subscriptions.set(request, listener => {
          const check = () => {
            if (witnesses.get(request)?.() !== true) listener();
          };
          const a = captured.subscribeInvalidation?.(check) ?? (() => {});
          const b = after.subscribeInvalidation?.(check) ?? (() => {});
          const c = subscribeMealRecordSharing(check);
          return () => {
            a();
            b();
            c();
          };
        });
        return 'authorized';
      } catch {
        // Storage/credential errors are not approval and never trigger a chat fallback modal.
        return 'renewal_required';
      }
    },
  };
  scopeCheckers.set(port, async request => {
    const revision = consentRevision();
    const current = () =>
      !request.signal.aborted &&
      canReuseConsent() &&
      consentRevision() === revision;
    if (!current()) return false;
    try {
      const probe: OutboundProcessingRequest = {
        ...request,
        payload: { messages: [] },
      };
      const owner = await input.resolveOwner(probe);
      if (!owner || !current() || !owner.isCurrent()) return false;
      const slot = owner.slot;
      if (slot === 'voice-responses-health-context') return false;
      if (!(await selected()) || !(await mealsShared(request))) return false;
      const grant = await input.readGrant(slot, owner.domain);
      return Boolean(
        grant &&
        input.catalogVersion === SETTINGS_CONSENT_CATALOG_VERSION &&
        inCatalog(grant, slot, owner) &&
        current() &&
        owner.isCurrent() &&
        settingsGrantCoversRequest(
          grant,
          owner.identity,
          input.catalogVersion,
          probe,
        ),
      );
    } catch {
      return false;
    }
  });
  return reportOverseasRowRefusals(port);
}
