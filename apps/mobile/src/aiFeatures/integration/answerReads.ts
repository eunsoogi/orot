import type { EvidenceBatch, EvidenceReference } from '@orot/agent-runtime';
import type { HealthContextScope } from '../../healthEvidence/healthContext/scope';
import { conversationSourceRows } from '../../storage/conversationArtifactSourceRows';
import { captureConversationSources } from './captureConversationSources';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { stableEvidenceReference } from './stableEvidenceReference';

/** The stored records and the health periods that an answer in progress read. */
export interface AnswerReads {
  readonly records: readonly (readonly [kind: string, id: string])[];
  readonly periods: readonly {
    readonly scope: HealthContextScope;
    readonly measurementKinds?: readonly string[];
    readonly deletionGeneration: number;
    readonly mutationGeneration?: number;
  }[];
}

/** What came into the answer with its question: earlier answers and a report. */
export interface DialogueReads {
  readonly references: readonly EvidenceReference[];
  readonly answers: readonly { readonly id: string }[];
  /** The saved report that the question is about. */
  readonly report?: { readonly runId: string };
}

/** The registry also lists search candidates that the answer never received, so
 * an entry counts only when a batch holds it. */
export function answerReads(
  registry: LocalEvidenceReferenceRegistry,
  batches: readonly (EvidenceBatch | undefined)[],
  dialogue: DialogueReads = { references: [], answers: [] },
): AnswerReads {
  const received = new Set(
    batches.flatMap(batch => batch?.items.map(stableEvidenceReference) ?? []),
  );
  const { sources } = captureConversationSources(
    [
      ...registry
        .snapshot()
        .entries.map(({ alias }) => alias)
        .filter(alias => received.has(stableEvidenceReference(alias))),
      ...dialogue.references,
    ],
    registry,
  );
  return storedReads(sources, dialogue);
}

/** The stored identities behind these sources and the earlier answers. */
export function storedReads(
  sources: ReturnType<typeof captureConversationSources>['sources'],
  dialogue: DialogueReads,
): AnswerReads {
  return {
    records: [
      ...conversationSourceRows(sources).records.map(
        ([kind, id]) => [kind, id] as const,
      ),
      ...dialogue.answers.map(
        ({ id }) => ['generated_conversation', id] as const,
      ),
      ...(dialogue.report
        ? [['generated_summary', dialogue.report.runId] as const]
        : []),
    ],
    periods: sources
      .flatMap(source =>
        'kind' in source && source.kind === 'health_context_period'
          ? [source]
          : [],
      )
      .map(
        ({
          scope,
          measurementKinds,
          deletionGeneration,
          mutationGeneration,
        }) => ({
          scope,
          deletionGeneration,
          mutationGeneration,
          ...(measurementKinds ? { measurementKinds } : {}),
        }),
      ),
  };
}
