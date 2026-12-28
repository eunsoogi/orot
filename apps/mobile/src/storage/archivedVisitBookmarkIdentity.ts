import { fingerprintText } from '../aiFeatures/integration/evidenceUtils';

type Identity = Readonly<{
  id: string;
  sessionId: string;
  createdAt: string;
  revision: string;
  /** Absent when the stored turn names no visit. */
  appointmentId?: string;
}>;

export type ArchivedVisitBookmarkIdentity = Identity;

/** Process-local display receipt; neither model data nor a bookmark permission. */
export type ArchivedVisitBookmarkMarker = Readonly<{ key: number }>;
const issued = new WeakMap<
  ArchivedVisitBookmarkMarker,
  Identity & { version: number }
>();
let nextKey = 0;

/** Hash an already-loaded archive row without loading external sources.
 * Passive archive list reads may supply a transaction-maintained derived digest
 * from conversation_visit_result_digests; explicit protected open always omits
 * cachedDigest and verifies the exact result_json bytes directly. */
export function archivedVisitRevision(
  serialized: unknown,
  cachedDigest?: unknown,
) {
  if (typeof serialized !== 'string') return undefined;
  if (typeof cachedDigest === 'string' && cachedDigest.length > 0)
    return cachedDigest;
  return fingerprintText(serialized);
}

export function bindArchivedVisitBookmark(
  identity: Identity,
  version: number,
): ArchivedVisitBookmarkMarker {
  const marker = Object.freeze({ key: ++nextKey });
  issued.set(marker, Object.freeze({ ...identity, version }));
  return marker;
}

export function archivedVisitBookmarkOriginal(
  marker: ArchivedVisitBookmarkMarker,
  lease: { readonly id: string; readonly version: number },
) {
  const original = issued.get(marker);
  return original?.sessionId === lease.id && original.version === lease.version
    ? original
    : undefined;
}

/** The visit that the questions of a card belong to. Names no conversation, so
 * cards of one visit are found across conversations. */
export const archivedVisitBookmarkAppointment = (
  marker: ArchivedVisitBookmarkMarker,
) => issued.get(marker)?.appointmentId;

/** The visit that a stored turn names, for its marker. */
export function storedVisitId(visit: unknown): { appointmentId?: string } {
  const id = (visit as { appointmentId?: unknown } | null)?.appointmentId;
  return typeof id === 'string' && id ? { appointmentId: id } : {};
}

/** A display receipt holds no archive bytes or write permission. Its owner can
 * retire on a new row, source, database or unmount; a later display is distinct. */
type DisplayReceipt = Readonly<{ current: () => boolean }>;
const displayed = new WeakMap<ArchivedVisitBookmarkMarker, DisplayReceipt>();

export function bindDisplayedArchivedVisitBookmark(
  marker: ArchivedVisitBookmarkMarker | undefined,
  visible: Readonly<{ questions: readonly unknown[] }> | null | undefined,
  settled: Readonly<{ current?: () => boolean }>,
) {
  const owner = settled.current;
  if (
    !marker ||
    !issued.has(marker) ||
    !visible?.questions.length ||
    !owner?.()
  )
    return;
  const receipt = Object.freeze({
    current: () => settled.current === owner && owner(),
  });
  displayed.set(marker, receipt);
  return () => {
    if (displayed.get(marker) === receipt) displayed.delete(marker);
  };
}

export function displayedArchivedVisitBookmark(
  marker: ArchivedVisitBookmarkMarker,
) {
  const receipt = displayed.get(marker);
  return receipt?.current() ? receipt : undefined;
}
