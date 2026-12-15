import type { SqlDatabase } from '@orot/storage';

declare const admissionBrand: unique symbol;
export type ConversationRequestAdmission = Readonly<{
  readonly [admissionBrand]: true;
}>;
type AdmittedIdentity = Readonly<{
  requestId: string;
  sessionId: string;
  version: number;
  createdAt: string;
  generation: number;
}>;
type Owner = {
  database: SqlDatabase;
  identity: AdmittedIdentity;
  claimed?: true;
};
const owners = new WeakMap<object, Owner>();
declare const hideBrand: unique symbol;
export type ConversationRequestHideOperation = Readonly<{
  readonly [hideBrand]: true;
}>;
type HideOwner = {
  readonly database: SqlDatabase;
  readonly identity: AdmittedIdentity;
  readonly signal: AbortSignal;
  readonly current: () => boolean;
};
const operations = new WeakMap<object, HideOwner>();

/** Called only by the canonical transaction after its exact request INSERT. */
export function retainConversationRequestAdmission(
  database: SqlDatabase,
  input: Omit<AdmittedIdentity, 'version' | 'generation' | 'requestId'> & {
    id: string;
    sessionVersion: number;
  },
  generation: unknown,
): ConversationRequestAdmission | undefined {
  if (
    typeof generation !== 'number' ||
    !Number.isSafeInteger(generation) ||
    generation < 0
  )
    return;
  const {
    id: requestId,
    sessionVersion: version,
    sessionId,
    createdAt,
  } = input;
  const identity = { requestId, version, sessionId, createdAt, generation };
  const receipt = Object.freeze({}) as ConversationRequestAdmission;
  owners.set(receipt, { database, identity: Object.freeze(identity) });
  return receipt;
}

/** Bind the old checkpoint to one live, already admitted app Hide operation.
 * The owning caller must abort on route retirement, including ABA. */
export function bindConversationRequestHide(
  database: SqlDatabase,
  receipt: ConversationRequestAdmission,
  signal: AbortSignal,
  current: () => boolean,
): ConversationRequestHideOperation | undefined {
  const owner = owners.get(receipt);
  if (
    !owner ||
    owner.database !== database ||
    owner.claimed ||
    signal.aborted ||
    !current() ||
    signal.aborted
  )
    return;
  owner.claimed = true;
  const operation = Object.freeze({}) as ConversationRequestHideOperation;
  operations.set(operation, {
    database,
    identity: owner.identity,
    signal,
    current,
  });
  return operation;
}

export function takeConversationRequestHide(
  database: SqlDatabase,
  operation: ConversationRequestHideOperation,
) {
  const owner = operations.get(operation);
  if (!owner || owner.database !== database) return;
  operations.delete(operation);
  const isCurrent = () =>
    !owner.signal.aborted && owner.current() && !owner.signal.aborted;
  return isCurrent() ? { ...owner.identity, isCurrent } : undefined;
}

export function publishConversationRequestAdmission(
  receipt: ConversationRequestAdmission | undefined,
  listener: ((receipt: ConversationRequestAdmission) => void) | undefined,
) {
  if (!receipt) return;
  try {
    listener?.(receipt);
  } catch {
    // A lost receipt cannot change a committed checkpoint or grant retry.
  }
}

export function readOwnedHideGeneration(
  database: SqlDatabase,
  operation: ConversationRequestHideOperation,
) {
  const owner = operations.get(operation);
  return owner?.database === database ? owner.identity.generation : undefined;
}

export function readOriginalRequestAdmission(
  database: SqlDatabase,
  receipt: ConversationRequestAdmission,
) {
  const owner = owners.get(receipt);
  return owner?.database === database ? owner.identity : undefined;
}
