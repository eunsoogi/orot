import type { EvidenceReference } from '@orot/agent-runtime';
import type { DisplayMessage } from './ConversationMessage';
import type { RagConversationOutcome } from './outcome';
import { compoundEvidenceReferences } from '../aiFeatures/integration/compoundEvidenceReferences';
import { deletedRecordSpan } from '../storage/localDataClearEvents';

/** True marks a derived or opaque source that cannot be narrowed to concrete record IDs. */
export type HealthSourceDependencies = readonly string[] | true;

export function healthSourceDependencies(
  references: readonly EvidenceReference[],
): HealthSourceDependencies {
  const ids = new Set<string>();
  for (const reference of references) {
    if (reference.sourceKind === 'external_medical') continue;
    const members = compoundEvidenceReferences(reference);
    if (!members) return true;
    for (const member of members) {
      const raw = member.locator;
      const locator =
        raw && typeof raw === 'object' && !Array.isArray(raw)
          ? (raw as Record<string, unknown>)
          : undefined;
      if (
        member.sourceKind !== 'personal_record' ||
        !locator ||
        (locator.kind !== 'local_record' &&
          locator.kind !== 'structured_record') ||
        typeof locator.recordKind !== 'string' ||
        typeof locator.recordId !== 'string'
      )
        return true;
      if (
        !['health_observation', 'dose_event', 'medication_definition'].includes(
          locator.recordKind,
        )
      )
        continue;
      ids.add(locator.recordId);
      ids.add(member.sourceId);
      if (Array.isArray(locator.sourceRecordIds))
        for (const id of locator.sourceRecordIds)
          if (typeof id === 'string') ids.add(id);
    }
  }
  return [...ids];
}

function matchesDeletion(
  dependencies: HealthSourceDependencies,
  deletedIds?: ReadonlySet<string>,
): boolean {
  return (
    dependencies === true ||
    dependencies.some(id => !deletedIds || deletedIds.has(id))
  );
}

function displayedHealthSources(value: {
  readonly healthSources?: HealthSourceDependencies;
  readonly citations?: readonly EvidenceReference[];
}): HealthSourceDependencies {
  // Only an explicit empty dependency list establishes independence without citations.
  return (
    value.healthSources ??
    (value.citations?.length ? healthSourceDependencies(value.citations) : true)
  );
}

const dayMs = 24 * 60 * 60 * 1000;

/** A deleted row can change a period aggregate only when it occurred inside
 * the cited window. One day of margin on each side covers local-day
 * assignment and episodes that cross the boundary. Unknown times count. */
function periodUsesDeletion(
  window: { readonly fromInclusive?: unknown; readonly toExclusive?: unknown },
  deletedIds: ReadonlySet<string>,
) {
  const from = Date.parse(String(window.fromInclusive)) - dayMs;
  const to = Date.parse(String(window.toExclusive)) + dayMs;
  if (!Number.isFinite(from) || !Number.isFinite(to)) return true;
  for (const id of deletedIds) {
    const span = deletedRecordSpan(id);
    if (span === undefined) return true;
    if (span === null) continue;
    const start = Date.parse(span.from);
    const end = Date.parse(span.to);
    if (!Number.isFinite(start) || !Number.isFinite(end)) return true;
    if (start < to && end >= from) return true;
  }
  return false;
}

/** Whether a committed deletion can affect these citations. A text-range
 * citation depends only on its own stored source, a health period citation on
 * rows that occurred in its window, and other citations on the record IDs
 * they name. An unnamed deletion or an opaque citation counts as affected. */
export function citationsUseDeletion(
  citations: readonly EvidenceReference[],
  deletedIds?: ReadonlySet<string>,
) {
  if (!deletedIds) return citations.length > 0;
  return citations.some(reference => {
    const locator = reference.locator as
      | {
          kind?: unknown;
          window?: { fromInclusive?: unknown; toExclusive?: unknown };
        }
      | undefined;
    if (reference.sourceKind === 'external_medical') return false;
    if (
      reference.sourceKind === 'personal_record' &&
      locator?.kind === 'text_range'
    )
      return deletedIds.has(reference.sourceId);
    if (locator?.kind === 'health_context_period' && locator.window)
      return periodUsesDeletion(locator.window, deletedIds);
    return matchesDeletion(healthSourceDependencies([reference]), deletedIds);
  });
}

function visitQuestionsUseDeletion(
  visit: NonNullable<DisplayMessage['visitQuestions']>,
  deletedIds?: ReadonlySet<string>,
) {
  return (
    !deletedIds ||
    citationsUseDeletion(
      visit.review.items.flatMap(item => item.question.citations),
      deletedIds,
    )
  );
}

export function answerUsesDeletedHealthEvidence(
  answer: Extract<RagConversationOutcome, { status: 'answer' }>,
  deletedIds?: ReadonlySet<string>,
): boolean {
  return Boolean(
    answer.healthSummary ||
    (answer.visitQuestions
      ? visitQuestionsUseDeletion(answer.visitQuestions, deletedIds)
      : matchesDeletion(displayedHealthSources(answer), deletedIds)),
  );
}

/** Discard affected prose and source links without dropping independent turns or user input. */
export function filterHealthDerivedMessages(
  messages: readonly DisplayMessage[],
  deletedIds?: ReadonlySet<string>,
) {
  return messages.flatMap(message => {
    if (message.role !== 'assistant') return [message];
    // Prior streamed text has no validated source independence, even when the final answer does.
    if (message.previousOutputs?.length)
      message = { ...message, previousOutputs: undefined };
    const tools = message.toolEvents?.filter(
      event => event.inputSummary.sourceKind === 'external_medical',
    );
    const affected =
      message.incomplete ||
      message.healthSummary ||
      (message.visitQuestions
        ? visitQuestionsUseDeletion(message.visitQuestions, deletedIds)
        : matchesDeletion(displayedHealthSources(message), deletedIds));
    if (!affected)
      return [
        tools?.length === message.toolEvents?.length
          ? message
          : { ...message, toolEvents: tools },
      ];
    // Visit discovery revalidates the durable record independently of this answer body.
    return message.visitQuestions || message.visitQuestionsUnavailable
      ? [
          {
            id: message.id,
            role: 'assistant' as const,
            content: '',
            incomplete: true,
            visitQuestionsUnavailable: true,
          },
        ]
      : [];
  });
}
