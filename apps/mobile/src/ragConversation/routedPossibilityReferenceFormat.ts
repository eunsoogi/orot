import type {
  TaskResponderContract,
  TaskResponderInput,
} from '@orot/agent-runtime';
import { discriminatePossibilityAnswer } from './discriminatedPossibilitySchema';
import {
  addOwnedPossibilityReferences,
  supportingEvidenceRule,
} from './ownedPossibilityReportReferences';
import {
  hasDiscriminatedPossibilitySchema,
  usesOwnedSupportingEvidence,
  type RoutedPossibilityTaskVersion,
} from './routedPossibilityVersions';

export function routedPossibilityResponseSchema<T>(
  task: TaskResponderContract<T>,
  version: RoutedPossibilityTaskVersion,
  packedFinal: (input: TaskResponderInput) => boolean,
): Pick<TaskResponderContract<T>, 'createResultSchema'> {
  if (!hasDiscriminatedPossibilitySchema(version) || !task.createResultSchema)
    return {};
  return {
    createResultSchema(...args) {
      const result = discriminatePossibilityAnswer(
        task.createResultSchema!(...args),
      );
      return usesOwnedSupportingEvidence(version) && packedFinal(args[0])
        ? addOwnedPossibilityReferences(result)
        : result;
    },
  };
}

export function withOwnedPossibilityPortableReferences(
  enabled: boolean,
  text: string,
) {
  return enabled
    ? text.replace(
        '"answerKind":"grounded","answer":',
        '"answerKind":"grounded","supportingEvidenceIds":["used evidenceId strings"],"answer":',
      ) +
        ' ' +
        supportingEvidenceRule
    : text;
}
