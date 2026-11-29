import type { SqlDatabase } from '@orot/storage';
import {
  readOwnedSentPhoto,
  type SentPhotoLease,
} from '../storage/ownedSentPhotoReceipt';
import type { OwnedColdPhotoDisplay } from './ownedColdPhotoDisplay';

type ExactPhotoDisplay = Readonly<{
  database: SqlDatabase;
  lease: SentPhotoLease;
  displaySession: number;
  photoReplyId: string;
  signal: AbortSignal;
  current: () => boolean;
  /** The checked native bridge must independently re-prove this exact session,
   * reply, file, enrollment, protection epoch and one-image render loan. */
  borrow: (
    request: Readonly<{
      lease: SentPhotoLease;
      photoReplyId: string;
      fileId: string;
    }>,
    signal: AbortSignal,
  ) => Promise<string | undefined>;
}>;

/** Connect one already-owned archived row to its SQL-authorized native loan.
 * Signal must retire on native lock, deletion, lease/account loss or replacement,
 * even if a later matching-looking route becomes available. */
export function createProtectedColdPhotoDisplay(
  owner: ExactPhotoDisplay,
): OwnedColdPhotoDisplay {
  const { database, displaySession, photoReplyId, signal } = owner;
  const lease = Object.freeze({ ...owner.lease });
  const generation = Object.freeze({});
  const current = () => !signal.aborted && owner.current() === true;
  const admits = (candidate: string) => candidate === photoReplyId && current();
  return {
    sessionId: displaySession,
    generation,
    signal,
    current,
    admits,
    async read(candidate, request) {
      const eligible = () => !request.aborted && admits(candidate);
      const jpeg = await readOwnedSentPhoto(
        database,
        lease,
        candidate,
        eligible,
        ({ fileId }) => owner.borrow({ lease, photoReplyId, fileId }, request),
      );
      return jpeg && eligible()
        ? { photoReplyId, generation, jpegs: Object.freeze([jpeg]) }
        : null;
    },
  };
}
