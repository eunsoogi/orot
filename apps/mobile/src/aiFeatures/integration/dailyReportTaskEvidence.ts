import type {
  EvidenceBatch,
  EvidenceItem,
  EvidenceReference,
  TaskResponderInput,
} from '@orot/agent-runtime';
import type { DailyReportSourceRecord } from '@orot/domain';
import { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { stableJson } from './evidenceUtils';
import type { ReportModelFact } from './dailyReportModelAnalysis';

type SourceKey = { readonly source: string; readonly recordId: string };
type TaskSnapshot = {
  readonly revision: string;
  readonly records: readonly DailyReportSourceRecord[];
};

const identity = (source: SourceKey) =>
  stableJson([source.source, source.recordId]);

/** Register stable provider ordinals for this invocation only. A composite
 * fact binds every original source, without inventing a day for the aggregate.
 * The existing Daily publisher owns original record links, not graph aliases. */
export function prepareDailyReportTaskEvidence(input: {
  readonly snapshot: TaskSnapshot;
  readonly facts: readonly {
    readonly fact: ReportModelFact;
    readonly sources: readonly SourceKey[];
  }[];
  current(): boolean;
  reprove(signal: AbortSignal): Promise<TaskSnapshot | null>;
}) {
  if (!input.current()) return;
  const registry = new LocalEvidenceReferenceRegistry();
  const records = new Map<string, DailyReportSourceRecord>();
  for (const row of input.snapshot.records) {
    const key = identity(row);
    const previous = records.get(key);
    if (previous && stableJson(previous) !== stableJson(row)) return;
    records.set(key, row);
  }
  const scoped = { revision: input.snapshot.revision, records };
  const proofKey = {};
  const facts: { fact: ReportModelFact; evidenceIds: readonly string[] }[] = [];
  const items: EvidenceBatch['items'][number][] = [];
  const sourcesByAlias = new Map<string, readonly DailyReportSourceRecord[]>();
  const sourcesByOrdinal = new Map<
    number,
    readonly DailyReportSourceRecord[]
  >();
  const projected = new Map<number, EvidenceItem[]>();
  const register = (ordinal: number, text: string, current = input.current) => {
    const exact = sourcesByOrdinal.get(ordinal);
    if (!exact?.length || !text.trim() || !current() || !input.current())
      return;
    const previous = projected.get(ordinal) ?? [];
    const existing = previous.find(
      item => item.content === registry.redactText(text),
    );
    if (existing) return existing;
    const alias = registry.add({
      reference: {
        sourceKind: 'personal_record',
        sourceId: 'daily/' + scoped.revision,
        sourceRevision: scoped.revision,
        evidenceId: 'daily-fact/' + ordinal + '/' + previous.length,
        evidenceRevision: stableJson(exact.map(row => row.revision)),
        locator: { kind: 'daily-fact', ordinal },
        effectiveTime:
          exact.length === 1 ? exact[0]!.occurrence.startInclusive : null,
        reviewState: 'unknown',
      },
      content: text,
      async validate(signal, context) {
        if (signal.aborted || !input.current() || !current()) return false;
        const latest = await context.once(proofKey, () =>
          input.reprove(signal),
        );
        if (
          signal.aborted ||
          !input.current() ||
          !current() ||
          latest?.revision !== scoped.revision
        )
          return false;
        const rows = new Map(latest.records.map(row => [identity(row), row]));
        return exact.every(
          row => stableJson(rows.get(identity(row))) === stableJson(row),
        );
      },
      // The transient graph registry never replaces the persisted report's source reader.
      readSource: async () => ({ status: 'unavailable' }),
    });
    sourcesByAlias.set(alias.evidenceId, exact);
    projected.set(ordinal, [...previous, alias]);
    return alias;
  };
  for (const [ordinal, { fact, sources }] of input.facts.entries()) {
    const keys = [...new Set(sources.map(identity))];
    const exact = keys.flatMap(key => {
      const row = records.get(key);
      return row ? [row] : [];
    });
    if (fact.role === 'guidance') {
      facts.push({ fact, evidenceIds: [] });
      continue;
    }
    if (!exact.length || exact.length !== keys.length) return;
    sourcesByOrdinal.set(ordinal, exact);
    if (fact.unavailableAsEvidence || fact.undeliveredDocumentEvidence) {
      facts.push({ fact, evidenceIds: [] });
      continue;
    }
    const alias = register(ordinal, fact.text);
    if (!alias) return;
    items.push(alias);
    facts.push({
      fact: { ...fact, text: alias.content },
      evidenceIds: [alias.evidenceId],
    });
  }
  const initialEvidence: EvidenceBatch = {
    items,
    conflicts: [],
    coverage: [
      {
        sourceKind: 'personal_record',
        searchedSourceIds: [...new Set(items.map(item => item.sourceId))],
        resultLimit: Math.max(1, items.length),
        returnedCount: items.length,
        truncated: false,
        gaps: [],
      },
    ],
  };
  return {
    initialEvidence,
    facts,
    sourcesByAlias,
    /** A checked tool may register another redacted view of the same admitted
     * source; only graph-accepted items are projected into task messages. */
    registerProjection: register,
    factsForTask(task?: TaskResponderInput) {
      if (!task) return facts;
      const accepted = new Map(
        task.evidence.items.map(item => [item.evidenceId, item]),
      );
      return facts.map((entry, ordinal) => {
        if (entry.fact.role === 'guidance') return entry;
        const present = (projected.get(ordinal) ?? []).filter(
          item =>
            stableJson(accepted.get(item.evidenceId)) === stableJson(item),
        );
        if (!present.length)
          return {
            ...entry,
            evidenceIds: [],
            fact: { ...entry.fact, unavailableAsEvidence: true as const },
          };
        const fact = { ...entry.fact };
        delete fact.unavailableAsEvidence;
        delete fact.undeliveredDocumentEvidence;
        return {
          fact: { ...fact, text: present.map(item => item.content).join('\n') },
          evidenceIds: present.map(item => item.evidenceId),
        };
      });
    },
    async revalidateEvidence(
      references: readonly EvidenceReference[],
      signal: AbortSignal,
    ) {
      return (
        !signal.aborted &&
        input.current() &&
        registry.revalidateEvidence(references, signal)
      );
    },
  };
}
