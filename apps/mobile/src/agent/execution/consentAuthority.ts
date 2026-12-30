import {
  createConsentAuthorityState,
  parseConsentAuthorityState as parse,
  type ConsentAuthorityState,
} from './consentAuthorityState';
import { createSignal } from '../../storage/createSignal';
export type { ConsentAuthorityState };
export interface ConsentAuthorityPersistence {
  read(): Promise<unknown>;
  write(state: ConsentAuthorityState): Promise<void>;
}
/** Serializes only this captured authority owner, not all storage or provider work.
 * A durable suspension precedes credential mutation; a durable revocation precedes grant
 * cleanup. Failed writes remain blocked in this process and report failure. If the first
 * durable write fails, restart persistence cannot be promised. */
export function createConsentAuthority(
  persistence: ConsentAuthorityPersistence,
  newGeneration: () => string,
) {
  let tail: Promise<unknown> = Promise.resolve();
  let blocked = false;
  let revision = 0;
  let observedGeneration: string | null = null;
  const observers = createSignal();
  /** Every witness ends and every observer hears it before anything is awaited. */
  const retire = () => {
    revision += 1;
    observedGeneration = null;
    observers.notify();
  };
  const serialized = <T>(work: (owner: number) => Promise<T>) => {
    const owner = revision + 1;
    blocked = true;
    retire();
    const next = tail.catch(() => undefined).then(() => work(owner));
    tail = next;
    return next;
  };
  const transition = (status: ConsentAuthorityState['status']) =>
    serialized(async () => {
      blocked = true;
      const next = createConsentAuthorityState(newGeneration(), status);
      await persistence.write(next);
      blocked = status !== 'active';
      return next;
    });
  /** Distinguish confirmed opt-out or absence from changing or inaccessible authority. */
  async function reviewState(observeActive: boolean | 'presentation') {
    const pending = tail;
    const captured = revision;
    await pending;
    const raw = await persistence.read();
    const current = () => pending === tail && captured === revision;
    if (!current()) return null;
    if (raw === null && !blocked) return { kind: 'unset', current } as const;
    const state = parse(raw);
    if (!state) return null;
    if (state.status === 'active' && observeActive !== false) {
      if (blocked) return null;
      if (observeActive === true) observedGeneration = state.generation;
    }
    return {
      kind: state.status,
      generation: state.generation,
      current: () =>
        current() &&
        (state.status !== 'active' ||
          (!blocked &&
            (observeActive === 'presentation' ||
              observedGeneration === state.generation))),
    } as const;
  }
  return {
    reviewState: (observeActive = true) => reviewState(observeActive),
    /** Observe consent for a local Settings read without issuing a dispatch witness. */
    reviewPresentationState: () => reviewState('presentation'),
    subscribe: observers.subscribe,
    async current(): Promise<ConsentAuthorityState | null> {
      await tail.catch(() => undefined);
      if (blocked) return null;
      const owner = tail;
      const state = parse(await persistence.read());
      if (blocked || owner !== tail || state?.status !== 'active') return null;
      observedGeneration = state.generation;
      return state;
    },
    /** Review-only proof of denied authority. A failed read/mutation is not an
     * unchecked setting, and this witness cannot authorize provider dispatch. */
    async reviewInactive(): Promise<(() => boolean) | null> {
      try {
        const state = await reviewState(false);
        return state &&
          (state.kind === 'suspended' || state.kind === 'revoked') &&
          state.current()
          ? state.current
          : null;
      } catch {
        return null;
      }
    },
    /** Synchronous dispatch fence issued only after current() read the durable owner.
     * Any queued mutation invalidates it immediately, before native storage awaits. */
    witness(generation: string): () => boolean {
      const captured = revision;
      const issued = !blocked && observedGeneration === generation;
      return () =>
        issued &&
        !blocked &&
        captured === revision &&
        observedGeneration === generation;
    },
    /** First grant only: absent storage is not a malformed or revoked authority, and a
     * read-only refresh never calls this. A second owner binds while suspended. */
    initializeMissing(
      stillValid: () => Promise<boolean>,
      bind?: (generation: string) => Promise<boolean>,
    ) {
      return serialized(async owner => {
        const raw = await persistence.read();
        if (raw !== null) {
          blocked = owner !== revision || parse(raw)?.status !== 'active';
          return false;
        }
        if (!(await stillValid()) || owner !== revision) return false;
        if ((await persistence.read()) !== null) return false;
        const active = createConsentAuthorityState(newGeneration(), 'active');
        const suspended = { ...active, status: 'suspended' } as const;
        if (bind) {
          await persistence.write(suspended);
          if (!(await bind(active.generation)) || owner !== revision)
            return false;
        }
        await persistence.write(active);
        if (!(await stillValid()) || owner !== revision) {
          await persistence.write(suspended);
          return false;
        }
        blocked = false;
        return true;
      });
    },
    /** Stops the work that holds this consent now. What is stored does not change. */
    interrupt: retire,
    suspend: () => transition('suspended'),
    /** Check old generation and capture rollback provenance in the same queue operation. */
    suspendForJointReplacement(valid: () => boolean, expected?: string) {
      return serialized(async owner => {
        const raw = await persistence.read();
        const previous = parse(raw);
        const active = previous?.status === 'active' ? previous : null;
        if (
          !valid() ||
          owner !== revision ||
          (expected !== undefined && active?.generation !== expected) ||
          (raw !== null && !previous)
        ) {
          blocked = owner !== revision || !active;
          throw new Error('Consent authority owner unavailable');
        }
        const next = createConsentAuthorityState(newGeneration(), 'suspended');
        if (next.generation === previous?.generation)
          throw new Error('Consent authority identity unavailable');
        await persistence.write(next);
        return { prior: active, next };
      });
    },
    revoke: () => transition('revoked'),
    activate: () => transition('active'),
    /** Activation is last: committed grant rows remain unusable while suspended.
     * The production composition must reuse this captured owner for all mutations. */
    complete(
      suspension: ConsentAuthorityState,
      stillValid: () => Promise<boolean>,
    ) {
      return serialized(async owner => {
        blocked = true;
        const current = parse(await persistence.read());
        if (
          current?.status !== 'suspended' ||
          current.generation !== suspension.generation ||
          !(await stillValid()) ||
          owner !== revision
        )
          return false;
        const after = parse(await persistence.read());
        if (
          after?.status !== 'suspended' ||
          after.generation !== suspension.generation
        )
          return false;
        const active: ConsentAuthorityState = { ...after, status: 'active' };
        await persistence.write(active);
        if (!(await stillValid()) || owner !== revision) {
          // Preserve an unavailable durable state when ownership changed during the write.
          await persistence.write({ ...active, status: 'suspended' });
          return false;
        }
        blocked = false;
        return true;
      });
    },
    /** Reject a late failed settings operation without changing a newer owner. */
    suspendCurrent(generation: string) {
      return serialized(async () => {
        const current = parse(await persistence.read());
        if (current?.generation !== generation) {
          blocked = current?.status !== 'active';
          return;
        }
        await persistence.write({ ...current, status: 'suspended' });
        blocked = true;
      });
    },
    /** Cancellation may restore an old grant only with a separately proven unchanged
     * credential principal, and only if this exact suspension still owns the state. */
    restore(
      suspension: ConsentAuthorityState,
      prior: ConsentAuthorityState,
      unchanged: () => Promise<boolean>,
    ) {
      return serialized(async owner => {
        blocked = true;
        const current = parse(await persistence.read());
        if (
          current?.status !== 'suspended' ||
          current.generation !== suspension.generation ||
          prior.status !== 'active' ||
          !parse(prior) ||
          !(await unchanged()) ||
          owner !== revision
        )
          return false;
        // Re-read after the asynchronous credential proof to reject a newer durable owner.
        const after = parse(await persistence.read());
        if (
          after?.status !== 'suspended' ||
          after.generation !== suspension.generation
        )
          return false;
        await persistence.write(prior);
        if (owner !== revision) return false;
        blocked = false;
        return true;
      });
    },
  };
}
