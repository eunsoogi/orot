import type { EvidenceItem, TaskResponderContract } from '@orot/agent-runtime';
import { consultedPossibilityGuide } from './consultedPossibilityWire';
import { ownSparsePossibilityWriter } from './ownedSparsePossibilityWriter';
import { reportOwnedConsultedClinicalRejection } from './ownedConsultedWriterDiagnostic';
import { isPossibilityEvidenceIdentifierRejection } from './possibilityEvidenceIdentifierProse';
import {
  statesUnconfirmedConsultedExamDate,
  unsupportedConsultedExamDate,
} from './consultedDocumentDates';
import {
  correctsRoutedPossibilityWithoutRejectedResponse,
  type RoutedPossibilityTaskVersion,
} from './routedPossibilityVersions';
import {
  routedOverviewDirectVersion,
  routedOverviewOwnedReadVersion,
  usesOverviewConsultedResult,
  usesConsultedPossibilityResult,
} from './routedPossibilityExperimentOwners';
import type { LocalEvidenceIdentityResolver } from '../aiFeatures/integration/deletionAwareEvidence';
import { appDataReads } from '../conversationTools/appDataReads';
import { createOwnedRepeatedHealthReadProof } from './ownedRepeatedHealthReadProof';
import { isLivePossibilityAttempt } from '../conversationTools/possibilityOriginalReceipt';

type Owns = (item: EvidenceItem) => boolean;
const consultedShape =
  'The task responder returned an invalid envelope: consulted_shape.';
const aliasLeak = 'The report prose exposed a current evidence identifier.';

/** A distinct staged report execution identity, never an automatic fallback.
 * Live protected resource owners, not candidate payload fields, admit sources. */
export function routedPossibilityTerminalContract<T>(
  version: RoutedPossibilityTaskVersion,
  base: TaskResponderContract<T>,
  ownsHealth?: Owns,
  ownsDocument?: Owns,
  ownsMedication?: Owns,
  resolveHealth?: LocalEvidenceIdentityResolver,
): Partial<
  Pick<
    TaskResponderContract<T>,
    | 'stagedConsultedResult'
    | 'retireStagedNativeCallback'
    | 'omitRejectedResponseForInvalidResult'
    | 'correctionInstructionForInvalidEnvelope'
    | 'correctionInstructionForInvalidResult'
    | 'validateResult'
  >
> {
  if (!usesConsultedPossibilityResult(version)) {
    // Retain established correction behavior for its recorded execution versions.
    return correctsRoutedPossibilityWithoutRejectedResponse(version)
      ? {
          omitRejectedResponseForInvalidResult:
            isPossibilityEvidenceIdentifierRejection,
        }
      : {};
  }
  const ownedFirstRead = version === routedOverviewOwnedReadVersion;
  const proveCurrentHealth =
    (version === routedOverviewDirectVersion || ownedFirstRead) &&
    ownsHealth &&
    resolveHealth
      ? createOwnedRepeatedHealthReadProof(ownsHealth, resolveHealth)
      : undefined;
  return {
    // Fresh stock runs release their exact native producer only after the
    // current graph has accepted the matching protected tool result.
    ...(usesOverviewConsultedResult(version) && {
      retireStagedNativeCallback: true as const,
    }),
    stagedConsultedResult: {
      ...(ownedFirstRead && {
        initialLocalRead: {
          toolId: appDataReads.health,
          input: { detail: 'summary' },
        },
      }),
      ...(proveCurrentHealth && {
        provesFinalAfterRead(tool, batch) {
          // Administrative rows, empty topics and incomplete/ambiguous coverage
          // cannot skip the existing research decision.
          return (
            tool === appDataReads.health && Boolean(proveCurrentHealth(batch))
          );
        },
      }),
      ownsSource(item, tool) {
        if (tool === 'local-health-context')
          return ownsHealth?.(item) === true || ownsMedication?.(item) === true;
        if (tool === 'local-medical-documents')
          return ownsDocument?.(item) === true;
        return false;
      },
      mayOmitOptionalRead(input, tool) {
        return (
          tool === 'local-medical-documents' &&
          isLivePossibilityAttempt(input.context, input.request)
        );
      },
      adapt(request, input, repair, omittedOptionalRead) {
        const writer = consultedPossibilityGuide(
          request,
          input.evidence.items,
          ownsHealth,
          ownsDocument,
          repair,
          omittedOptionalRead,
          ownedFirstRead,
        );
        return writer && ownedFirstRead && ownsHealth && resolveHealth
          ? ownSparsePossibilityWriter(
              writer,
              input.evidence.items,
              ownsHealth,
              resolveHealth,
              repair,
            )
          : writer;
      },
    },
    correctionInstructionForInvalidEnvelope(reason) {
      return reason === consultedShape
        ? 'Return the complete guided result again. Include all five required body fields for a grounded answer. Keep the same supported facts and uncertainty; do not invent missing content, provide source identifiers, or add extra fields. Genuine clarification or refusal remains a plain conversation result.'
        : base.correctionInstructionForInvalidEnvelope?.(reason);
    },
    validateResult(value, input, boundCitations) {
      if (
        statesUnconfirmedConsultedExamDate(
          value,
          input.evidence.items,
          ownsDocument,
        )
      )
        return { status: 'invalid', reason: unsupportedConsultedExamDate };
      const result = base.validateResult(value, input, boundCitations);
      if (
        ownedFirstRead &&
        result.status === 'invalid' &&
        result.reason === 'The answer contained a definitive clinical claim.'
      )
        reportOwnedConsultedClinicalRejection(value, input);
      return result;
    },
    correctionInstructionForInvalidResult(reason) {
      if (reason === unsupportedConsultedExamDate)
        return 'Preserve verified findings, but state an unknown exam date as unconfirmed. Never use a print, capture or import date as an exam date.';
      const supported = base.correctionInstructionForInvalidResult?.(reason);
      return supported && reason === aliasLeak
        ? 'Return the complete guided result again without disclosing identifiers in human-readable fields. Preserve current evidence, exact quotations and uncertainty.'
        : supported;
    },
  };
}
