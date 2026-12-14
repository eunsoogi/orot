import type { EvidenceBatch } from '@orot/agent-runtime';
import type { HealthContextReader } from '../../healthEvidence/healthContext/reader';
import type {
  ConversationHeartRateRequest,
  conversationHeartRateScope,
} from './conversationHeartRateRequest';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { registerHealthContextEvidence } from './healthContextEvidence';
import type { AiFeatureLocalData } from './localData';
import type { admitOverviewHeartRateComparison } from './overviewHeartRateComparisonRead';
import { prepareOverviewHeartRateRegistration } from './overviewHeartRateEvidence';
import { prepareWorkoutHeartRateEvidence } from './overviewWorkoutHeartRateEvidence';

type Candidate = {
  register(
    registry: LocalEvidenceReferenceRegistry,
  ): EvidenceBatch['items'][number];
  confirmProtection?(): Promise<boolean>;
};

/** Prepare the single source allowed by the current typed approval.
 * The ordinary comparison and native workout each carry their own protection proof. */
export async function prepareConversationHeartRateCandidate(input: {
  sources: {
    read: HealthContextReader;
    readOverviewHeartRate?: AiFeatureLocalData['readOverviewHeartRateSource'];
    readOverviewWorkoutHeartRate?: AiFeatureLocalData['readOverviewWorkoutHeartRateSource'];
  };
  proposed: ConversationHeartRateRequest;
  scope: ReturnType<typeof conversationHeartRateScope>;
  comparison: Awaited<ReturnType<typeof admitOverviewHeartRateComparison>>;
  overview: boolean;
  signal: AbortSignal;
  ownerSignal?: AbortSignal;
  ownerCurrent?: () => boolean;
  current(): boolean;
  confirmedCurrent(): Promise<boolean>;
}): Promise<Candidate | { gap: string } | undefined> {
  const { sources, proposed, scope, comparison, signal, current } = input;
  const proofSignal = input.ownerSignal ?? signal;
  const proofCurrent = input.ownerCurrent ?? current;
  const { category, fromInclusive, toExclusive } = proposed;
  if (category === 'workout_heart_rate') {
    const proof = await sources.readOverviewWorkoutHeartRate?.(
      { fromInclusive, toExclusive },
      proofSignal,
      proofCurrent,
    );
    if (!proof) return;
    const register = await prepareWorkoutHeartRateEvidence(proof);
    if (register && current())
      return { register, confirmProtection: () => proof.confirmProtection() };
    return;
  }
  if (comparison || input.overview) {
    const register = comparison
      ? await comparison.read(proofSignal)
      : await prepareOverviewHeartRateRegistration(
          sources.readOverviewHeartRate,
          proposed,
          proofSignal,
          proofCurrent,
        );
    if (register && current()) return { register };
    return;
  }
  if (!scope) return;
  const report = await sources.read(scope.window, [scope.topic], signal);
  if (report.limitations.includes('typed_heart_rate_scope_too_large'))
    return { gap: 'typed_heart_rate_scope_too_large_request_narrower_period' };
  if (
    report.typedHeartRate?.category !== category ||
    !(await input.confirmedCurrent())
  )
    return;
  return {
    register: registry =>
      registerHealthContextEvidence({
        read: sources.read,
        scope,
        report,
        registry,
      }),
  };
}
