import type { VisitQuestion } from '@orot/domain';
import type { EvidenceItem } from '@orot/agent-runtime';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';
import { restoreConversationParentSource } from './restoreConversationParentSource';
import { restoreConversationSummarySource } from './restoreConversationSummarySource';
import { openSavedGeneratedParent } from './openSavedGeneratedParent';
import { restoreResearchSource } from './restoreResearchSource';

type Source = NonNullable<VisitQuestion['generatedArtifactSources']>[number];

/** Rebind one stored previous AI result through its revision-checked catalog. */
function restore(
  source: Source,
  data: AiFeatureLocalData,
  registry: LocalEvidenceReferenceRegistry,
  signal: AbortSignal,
  mode?: 'saved-source',
) {
  const input = {
    reference: savedGeneratedReference(source),
    id: source.id,
    revision: source.revision,
  };
  return source.kind === 'generated_research'
    ? restoreResearchSource(
        { ...input, kind: source.kind },
        registry,
        data,
        signal,
      )
    : source.kind === 'generated_conversation'
      ? restoreConversationParentSource(
          { ...input, kind: source.kind },
          registry,
          data,
          signal,
        )
      : restoreConversationSummarySource(
          { ...input, kind: source.kind },
          registry,
          data,
          signal,
          mode,
        );
}

function savedGeneratedReference(source: Source) {
  return {
    sourceKind: 'generated_artifact' as const,
    sourceId: source.id,
    sourceRevision: source.revision,
    evidenceId: source.id,
    evidenceRevision: source.revision,
    locator: { kind: 'generated_artifact', type: source.type },
    effectiveTime: null,
    reviewState: 'unreviewed' as const,
  };
}

/** Register stored previous AI results from their saved identity alone.
 * Showing the saved question reads none of them. Opening one shows it as it
 * was saved; reusing one checks it through its catalog then, and a changed or
 * missing one only stops that reuse. Access (hide, removal) is applied by the
 * caller from stored metadata. */
export function registerSavedGeneratedSources(
  sources: NonNullable<VisitQuestion['generatedArtifactSources']>,
  data: AiFeatureLocalData | undefined,
  registry: LocalEvidenceReferenceRegistry,
): EvidenceItem[] {
  return sources.map(source => {
    const current = async (signal: AbortSignal, mode?: 'saved-source') => {
      if (!data || signal.aborted) return null;
      return (await restore(source, data, registry, signal, mode)) ?? null;
    };
    const readSource = async (
      signal: AbortSignal,
      mode?: 'saved-source',
    ): Promise<EvidenceSourceReadResult> => {
      try {
        const restored = await current(signal, mode);
        if (!restored) return { status: data ? 'changed' : 'unavailable' };
        return await registry.readSource(restored.reference, signal, mode);
      } catch {
        return { status: 'unavailable' };
      }
    };
    return {
      ...registry.add({
        reference: savedGeneratedReference(source),
        content: '',
        readSource,
        openSaved: async signal =>
          (data &&
            (await openSavedGeneratedParent(
              { ...source, reference: savedGeneratedReference(source) },
              data,
              registry,
              signal,
            ))) ??
          readSource(signal, 'saved-source'),
        validate: async (signal, context) =>
          (
            await readSource(
              signal,
              context.savedSource ? 'saved-source' : undefined,
            )
          ).status === 'available',
      }),
      content: '질문 생성에 사용한 이전 AI 결과',
    };
  });
}
