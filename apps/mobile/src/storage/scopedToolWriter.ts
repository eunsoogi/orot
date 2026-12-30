import type { SqlExecutor } from '@orot/storage';
import type { ConversationToolEvent } from '@orot/agent-runtime';
import type { ToolLineage } from './conversationToolLineage';
import type { SavedPeriodSummarySource } from '../diseaseHypotheses/savedSummaries';
import type { FilteredToolPeriod } from './conversationToolFilteredPeriod';
import { assertSummaryPeriodCurrent } from './symptomSummaryPeriods';
import {
  readFilteredToolPeriod,
  validateScopedFilteredToolPeriod,
} from './conversationToolFilteredPeriod';
import {
  capturedScopedConversationPeriod,
  scopedConversationPeriodKey,
} from '../aiFeatures/integration/scopedConversationPeriodCapture';
import { scopedFilteredToolProofs } from './scopedFilteredToolProof';
import { stable } from '../aiFeatures/integration/stableEvidenceReference';
import { healthContextRevision } from '../healthEvidence/healthContext/scope';
import {
  proveOwnedScopedPeriod,
  sealOwnedScopedPeriods,
  retiredScopedPeriod,
  type ScopedPeriodProof,
  type ScopedPeriodCheck,
} from './scopedPeriodWriterProof';

type Source = ToolLineage[number];
type Owner = { sessionId: string; messageId: string; sessionVersion: number };
type Bound = {
  event: string;
  dependencies: string;
  sessionId: string;
  proofs: ReadonlyMap<string, readonly ScopedPeriodProof[]>;
  owner?: Owner;
};
const captures = new WeakMap<ToolLineage, Bound>();
const canonical = (value: unknown) => stable(JSON.parse(JSON.stringify(value)));
const key = (source: Source) => {
  if ('kind' in source && source.kind === 'health_context_period')
    return scopedConversationPeriodKey(source);
  if ('kind' in source && source.kind === 'filtered_medication_period')
    return canonical(source);
};
const current = (proof: ScopedPeriodProof) =>
  proof.run.current() && !proof.run.nativeRetired();

/** Actual tool capture binds only the exact event/dependency projection and
 * its original action scope. No capability enters JSON or a cold reader. */
export function bindScopedToolCapture(
  event: ConversationToolEvent,
  dependencies: ToolLineage,
  sessionId?: string,
) {
  const proofs = new Map<string, readonly ScopedPeriodProof[]>();
  for (const source of dependencies) {
    const captured =
      'kind' in source && source.kind === 'health_context_period'
        ? capturedScopedConversationPeriod(source)
        : 'kind' in source && source.kind === 'filtered_medication_period'
          ? scopedFilteredToolProofs(source)
          : undefined;
    if (!captured?.length) continue;
    const id = key(source)!;
    if (proofs.has(id) || captured.some(proof => !current(proof)))
      throw retiredScopedPeriod();
    proofs.set(id, captured);
  }
  if (!proofs.size) return;
  if (!sessionId) throw retiredScopedPeriod();
  const first = [...proofs.values()][0]![0]!.run;
  if ([...proofs.values()].flat().some(proof => proof.run !== first))
    throw retiredScopedPeriod();
  captures.set(dependencies, {
    event: canonical(event),
    dependencies: canonical(dependencies),
    sessionId,
    proofs,
  });
}
export function bindScopedToolOwner(
  event: ConversationToolEvent,
  dependencies: ToolLineage,
  owner: Owner,
) {
  const bound = captures.get(dependencies);
  if (!bound) return;
  if (
    bound.owner ||
    bound.sessionId !== owner.sessionId ||
    bound.event !== canonical(event) ||
    bound.dependencies !== canonical(dependencies)
  )
    throw retiredScopedPeriod();
  bound.owner = { ...owner };
}
export function createScopedToolWriter(
  input: Owner & { event: ConversationToolEvent; dependencies?: ToolLineage },
) {
  if (!input.dependencies) return;
  const bound = captures.get(input.dependencies);
  if (!bound) return;
  if (
    !bound.owner ||
    canonical(bound.owner) !==
      canonical({
        sessionId: input.sessionId,
        messageId: input.messageId,
        sessionVersion: input.sessionVersion,
      }) ||
    bound.event !== canonical(input.event) ||
    bound.dependencies !== canonical(input.dependencies)
  )
    throw retiredScopedPeriod();
  const live = () => [...bound.proofs.values()].flat().every(current);
  if (!live()) throw retiredScopedPeriod();
  return {
    checkDecoded(event: ConversationToolEvent, sources: ToolLineage) {
      const keys = sources.map(key);
      if (
        bound.event !== canonical(event) ||
        !live() ||
        [...bound.proofs.keys()].some(
          id => keys.filter(k => k === id).length !== 1,
        )
      )
        throw retiredScopedPeriod();
      const checks = new Map<string, ScopedPeriodCheck[]>();
      const prove = async (
        tx: SqlExecutor,
        source: Source,
        validate: Parameters<typeof proveOwnedScopedPeriod>[0]['validate'],
      ) => {
        const id = key(source)!;
        const proofs = bound.proofs.get(id);
        if (!proofs?.length) throw retiredScopedPeriod();
        const positive = [];
        for (const proof of proofs)
          positive.push(
            await proveOwnedScopedPeriod({
              proof,
              tx,
              current: () => current(proof),
              validate,
            }),
          );
        checks.set(id, positive);
      };
      return {
        async period(
          tx: SqlExecutor,
          source: SavedPeriodSummarySource,
          required: boolean,
        ) {
          if (!required || !bound.proofs.has(key(source)!))
            return assertSummaryPeriodCurrent(tx, source, required);
          await prove(tx, source, report => {
            if (healthContextRevision(source.scope, report) !== source.revision)
              throw retiredScopedPeriod();
          });
        },
        async filtered(
          tx: SqlExecutor,
          source: FilteredToolPeriod,
          required: boolean,
        ) {
          if (!required || !bound.proofs.has(key(source)!)) {
            await readFilteredToolPeriod(tx, source, required);
            return;
          }
          await prove(tx, source, report =>
            validateScopedFilteredToolPeriod(tx, source, report),
          );
        },
        commit(tx: SqlExecutor) {
          sealOwnedScopedPeriods(
            tx,
            [...bound.proofs.keys()].flatMap(
              id => checks.get(id) ?? [undefined],
            ),
            live,
            () => {},
          );
        },
      };
    },
  };
}
