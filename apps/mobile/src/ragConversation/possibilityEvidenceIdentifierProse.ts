import type {
  EvidenceItem,
  EvidenceReference,
  TaskResponderContract,
} from '@orot/agent-runtime';
import { localClaimKey } from './localEvidenceClaims';
import { isObject } from './taskHistory';
import { requestsRoutedPossibilityReport } from './structuredPossibilityReport';
import type { GroundedRagAnswer } from './task';

const leakedIdentifier =
  'The report prose exposed a current evidence identifier.';

export function isPossibilityEvidenceIdentifierRejection(reason: string) {
  return reason === leakedIdentifier;
}

const identifierNeighbor = /[A-Za-z0-9_-]/u;
const quotations = /“([^”\n]+)”|「([^」\n]+)」|"([^"\n]+)"/gu;

export function hasWholePossibilityIdentifier(
  prose: string,
  sought: string,
): boolean {
  let from = 0;
  while (from < prose.length) {
    const found = prose.indexOf(sought, from);
    if (found < 0) return false;
    if (
      !identifierNeighbor.test(prose[found - 1] ?? '') &&
      !identifierNeighbor.test(prose[found + sought.length] ?? '')
    )
      return true;
    from = found + 1;
  }
  return false;
}

/** Only the aliases the current responder received are prohibited. A quotation
 * is exempt only when its exact text occurs in current verified cited evidence. */
export function possibilityEvidenceIdentifiersLeak(
  prose: string,
  items: readonly EvidenceItem[],
  citations: readonly EvidenceReference[],
): boolean {
  const ids = new Set(items.map(item => item.evidenceId).filter(Boolean));
  const citedKeys = new Set(citations.map(localClaimKey));
  const cited = items.filter(item => citedKeys.has(localClaimKey(item)));
  const withoutVerifiedQuotations = withoutExactPossibilityQuotations(
    prose,
    cited,
  );
  return [...ids].some(id =>
    hasWholePossibilityIdentifier(withoutVerifiedQuotations, id),
  );
}

export function withoutExactPossibilityQuotations(
  prose: string,
  sources: readonly EvidenceItem[],
) {
  return prose.replace(quotations, (quote, curly, corner, ascii) => {
    const exact: string = curly ?? corner ?? ascii;
    return sources.some(item =>
      hasWholePossibilityIdentifier(item.content, exact),
    )
      ? ' '.repeat(quote.length)
      : quote;
  });
}

/** v77 validates the final report, after clinical and mixed-source projection. */
export function withPossibilityEvidenceIdentifierProse(
  base: TaskResponderContract<GroundedRagAnswer>,
): TaskResponderContract<GroundedRagAnswer> {
  return {
    ...base,
    correctionInstructionForInvalidResult(reason) {
      if (reason === leakedIdentifier)
        return 'Return the complete result envelope again. Use exact evidence IDs only in citations and structured source-reference fields, not in human-readable report bodies. Preserve current evidence, exact source quotations and clinical uncertainty.';
      return base.correctionInstructionForInvalidResult?.(reason);
    },
    createMessages(input) {
      const messages = base.createMessages(input);
      if (!requestsRoutedPossibilityReport(input)) return messages;
      return messages.map(message => {
        if (message.role !== 'user' || typeof message.content !== 'string')
          return message;
        const payload = JSON.parse(message.content);
        return {
          ...message,
          content: JSON.stringify({
            ...payload,
            evidenceIdentifierUse:
              'Use internal evidence identifiers only in citations and structured source-reference fields, never in report prose except in exact source quotations.',
          }),
        };
      });
    },
    validateResult(value, input, citations) {
      const result = base.validateResult(value, input, citations);
      if (
        result.status !== 'valid' ||
        !requestsRoutedPossibilityReport(input) ||
        !isObject(value) ||
        value.answerKind !== 'grounded' ||
        // The validated mixed-report branches render exact source claims in
        // app-owned templates and discard the model-authored free prose.
        'localClaims' in value ||
        'literature' in value ||
        !possibilityEvidenceIdentifiersLeak(
          result.value.answer,
          input.evidence.items,
          citations ?? [],
        )
      )
        return result;
      return { status: 'invalid', reason: leakedIdentifier };
    },
  };
}
