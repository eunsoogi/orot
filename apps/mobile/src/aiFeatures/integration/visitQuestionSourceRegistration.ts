import { scopedVisitHealthItemBinding } from './scopedVisitHealthItem';
import { readVisitHealthPeriodSource } from './readVisitHealthPeriodSource';
import { retainScopedHealthAlias } from './scopedHealthAliasBinding';
import type { EvidenceItem, EvidenceReference } from '@orot/agent-runtime';
import {
  localEvidenceFingerprint,
  VISIT_QUESTION_RECORD_KINDS,
} from '../../agent/visitQuestions/evidence';
import type { VisitQuestionEvidenceItem } from '../../agent/visitQuestions/taskContract';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceRepository';
import type { AiFeatureLocalData } from './localData';
import { readImportedVisitSource } from './visitImportedSourceReader';
import { parseConversationLocator } from '../../agent/visitQuestions/conversationEvidence';
import { readConversationEvidenceSource } from '../../agent/visitQuestions/conversationSources';
import { visitMealCitationOpening } from './visitMealCitationOpening';
import type {
  EvidenceSourceReadResult,
  LocalEvidenceReferenceRegistry,
} from './evidenceRegistry';
import { parseHealthContextScope } from '../../healthEvidence/healthContext/scope';

export interface VisitQuestionSourceService {
  registerVisitQuestionSource(
    reference: VisitQuestionEvidenceItem,
    validate: (signal: AbortSignal) => Promise<boolean>,
    durableReference?: EvidenceReference,
  ): EvidenceItem;
}

/** Narrows the JSON locator before the adapter reads structured-record fields. */
function isStructuredRecordLocator(
  locator: VisitQuestionEvidenceItem['locator'],
): locator is {
  readonly kind: 'structured_record';
  readonly recordId: string;
} {
  if (
    typeof locator !== 'object' ||
    locator === null ||
    Array.isArray(locator)
  ) {
    return false;
  }
  const candidate = locator as Readonly<Record<string, unknown>>;
  return (
    candidate.kind === 'structured_record' &&
    typeof candidate.recordId === 'string'
  );
}

/**
 * Visit evidence fingerprints linked SourceRecords; typed fallback requires its empty-list
 * fingerprint as the provenance signal.
 */
function selfAnchoredStructuredRecordId(
  reference: VisitQuestionEvidenceItem,
): string | null {
  if (
    reference.sourceRevision !== localEvidenceFingerprint([]) ||
    reference.sourceId !== reference.evidenceId ||
    !isStructuredRecordLocator(reference.locator) ||
    reference.locator.recordId !== reference.evidenceId
  ) {
    return null;
  }
  return reference.evidenceId;
}

/** Reads an exact self-anchored record without guessing when table IDs collide. */
async function readSelfAnchoredRecord(
  repository: AiFeatureLocalData['repository'],
  recordId: string,
  signal: AbortSignal,
): Promise<EvidenceSourceReadResult> {
  const recordKinds = [...new Set(Object.values(VISIT_QUESTION_RECORD_KINDS))];
  const candidates = await Promise.all(
    recordKinds.map(async kind => {
      const record = await repository.readRecord(kind, recordId, signal);
      return record === null ? null : { kind, record };
    }),
  );
  const records = candidates.filter(
    (candidate): candidate is LocalHealthEvidenceRecord => candidate !== null,
  );
  if (records.length === 0) return { status: 'missing' };
  if (records.length !== 1) return { status: 'unavailable' };
  return {
    status: 'available',
    document: { sourceKind: 'personal_record', records },
  };
}

