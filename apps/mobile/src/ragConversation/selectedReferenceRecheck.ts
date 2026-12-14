import type { SavedBookmarkStamp } from '../storage/savedBookmarkIncarnations';

type Identity = Readonly<{
  owner: object;
  id: string;
  revision: string;
}>;

type Recording = Identity & { readonly kind: 'audio_recording' };
type Reference =
  | Recording
  | (Identity & Pick<SavedBookmarkStamp, 'kind' | 'incarnation' | 'savedAt'>);

/** Injected by the protected owner, never taken from a draft row. Return
 * the same opaque capability only while this exact registration is live.
 * Retire it on deletion, restore, loss of access or owner replacement. */
export type RecordingContinuity = (row: Recording) => symbol | null;

function proof(row: Recording, resolve?: RecordingContinuity) {
  try {
    const token = resolve?.(row);
    return typeof token === 'symbol' && Symbol.keyFor(token) === undefined
      ? token
      : null;
  } catch {
    return null;
  }
}

/** Compare metadata supplied by the protected source owner. A match is not
 * permission to read or send. A retired selection requires a new explicit pick. */
export function selectedReferenceRecheck(
  selected: Reference,
  resolve?: RecordingContinuity,
) {
  const { owner, kind, id, revision } = selected;
  const token =
    selected.kind === 'audio_recording' ? proof(selected, resolve) : null;
  const stamp =
    selected.kind === 'audio_recording'
      ? null
      : { incarnation: selected.incarnation, savedAt: selected.savedAt };
  let live = Boolean(
    owner &&
    id.trim() &&
    revision.trim() &&
    (stamp
      ? Number.isSafeInteger(stamp.incarnation) &&
        stamp.incarnation > 0 &&
        stamp.savedAt.trim()
      : token !== null),
  );
  return (current: Reference | null): boolean => {
    live =
      live &&
      current !== null &&
      current.owner === owner &&
      current.kind === kind &&
      current.id === id &&
      current.revision === revision &&
      (current.kind === 'audio_recording'
        ? token !== null && proof(current, resolve) === token
        : stamp !== null &&
          current.incarnation === stamp.incarnation &&
          current.savedAt === stamp.savedAt);
    return live;
  };
}
