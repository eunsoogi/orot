import type { GeneratedReportDetail } from './types';
import type { createConversationArtifactStorage } from '../storage/conversationArtifactStorage';
import type { ConversationArtifact } from '../storage/conversationArtifactTypes';
import { readPossibilityPhotoSources } from '../diseaseHypotheses/possibilityPhotoSources';
import { ownedPossibilityPhotoDisplay } from '../aiFeatures/integration/ownedPossibilityPhotoDisplay';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';

/** Only a canonical saved original and its current protected reader can
 * offer photos. Reopen the same immutable report and its photo revision. */
export function savedConversationPossibilityPhotos<
  T extends GeneratedReportDetail,
>(
  detail: T,
  saved: ConversationArtifact,
  storage: Pick<
    ReturnType<typeof createConversationArtifactStorage>,
    'readSavedPossibilityDetail'
  >,
  proof: {
    current(): boolean;
    confirm(): Promise<boolean | null>;
    renderCurrent(): boolean;
  },
  dataCurrent: () => boolean,
  sessionVersion: number,
): T {
  const current = () => dataCurrent() && proof.renderCurrent();
  const archivedPossibilityPhotos = displayCanonicalPossibilityPhotos(
    saved,
    current,
    async signal =>
      (
        await storage.readSavedPossibilityDetail({
          artifactId: saved.id,
          createdAt: saved.createdAt,
          lease: { id: saved.sessionId, version: sessionVersion },
          current: () => !signal.aborted && current() && proof.current(),
          confirmProtected: proof.confirm,
          propagateErrors: true,
        })
      )?.savedArtifact,
  );
  return archivedPossibilityPhotos
    ? { ...detail, archivedPossibilityPhotos }
    : detail;
}

export function displayCanonicalPossibilityPhotos(
  saved: ConversationArtifact,
  current: () => boolean,
  readExact: (signal: AbortSignal) => Promise<ConversationArtifact | undefined>,
) {
  const attestation = readPossibilityPhotoSources(
    saved.possibilityPhotoSources,
  );
  const receipt =
    saved.possibilityOriginal ?? saved.possibilityOverviewOriginal;
  if (!attestation || !receipt || !current()) return;
  const revision = stableJson(receipt);
  return ownedPossibilityPhotoDisplay(attestation.photos, {
    current,
    async readAttestation(signal) {
      if (signal.aborted || !current()) return;
      const original = await readExact(signal);
      if (
        !original ||
        signal.aborted ||
        !current() ||
        original.id !== saved.id ||
        original.sessionId !== saved.sessionId ||
        original.createdAt !== saved.createdAt ||
        stableJson(
          original.possibilityOriginal ?? original.possibilityOverviewOriginal,
        ) !== revision ||
        stableJson(original.possibilityPhotoSources) !== stableJson(attestation)
      )
        return;
      return original.possibilityPhotoSources;
    },
  });
}
