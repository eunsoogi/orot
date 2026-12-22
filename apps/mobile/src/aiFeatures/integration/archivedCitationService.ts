import { selectedRecordingArchiveIsCurrent } from './selectedRecordingArchiveScope';
import type { EvidenceReference } from '@orot/agent-runtime';
import type {
  ArchivedCitationTarget,
  ResolveArchivedCitation,
} from '../../ragConversation/useArchivedCitationOpen';
import { isConversationPhotoSource } from '../../conversationTools/conversationArtifactSources';
import type { ColdConversationSourceOwner } from './coldConversationSourceResolvers';
import { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { AiFeatureLocalData } from './localData';
import { stableJson } from './evidenceUtils';
import { openSavedGeneratedParent } from './openSavedGeneratedParent';
import { isSelectedPatternLocator } from '../../storage/savedPatternAttachment';
import { openSavedRecordSource } from './openSavedRecordSource';
import { restoreRetainedSources } from './restoreRetainedSources';
import { isPeriodSummarySource } from '../../diseaseHypotheses/savedSummaries';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';

/** No archive read until a source chip is pressed. Only this selected reference
 * can reach the canonical viewer; the viewer re-checks the same protected row
 * and local source, then re-checks ownership again before serving a document. */
export function createArchivedCitationService(
  loadLocalData: () => Promise<AiFeatureLocalData>,
) {
  async function selected(
    target: ArchivedCitationTarget,
    ordinal: number,
    signal: AbortSignal,
  ) {
    if (signal.aborted) return null;
    const data = await loadLocalData();
    if (signal.aborted) return null;
    const storage = await data.openConversationArtifactStorage?.();
    // A source destination may lose authority while opening local storage.
    if (signal.aborted) return null;
    const source = await storage?.readSelectedArchivedCitation(
      target.sessionId,
      target.sessionVersion,
      target.turnId,
      target.createdAt,
      ordinal,
      ...(target.summary ? [target.summary] : []),
    );
    return !signal.aborted && source && !isConversationPhotoSource(source)
      ? { data, source }
      : null;
  }

  const resolve: ResolveArchivedCitation = async (target, ordinal, signal) => {
    const entry = await selected(target, ordinal, signal);
    if (!entry) return;
    const { reference } = entry.source;
    if (reference.sourceKind === 'external_medical')
      return { kind: 'external', reference };
    return {
      kind: 'detail',
      reference,
      owner: {
        sessionId: target.sessionId,
        sessionVersion: target.sessionVersion,
        requestId: target.turnId,
        operationRunId: 'archived-citation',
        archiveCitation: {
          createdAt: target.createdAt,
          ordinal,
          ...(target.summary ? { summary: target.summary } : {}),
        },
      },
    };
  };

  async function read(
    owner: ColdConversationSourceOwner,
    reference: EvidenceReference,
    signal: AbortSignal,
  ) {
    const key = owner.archiveCitation;
    const unavailable = { status: 'unavailable' } as const;
    if (!key || owner.operationRunId !== 'archived-citation')
      return unavailable;
    const target = {
      sessionId: owner.sessionId,
      sessionVersion: owner.sessionVersion,
      turnId: owner.requestId,
      createdAt: key.createdAt,
      ...(key.summary ? { summary: key.summary } : {}),
    };
    try {
      const entry = await selected(target, key.ordinal, signal);
      if (
        !entry ||
        stableJson(entry.source.reference) !== stableJson(reference) ||
        !(await selectedRecordingArchiveIsCurrent(
          entry.data,
          reference,
          signal,
        ))
      )
        return unavailable;
      const readDocument = async (): Promise<
        EvidenceSourceReadResult | undefined
      > => {
        const source = entry.source;
        // A link in a saved report opens its target as it is now, corrected or
        // not. This does not turn the original citation into a current model
        // alias, and only a removed target is missing.
        const savedReport =
          !!target.summary ||
          ('savedReportDisplay' in source &&
            source.savedReportDisplay === true);
        if (savedReport && isPeriodSummarySource(source)) {
          const query = entry.data.readHealthContext;
          if (!query || signal.aborted) return unavailable;
          const scope = source.scope;
          const report = await query(scope.window, [scope.topic], signal);
          return signal.aborted
            ? unavailable
            : {
                status: 'available',
                document: {
                  sourceKind: 'health_context_period',
                  scope,
                  report,
                },
              };
        }
        if (savedReport && 'records' in source && source.records.length)
          return openSavedRecordSource(source, entry.data, signal);
        const registry = new LocalEvidenceReferenceRegistry();
        const parent =
          savedReport && !isSelectedPatternLocator(source.reference.locator)
            ? await openSavedGeneratedParent(
                source,
                entry.data,
                registry,
                signal,
              )
            : undefined;
        if (parent) return parent;
        const result = await restoreRetainedSources(
          [entry.source],
          registry,
          entry.data,
          { saved: 'omit' },
          undefined,
          { signal, scope: 'heart-rate' },
        );
        const alias = result.mapping.get(stableJson(entry.source.reference));
        if (!alias || result.sourceChanged || signal.aborted) return;
        return registry.readSource(alias, signal, 'saved-source');
      };
      const document = await readDocument();
      if (!document) return unavailable;
      const current = await selected(target, key.ordinal, signal);
      return current &&
        entry.data.isCurrentDatabase?.() !== false &&
        !signal.aborted &&
        stableJson(current.source) === stableJson(entry.source) &&
        (await selectedRecordingArchiveIsCurrent(
          current.data,
          reference,
          signal,
        )) &&
        !signal.aborted
        ? document.status === 'available' && entry.data.isCurrentDatabase
          ? { ...document, retainedSourceCurrent: entry.data.isCurrentDatabase }
          : document
        : unavailable;
    } catch {
      return unavailable;
    }
  }
  return { resolve, read };
}

/** Archived entry points share the existing source-detail navigation receiver. */
export function createArchivedCitationRouting(
  load: () => Promise<AiFeatureLocalData>,
  cold: Pick<
    ReturnType<
      typeof import('./coldConversationServices').createColdConversationServices
    >,
    'readColdConversationSource' | 'resolveColdConversationToolSource'
  >,
) {
  const archive = createArchivedCitationService(load);
  return {
    resolveArchivedCitation: archive.resolve,
    resolveColdConversationToolSource: cold.resolveColdConversationToolSource,
    readColdConversationSource: (...args: Parameters<typeof archive.read>) =>
      args[0].archiveCitation
        ? archive.read(...args)
        : cold.readColdConversationSource(...args),
  };
}
