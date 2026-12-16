import { selectedVisitView } from './rebindConversationVisitCandidates';
import { isSelectedPatternLocator } from '../../storage/savedPatternAttachment';
import { readSelectedPatternDocument } from './readSelectedPatternDocument';
import type { SavedGeneratedConversationSource } from '../../conversationTools/conversationArtifactSources';
import { referenceOnly } from '../../diseaseHypotheses/resultValidation';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { AiFeatureLocalData } from './localData';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';

export type ParentSnapshot = (discovery: {
  readonly read: unknown;
}) => Promise<
  { revision: string; sourceStatus: 'current' | 'unknown' } | null | undefined
>;

/** Restore a generated conversation parent through the same validated catalog as discovery. */
export async function restoreConversationParentSource(
  source: SavedGeneratedConversationSource,
  registry: LocalEvidenceReferenceRegistry,
  data: AiFeatureLocalData,
  signal: AbortSignal,
  initialSnapshot?: ParentSnapshot,
): Promise<
  | {
      reference: EvidenceReference;
      sourceStatus: 'current' | 'unknown';
      /** The conversation the parent belongs to, when it was read. */
      originSession?: string;
    }
  | null
  | undefined
> {
  if (isSelectedPatternLocator(source.reference.locator)) {
    const readSource = (current: AbortSignal) =>
      readSelectedPatternDocument(data, source.id, source.revision, current);
    if ((await readSource(signal)).status !== 'available' || signal.aborted)
      return null;
    return {
      sourceStatus: 'unknown',
      reference: referenceOnly(
        registry.add({
          reference: source.reference,
          content: '',
          readSource,
          validate: async current =>
            (await readSource(current)).status === 'available',
        }),
      ),
    };
  }
  const discovery = await data.conversationArtifactDiscovery?.(registry);
  if (!discovery || signal.aborted) return null;
  const readSource = async (
    readSignal: AbortSignal,
  ): Promise<EvidenceSourceReadResult> => {
    const locator = source.reference.locator;
    const selected =
      !!locator &&
      typeof locator === 'object' &&
      'view' in locator &&
      locator.view === selectedVisitView;
    const result = selected
      ? await discovery.read(source.id, readSignal, true)
      : await discovery.read(source.id, readSignal);
    if (!result) return { status: 'missing' as const };
    if (result.metadata.revision !== source.revision)
      return { status: 'changed' as const };
    return {
      status: 'available' as const,
      document: {
        sourceKind: 'generated_artifact' as const,
        metadata: result.metadata,
        conversation: result.content,
        sources: result.sources,
        sourceStatus: result.sourceStatus,
      },
    };
  };
  // A page may supply a fully hydrated transaction-validated ancestor only for
  // registration. Neither this callback nor its snapshot enters the live resolver.
  const snapshot = initialSnapshot
    ? await initialSnapshot(discovery)
    : undefined;
  let sourceStatus: 'current' | 'unknown';
  let originSession: string | undefined;
  if (snapshot !== undefined) {
    if (!snapshot || snapshot.revision !== source.revision || signal.aborted)
      return null;
    sourceStatus = snapshot.sourceStatus;
  } else {
    const initial = await readSource(signal);
    if (
      initial.status !== 'available' ||
      initial.document.sourceKind !== 'generated_artifact' ||
      initial.document.sourceStatus === 'changed' ||
      signal.aborted
    )
      return null;
    sourceStatus = initial.document.sourceStatus;
    originSession = initial.document.metadata.originSession ?? undefined;
  }
  return {
    sourceStatus,
    ...(originSession ? { originSession } : {}),
    reference: referenceOnly(
      registry.add({
        reference: source.reference,
        content: '',
        capture: discovery.captureOwner
          ? {
              owner: discovery.captureOwner,
              identity: { id: source.id, revision: source.revision },
            }
          : undefined,
        readSource,
        validate: async current =>
          (await readSource(current)).status === 'available',
      }),
    ),
  };
}
