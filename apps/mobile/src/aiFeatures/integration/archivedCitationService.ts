import { selectedRecordingArchiveIsCurrent } from './selectedRecordingArchiveScope';
import type { EvidenceReference } from '@orot/agent-runtime';
import type {
  ArchivedCitationTarget,
  ResolveArchivedCitation,
} from '../../ragConversation/useArchivedCitationOpen';
import {
  isConversationPhotoSource,
  isVisitConversationSource,
  isGeneratedResearchSource,
  isGeneratedSummarySource,
  isGeneratedConversationSource,
} from '../../conversationTools/conversationArtifactSources';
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
import { openArchivedVisitConversationSource } from './restoreVisitConversationSources';
import {
  archivedCitationDetail,
  pressedCitation,
  pressedKind,
} from './archivedCitationOwner';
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

  const resolve: ResolveArchivedCitation = async (
    target,
    ordinal,
    signal,
    kind = 'personal_record',
  ) => {
    const detail = (reference: EvidenceReference) =>
      archivedCitationDetail(target, ordinal, reference);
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
        (linked && !isGeneratedResearchSource(entry.source)) ||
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
        const archived = source.archivedRecordState;
        if (archived === 'missing' || archived === 'unavailable')
          return { status: archived };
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
          savedReport || isGeneratedResearchSource(source)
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
        if (
          (!alias || result.sourceChanged) &&
          (isGeneratedSummarySource(source) ||
            isGeneratedConversationSource(source))
        )
          return openSavedSource(source, entry.data, registry, signal);
        // The exact withdrawn citation is display-only; the existing reader
        // can explain its current change or removal, not authorize model use.
        if (
          !alias ||
          (result.sourceChanged &&
            archived !== 'withdrawn' &&
            archived !== 'withdrawn-absent')
        )
          return;
        const resultDocument = await registry.readSource(
          alias,
          signal,
          'saved-source',
        );
        return archived === 'withdrawn' && resultDocument.status === 'missing'
          ? unavailable
          : resultDocument;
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
