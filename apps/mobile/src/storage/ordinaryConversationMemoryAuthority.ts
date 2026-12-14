import type { SqlDatabase } from '@orot/storage';
import { createConsentAuthority } from '../agent/execution/consentAuthority';
import {
  createOrdinaryConversationMemoryEnrollmentStore,
  matchesOrdinaryConversationMemoryEnrollment,
  readOrdinaryConversationMemoryEnrollment,
  type DeviceMemoryEnrollmentScope,
} from './ordinaryConversationMemoryEnrollment';

/** The SQLite row is backed up; the authority owner must not migrate with it.
 * Activation is last, so interruption between the two durable writes is off. */
export function createOrdinaryConversationMemoryOwner<
  S extends DeviceMemoryEnrollmentScope = 'reply-preferences',
>(
  database: SqlDatabase,
  authority: ReturnType<typeof createConsentAuthority>,
  scope: S = 'reply-preferences' as S,
) {
  const enrollment = createOrdinaryConversationMemoryEnrollmentStore(
    database,
    scope,
  );
  let revision = 0;
  let observedRevision = 0;

  const revoke = async () => {
    const owner = ++revision;
    let revoked: Awaited<ReturnType<typeof authority.revoke>> | undefined;
    let error: unknown;
    try {
      revoked = await authority.revoke();
    } catch (caught) {
      error = caught;
    }
    if (owner !== revision) {
      if (error !== undefined) throw error;
      return false;
    }
    // Even if Keychain revocation fails, clear SQLite so future writes fail closed.
    if (error !== undefined) {
      try {
        const previous = await enrollment.read();
        await enrollment.replace(previous, null, () => owner === revision);
      } catch {
        /* Preserve the failed Keychain confirmation error after best-effort SQLite clear. */
      }
      throw error;
    }
    const previous = await enrollment.read();
    const cleared = await enrollment.replace(
      previous,
      null,
      () => owner === revision,
    );
    return !!cleared && owner === revision && revoked?.status === 'revoked';
  };

  async function capture(readEnrollment = enrollment.read) {
    const owner = revision;
    const observation = observedRevision;
    const isObserved = () =>
      owner === revision && observation === observedRevision;
    const invalidate = () => {
      if (isObserved()) observedRevision++;
    };
    let receipt;
    let durable;
    let witness: (() => boolean) | undefined;
    try {
      durable = await authority.current();
      if (!durable || !isObserved()) {
        invalidate();
        return;
      }
      witness = authority.witness(durable.generation);
      receipt = await readEnrollment();
    } catch (error) {
      invalidate();
      throw error;
    }
    const isCurrent = () => isObserved() && witness?.() === true;
    if (
      !isCurrent() ||
      !matchesOrdinaryConversationMemoryEnrollment(receipt, durable.generation)
    ) {
      // A newly observed unavailable or replaced owner invalidates old
      // receipts, even if the same device value is observed again later.
      invalidate();
      return;
    }
    return {
      database,
      scope,
      generation: receipt.generation,
      deviceEpoch: durable.generation,
      isCurrent,
      async confirmDevice() {
        if (!isCurrent()) return false;
        try {
          const latest = await authority.current();
          if (
            !latest ||
            latest.generation !== durable.generation ||
            !isCurrent()
          ) {
            invalidate();
            return false;
          }
          return true;
        } catch {
          invalidate();
          return false;
        }
      },
    };
  }

  return {
    async settingsEnrollmentIsOff() {
      return !(await enrollment.readForSettings()).enabled;
    },
    capture: () => capture(),
    captureForSettings: () => capture(enrollment.readForSettings),
    async enable(requestIsCurrent: () => boolean) {
      if (!requestIsCurrent()) return false;
      const owner = ++revision;
      const isCurrent = () => owner === revision && requestIsCurrent();
      const suspended = await authority.suspend();
      if (!isCurrent()) return false;
      const previous = await enrollment.read();
      if (!isCurrent()) return false;
      const bound = await enrollment.replace(
        previous,
        suspended.generation,
        isCurrent,
      );
      if (!bound || !isCurrent()) return false;
      // Re-read the committed receipt before and after authorizing. A SQL
      // receipt left behind after cancellation is inert while suspended.
      const boundIsCurrent = async () => {
        if (!isCurrent()) return false;
        const current = await readOrdinaryConversationMemoryEnrollment(
          database,
          scope,
        );
        return (
          isCurrent() &&
          current.generation === bound.generation &&
          matchesOrdinaryConversationMemoryEnrollment(
            current,
            suspended.generation,
          )
        );
      };
      return authority.complete(suspended, boundIsCurrent);
    },
    revoke,
  };
}
