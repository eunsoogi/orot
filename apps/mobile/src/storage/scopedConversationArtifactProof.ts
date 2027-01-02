import type { SqlExecutor } from '@orot/storage';
import {
  isPeriodSummarySource,
  type SavedPeriodSummarySource,
} from '../diseaseHypotheses/savedSummaries';
import type { ConversationArtifact } from './conversationArtifactTypes';
import type { ConversationRetentionCandidate } from '../ragConversation/conversationRetention';
import {
  isConversationPhotoSource,
  isVisitConversationSource,
} from '../conversationTools/conversationArtifactSources';
import {
  capturedScopedConversationPeriod,
  scopedConversationPeriodKey,
} from '../aiFeatures/integration/scopedConversationPeriodCapture';
import type { scopedConversationRetentionOf } from '../ragConversation/scopedConversationRetention';
import type { scopedHealthLiveProof } from '../healthEvidence/healthContext/scopedHealthLiveProof';
import { healthContextRevision } from '../healthEvidence/healthContext/scope';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import {
  proveOwnedScopedPeriod,
  sealOwnedScopedPeriods,
  type ScopedPeriodCheck,
} from './scopedPeriodWriterProof';
import { stable } from '../aiFeatures/integration/stableEvidenceReference';

type Owner = NonNullable<ReturnType<typeof scopedConversationRetentionOf>>;
type Proof = NonNullable<ReturnType<typeof scopedHealthLiveProof>>;
type Bound = {
  owner: Owner;
  id: string;
  sessionId: string;
  version: number;
  periods: ReadonlyMap<string, readonly Proof[]>;
  core: string;
  initialResponse?: string;
  delivery?: string;
};
const artifacts = new WeakMap<ConversationArtifact, Bound>();
const key = (source: ConversationArtifact['sources'][number]) =>
  isConversationPhotoSource(source) ||
  isVisitConversationSource(source) ||
  !isPeriodSummarySource(source)
    ? undefined
    : scopedConversationPeriodKey(source);
const periodKeys = (value: ConversationArtifact) =>
  value.sources.map(key).filter((v): v is string => v !== undefined);
const invalid = () =>
  new RetainedSourceInvalidError(
    'The original retained health evidence owner retired.',
  );
const receiptKey = (value: unknown) =>
  value === undefined ? undefined : stable(JSON.parse(JSON.stringify(value)));
const artifactCore = (value: ConversationArtifact) => {
  const core = { ...value };
  delete core.initialResponse;
  delete core.delivery;
  return stable(JSON.parse(JSON.stringify(core)));
};
const unchangedOrRemoved = (before: unknown, after: unknown) =>
  after === undefined || receiptKey(before) === receiptKey(after);
function sameArtifact(
  bound: Bound,
  value: ConversationArtifact,
  version: number,
) {
  const keys = periodKeys(value);
  return (
    bound.id === value.id &&
    bound.sessionId === value.sessionId &&
    bound.version === version &&
    bound.core === artifactCore(value) &&
    (value.initialResponse === undefined ||
      bound.initialResponse === receiptKey(value.initialResponse)) &&
    (value.delivery === undefined ||
      bound.delivery === receiptKey(value.delivery)) &&
    [...bound.periods.keys()].every(k => keys.filter(v => v === k).length === 1)
  );
}

/** Only the exact candidate consumed by its actual retained turn can hand an
 * original source proof across materialization into the existing writer. */
export function bindScopedConversationArtifact(
  candidate: ConversationRetentionCandidate,
  value: ConversationArtifact,
  owner: Owner | undefined,
  version: number,
) {
  const periods = new Map<string, readonly Proof[]>();
  for (const source of candidate.sources) {
    if (
      isConversationPhotoSource(source) ||
      isVisitConversationSource(source) ||
      !isPeriodSummarySource(source)
    )
      continue;
    const proofs = capturedScopedConversationPeriod(source);
    if (!proofs?.length) continue;
    const id = scopedConversationPeriodKey(source)!;
    if (
      !owner ||
      proofs.some(proof => !owner.ownsRun(proof.run)) ||
      periods.has(id)
    )
      throw invalid();
    periods.set(id, proofs);
  }
  if (!periods.size) return;
  if (!owner) throw invalid();
  const bound = {
    owner,
    id: value.id,
    sessionId: value.sessionId,
    version,
    periods,
    core: artifactCore(value),
    initialResponse: receiptKey(value.initialResponse),
    delivery: receiptKey(value.delivery),
  };
  if (!sameArtifact(bound, value, version)) throw invalid();
  artifacts.set(value, bound);
}

/** Existing opening/media sanitization can copy the exact pending artifact.
 * It cannot substitute a source or extend the original lease. */
export function carryScopedConversationArtifact(
  original: ConversationArtifact,
  copied: ConversationArtifact,
  owner: Owner | undefined,
  version: number,
) {
  const bound = artifacts.get(original);
  if (!bound) return;
  if (
    bound.owner !== owner ||
    !owner.current() ||
    !sameArtifact(bound, original, version) ||
    !sameArtifact(bound, copied, version) ||
    !unchangedOrRemoved(original.initialResponse, copied.initialResponse) ||
    !unchangedOrRemoved(original.delivery, copied.delivery)
  )
    throw invalid();
  artifacts.set(copied, bound);
}

export function scopedConversationWriter(
  value: ConversationArtifact,
  version: number,
) {
  const bound = artifacts.get(value);
  if (!bound) return undefined;
  if (!bound.owner.current() || !sameArtifact(bound, value, version))
    throw invalid();
  return {
    checkDecoded(decoded: ConversationArtifact, signal?: AbortSignal) {
      if (
        !bound.owner.current() ||
        !sameArtifact(bound, decoded, version) ||
        receiptKey(value.initialResponse) !==
          receiptKey(decoded.initialResponse) ||
        receiptKey(value.delivery) !== receiptKey(decoded.delivery)
      )
        throw invalid();
      const checked = new Map<string, ScopedPeriodCheck[]>();
      return {
        owns(source: SavedPeriodSummarySource) {
          return bound.periods.has(scopedConversationPeriodKey(source)!);
        },
        async validate(tx: SqlExecutor, source: SavedPeriodSummarySource) {
          const id = scopedConversationPeriodKey(source)!;
          const proofs = bound.periods.get(id);
          if (!proofs?.length) throw invalid();
          const checks: ScopedPeriodCheck[] = [];
          for (const proof of proofs) {
            checks.push(
              await proveOwnedScopedPeriod({
                proof,
                tx,
                signal,
                current: () => bound.owner.ownsRun(proof.run),
                validate(report) {
                  if (
                    healthContextRevision(source.scope, report) !==
                    source.revision
                  )
                    throw invalid();
                },
              }),
            );
          }
          checked.set(id, checks);
        },
        commit(tx: SqlExecutor, requireCurrent: () => void) {
          const all = [...bound.periods.keys()].flatMap(
            id => checked.get(id) ?? [undefined],
          );
          sealOwnedScopedPeriods(
            tx,
            all,
            () => bound.owner.current(),
            requireCurrent,
          );
        },
      };
    },
  };
}
