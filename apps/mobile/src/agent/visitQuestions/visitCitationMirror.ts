import type { EvidenceReference } from '@orot/agent-runtime';
import {
  conversationIntentRequests,
  directOverviewVisitRequestText,
} from '../../aiFeatures/integration/conversationIntent';
import { visitQuestionEvidenceIdentityKey } from './evidenceAliases';
import type { VisitQuestionCandidate } from './taskContract';

const ownedRequest = directOverviewVisitRequestText(
  conversationIntentRequests['visit-questions'],
);

/** The exact preset already has an independently validated, current source
 * for each factual question. A missing repeat in the envelope is not a
 * missing source; never attach unsolicited citations from that envelope.
 * The caller still restores and revalidates every per-question source. */
export function acceptsVisitCitationMirror(
  questions: readonly VisitQuestionCandidate[],
  envelope: readonly EvidenceReference[],
  directOverviewRequest?: string,
) {
  const used = new Set(
    questions.flatMap(question =>
      question.citations.map(visitQuestionEvidenceIdentityKey),
    ),
  );
  const mirrored = new Set(envelope.map(visitQuestionEvidenceIdentityKey));
  if ([...mirrored].some(key => !used.has(key))) return false;
  return mirrored.size === used.size || directOverviewRequest === ownedRequest;
}
