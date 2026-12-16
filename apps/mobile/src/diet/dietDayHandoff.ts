import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import type { DietDay, DietRepository } from './dietRepository';
import type { DietSession } from './dietSession';

export type DietDayAdmission = {
  readonly day: DietDay;
  readonly didPresent: () => void;
  readonly current: () => boolean;
  readonly end: () => void;
  readonly subscribe: (listener: () => void) => () => void;
};
type Offer = DietDayAdmission & {
  readonly adopt: () => boolean;
  readonly repository: DietRepository;
  readonly date: string;
  readonly revision: number;
};
const offered = new WeakMap<DietSession, Offer>();
const owners = new WeakMap<DietDay, () => boolean>();

/** Bind the exact SQL result, not a later repository or a second connection. */
export function recordDietDayOwner(day: DietDay, current: () => boolean) {
  owners.set(day, current);
}

/** Whether the already-loaded day still belongs to the same canonical store.
 * Legacy injected data has no handoff witness and keeps its ordinary read path. */
export function dietDayOwnerCurrent(day: DietDay): boolean {
  return owners.get(day)?.() !== false;
}

/** Reuse only the already-loaded committed day; this never opens storage or reads photos. */
export function prepareDietDayOffer(
  session: DietSession,
  repository: DietRepository,
  date: string,
  revision: number,
) {
  let offer: Offer | undefined;
  const protection = createNativeProtectedDataWitness();
  if (protection?.isForeground() !== true) return;
  let active = true;
  let proof = false;
  let adopted = false;
  let displayed = false;
  const stops: (() => void)[] = [];
  const listeners = new Set<() => void>();
  const end = () => {
    if (!active) return;
    active = false;
    if (offer && offered.get(session) === offer) offered.delete(session);
    for (const stop of stops) {
      try {
        stop();
      } catch {
        // Native disposal cannot prevent the consumer from withdrawing.
      }
    }
    for (const listener of listeners) listener();
    listeners.clear();
  };
  const subscribe = (dispose: () => void) => {
    if (active) stops.push(dispose);
    else dispose();
  };
  try {
    subscribe(
      protection.subscribeToLoss(() => {
        // A pending handoff cannot cross a lock. Once committed, the same
        // day remains visible until its data or database ownership changes.
        if (!displayed) end();
      }),
    );
    const phase = subscribeToAppStateChanges(status => {
      if (!adopted && status !== 'active') end();
    });
    subscribe(() => phase.remove());
    subscribe(subscribeLocalDataClear(end));
    subscribe(subscribeLocalSourceDeletion(end, 'local'));
    subscribe(
      session.subscribe(() => {
        if (!displayed && session.getState().revision !== revision) end();
      }),
    );
  } catch {
    end();
    return;
  }
  return {
    // Once taken, only the display owner may release the committed receipt.
    end: () => {
      if (!adopted) end();
    },
    publish(day: DietDay, availability?: Promise<boolean>) {
      if (!active || adopted) return;
      const owner = owners.get(day);
      if (!owner?.()) return end();
      const current = () =>
        active &&
        proof &&
        (adopted || protection.isForeground()) &&
        (displayed || session.getState().revision === revision) &&
        owner();
      const candidate: Offer = {
        repository,
        date,
        revision,
        day,
        current,
        adopt() {
          if (!current()) return false;
          adopted = true;
          return true;
        },
        didPresent() {
          displayed = true;
        },
        end,
        subscribe(listener) {
          if (!active) return () => {};
          listeners.add(listener);
          return () => {
            listeners.delete(listener);
          };
        },
      };
      (availability ?? protection.confirmAvailable())
        .then(available => {
          proof = available;
          if (!current()) return end();
          offered.get(session)?.end();
          offer = candidate;
          offered.set(session, candidate);
        })
        .catch(end);
    },
  };
}

export function takeDietDay(
  session: DietSession,
  repository: DietRepository,
  date: string,
  revision: number,
) {
  const offer = offered.get(session);
  if (
    !offer ||
    offer.repository !== repository ||
    offer.date !== date ||
    offer.revision !== revision
  )
    return;
  // Delete the slot once, but the consumer must own the witness and its
  // revocation listeners until its published view leaves or is replaced.
  offered.delete(session);
  if (offer.adopt()) return offer;
  offer.end();
}
