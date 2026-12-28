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
import {
  openUsedRecords,
  protectedDataCheck,
  readForDisplay,
} from './openAnswerSource';
import { openedAsUsed } from './openedAsUsed';
import { openSavedSource } from './openSavedSource';
import { restoreRetainedSources } from './restoreRetainedSources';
import { isVisitConversationSource } from '../../conversationTools/conversationArtifactSources';
import { openArchivedVisitConversationSource } from './restoreVisitConversationSources';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';

/** Stands for a citation pressed while the archive could not be read. The owner
 * says which one it is, so its source is found on the next try. */
const pressedKind = 'pressed_citation';
const pressedCitation = (
  { turnId }: ArchivedCitationTarget,
  sourceKind: EvidenceReference['sourceKind'],
): EvidenceReference => ({
  sourceKind,
  sourceId: turnId,
  sourceRevision: pressedKind,
  evidenceId: turnId,
  evidenceRevision: pressedKind,
  locator: { kind: pressedKind },
  effectiveTime: null,
  reviewState: 'unknown',
});

const isGeneratedResearch = (source: object) =>
  'kind' in source && source.kind === 'generated_research';
const isEarlierResult = (source: object) =>
  'kind' in source &&
  (source.kind === 'generated_summary' ||
    source.kind === 'generated_conversation');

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

  const resolve: ResolveArchivedCitation = async (
    target,
    ordinal,
    signal,
    kind = 'personal_record',
  ) => {
    const detail = (reference: EvidenceReference) => ({
      kind: 'detail' as const,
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
    });
    // Web and medical literature hold no personal data. For any other link the
    // source screen says that it could not be read, and offers another try.
    if (
      kind !== 'external_medical' &&
      kind !== 'public_web' &&
      !(await protectedDataCheck()(signal))
    )
      return signal.aborted ? undefined : detail(pressedCitation(target, kind));
    const entry = await selected(target, ordinal, signal);
    if (!entry) return;
    const { reference } = entry.source;
    return reference.sourceKind === 'external_medical'
      ? { kind: 'external', reference }
      : detail(reference);
  };

  async function readArchived(
    owner: ColdConversationSourceOwner,
    pressed: EvidenceReference,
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
      const { locator } = pressed;
      const reference =
        entry &&
        locator &&
        typeof locator === 'object' &&
        'kind' in locator &&
        locator.kind === pressedKind
          ? entry.source.reference
          : pressed;
      // Any other reference can only be a link inside the cited research.
      const linked =
        !!entry && stableJson(entry.source.reference) !== stableJson(reference);
      if (
        !entry ||
        (linked && !isGeneratedResearch(entry.source)) ||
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
        if (isVisitConversationSource(source))
          return openArchivedVisitConversationSource(source, linked, signal);
        // A link in a saved report opens its target as it is now, corrected or
        // not. This does not turn the original citation into a current model
        // alias, and only a removed target is missing.
        const savedReport =
          !!target.summary ||
          ('savedReportDisplay' in source &&
            source.savedReportDisplay === true);
        // A research result opens as it was saved from any answer.
        const registry = new LocalEvidenceReferenceRegistry();
        const opened =
          savedReport || isGeneratedResearch(source)
            ? await openSavedSource(source, entry.data, registry, signal)
            : undefined;
        if (opened)
          return linked && opened.status === 'available'
            ? registry.readSource(reference, signal, 'saved-source')
            : opened;
        if (linked) return unavailable;
        if (openedAsUsed(source))
          return 'records' in source
            ? openUsedRecords(entry.data, source.records)(signal)
            : openSavedSource(source, entry.data, registry, signal);
        const result = await restoreRetainedSources(
          [source],
          registry,
          entry.data,
          { saved: 'omit' },
          undefined,
          { signal, scope: 'heart-rate' },
        );
        const alias = result.mapping.get(stableJson(entry.source.reference));
        if (signal.aborted) return;
        // An earlier AI result that is closed to new use still opens as saved.
        if ((!alias || result.sourceChanged) && isEarlierResult(source))
          return openSavedSource(source, entry.data, registry, signal);
        if (!alias || result.sourceChanged) return;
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
  /** Each press and each try asks the device before anything is read. */
  const read = (
    owner: ColdConversationSourceOwner,
    reference: EvidenceReference,
    signal: AbortSignal,
  ) =>
    readForDisplay(current => readArchived(owner, reference, current))(signal);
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