/** Registers visit citations in the app source route without exposing their local IDs. */
export function createVisitQuestionSourceService(
  registry: LocalEvidenceReferenceRegistry,
  loadLocalData: () => Promise<AiFeatureLocalData>,
): VisitQuestionSourceService {
  return {
    registerVisitQuestionSource(reference, validate, durableReference) {
      const { content, ...evidenceReference } = reference;
      const binding = scopedVisitHealthItemBinding(reference);
      const period = parseHealthContextScope(reference.locator);
      const item = registry.add({
        // Keep display text outside the stable evidence identity used for later reads.
        reference: durableReference ?? evidenceReference,
        content,
        validate: async signal => !signal.aborted && (await validate(signal)),
        ...visitMealCitationOpening(reference.locator),
        ...(binding &&
          period && {
            openSaved: (signal: AbortSignal) =>
              readVisitHealthPeriodSource({
                read: async () => (await loadLocalData()).readHealthContext,
                scope: period,
                reference,
                signal,
              }),
          }),
        async readSource(signal): Promise<EvidenceSourceReadResult> {
          if (signal.aborted || (!binding && !(await validate(signal))))
            return { status: 'changed' };
          // A Conversation photo or meal has no record row to query.
          const conversation = parseConversationLocator(reference.locator);
          if (conversation)
            return readConversationEvidenceSource(conversation, signal);
          const data = await loadLocalData();
          if (reference.sourceKind === 'personal_record') {
            const scope = parseHealthContextScope(reference.locator);
            if (scope)
              return readVisitHealthPeriodSource({
                scope,
                reference,
                signal,
                read: async () => data.readHealthContext,
                binding,
                validate,
              });
            const structuredRecordId =
              selfAnchoredStructuredRecordId(reference);
            if (structuredRecordId) {
              return readSelfAnchoredRecord(
                data.repository,
                structuredRecordId,
                signal,
              );
            }
            const result = await data.repository.querySource(
              reference.sourceId,
              { signal },
            );
            if (result.status === 'source_missing')
              return readImportedVisitSource(
                data.repository,
                reference,
                signal,
              );
            if (!result.complete) return { status: 'unavailable' };
            return {
              status: 'available',
              document: {
                sourceKind: 'personal_record',
                records: result.records,
              },
            };
          }
          if (reference.sourceKind === 'reviewed_memory') {
            const record = (await data.loadMemoryRecords()).find(
              candidate => candidate.id === reference.sourceId,
            );
            return record
              ? {
                  status: 'available',
                  document: { sourceKind: 'reviewed_memory', record },
                }
              : { status: 'missing' };
          }
          if (reference.sourceKind === 'generated_artifact') {
            const locator =
              typeof reference.locator === 'object' &&
              reference.locator !== null &&
              !Array.isArray(reference.locator)
                ? (reference.locator as Readonly<Record<string, unknown>>)
                : undefined;
            const generatedConversation =
              locator?.kind === 'generated_artifact' &&
              locator.type === 'conversation_turn';
            if (
              locator?.kind !== 'generated_artifact' ||
              (generatedConversation
                ? !data.conversationArtifactDiscovery
                : !data.summaryArtifactDiscovery)
            )
              return { status: 'unavailable' };
            const result = generatedConversation
              ? await (
                  await data.conversationArtifactDiscovery!(registry)
                ).read(reference.sourceId, signal)
              : await (
                  await data.summaryArtifactDiscovery!(registry)
                ).read(reference.sourceId, signal);
            if (!result) return { status: 'missing' };
            if (
              result.metadata.revision !== reference.sourceRevision ||
              result.metadata.revision !== reference.evidenceRevision ||
              result.sourceStatus === 'changed' ||
              result.metadata.type !== locator.type
            )
              return { status: 'changed' };
            return {
              status: 'available',
              document:
                'question' in result.content
                  ? {
                      sourceKind: 'generated_artifact',
                      metadata: result.metadata,
                      conversation: result.content,
                      sources: result.sources,
                      sourceStatus: result.sourceStatus,
                    }
                  : {
                      sourceKind: 'generated_artifact',
                      metadata: result.metadata,
                      analysis: result.content,
                      sourceStatus: result.sourceStatus,
                    },
            };
          }
          return { status: 'unavailable' };
        },
      });
      retainScopedHealthAlias(registry, item, binding);
      return item;
    },
  };
}
