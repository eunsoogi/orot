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
  mealRecordsMayGo,
  subscribeMealRecordSharing,
} from './mealRecordSharing';
import {
  isSettingsOnlyExecutionConsent,
  markSettingsOnlyExecutionConsent,
} from './settingsOnlyExecutionConsent';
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

/** A port that only narrows `original` answers the same scope check and still
 * can never show a decision UI. */
export function keepSettingsConsent(
  original: ExecutionConsentPort,
  narrowed: ExecutionConsentPort,
) {
  const check = scopeCheckers.get(original);
  if (check) scopeCheckers.set(narrowed, check);
  if (isSettingsOnlyExecutionConsent(original))
    markSettingsOnlyExecutionConsent(narrowed);
  return narrowed;
}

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

/** Whether this stored consent of the owner names everything the request holds. */
const covers = (
  grant: SettingsConsentGrant,
  slot: Parameters<typeof isCatalogDomainPermission>[0],
  { domain, identity }: SettingsConsentOwner,
  catalogVersion: string,
  request: OutboundProcessingRequest,
) =>
  catalogVersion === SETTINGS_CONSENT_CATALOG_VERSION &&
  grant.permissions.every(permission =>
    isCatalogDomainPermission(slot, domain, permission, identity.providerId),
  ) &&
  settingsGrantCoversRequest(grant, identity, catalogVersion, request);

/** No prompt or cached execution verdict: each remote call rechecks its settings owner,
 * durable permission and exact payload. Source/deletion validation remains upstream.
 * The resolver must return null for pending/suspended/legacy or unavailable accounts.
 * A grant counts only while the overseas transfer row is selected. Withdrawing either
 * one raises the revision, which retires every earlier answer. */
export function createSettingsConsentAuthorization(input: {
  readonly catalogVersion: string;
  readonly resolveOwner: (
    request: OutboundProcessingRequest,
  ) => Promise<SettingsConsentOwner | null>;
  readonly readGrant: (
    slot: SettingsConsentSlot,
    domain: SettingsConsentDomain,
  ) => Promise<SettingsConsentGrant | null>;
  /** This and the next one only for an isolated fixture. */
  readonly overseasTransferSelected?: () => Promise<boolean>;
  readonly mealRecordSharing?: Parameters<typeof mealRecordsMayGo>[1];
}): ExecutionConsentPort {
  const selected = input.overseasTransferSelected ?? overseasTransferSelected;
  const mealsShared = (request: ScopeCheckInput) =>
    mealRecordsMayGo(request.consentScope, input.mealRecordSharing);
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
          !current() ||
          !covers(grant, slot, captured, input.catalogVersion, request)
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
          const stops = [
            captured.subscribeInvalidation?.(check),
            after.subscribeInvalidation?.(check),
            subscribeMealRecordSharing(check),
          ];
          return () => stops.forEach(stop => stop?.());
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
        current() &&
        owner.isCurrent() &&
        covers(grant, slot, owner, input.catalogVersion, probe),
      );
    } catch {
      return false;
    }
  });
  return reportOverseasRowRefusals(port);
}
