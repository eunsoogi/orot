import { createConversationDurableIdentity } from '../../ragConversation/conversationDurableIdentity';
import { carryOutApprovedSave } from '../../ragConversation/carryOutApprovedSave';
import { templateOwnerSaveHooks } from '../../ragConversation/conversationApprovedSaveLease';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import type { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';

type ArtifactStorage = ReturnType<typeof createConversationArtifactStorage>;

type Section = {
  readonly ordinal: number;
  readonly title: string;
  readonly summary: string;
  readonly uncertainty: string;
  readonly missingData: readonly string[];
};

/** Writes and reads back one approved health summary section through the shared
 * approved-save step so leave/lock and post-commit stops behave uniformly. */
export async function saveApprovedHealthSummarySection(input: {
  readonly storage: ArtifactStorage;
  readonly observer: RagConversationObserver;
  readonly owner: NonNullable<RagConversationObserver['templateProposalOwner']>;
  readonly signal: AbortSignal;
  readonly sameOwner: () => boolean;
  readonly source: {
    readonly artifactId: string;
    readonly lease: { readonly id: string; readonly version: number };
    readonly revision: string;
    readonly confirmProtected: () => Promise<boolean>;
  };
  readonly section: Section;
}) {
  const { storage, observer, owner, signal, sameOwner, source, section } =
    input;
  const durableId = createConversationDurableIdentity();
  let savedId: string | undefined;
  const fencedSource = (fence: () => boolean) => ({
    ...source,
    current: fence,
    confirmProtected: async () =>
      fence() && (await source.confirmProtected()) && fence(),
  });
  return carryOutApprovedSave({
    ...templateOwnerSaveHooks(owner),
    lease: observer.onApprovedSave?.(),
    signal,
    sameOwner,
    write: async fence => {
      const id = await storage.bookmarkHealthSummarySection(
        fencedSource(fence),
        section.ordinal,
        durableId,
      );
      if (!id) return undefined;
      savedId = id;
      return id;
    },
    readback: async fence => {
      const id = savedId ?? durableId;
      const proof = await storage.readBookmarkedHealthSummarySection(
        id,
        fencedSource(fence),
      );
      return proof &&
        proof.ordinal === section.ordinal &&
        proof.title === section.title &&
        proof.summary === section.summary &&
        proof.uncertainty === section.uncertainty &&
        JSON.stringify(proof.missingData) ===
          JSON.stringify(section.missingData) &&
        fence()
        ? id
        : undefined;
    },
  });
}
