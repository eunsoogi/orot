import type { HealthPatternPlan } from '../../healthEvidence/healthContext/healthPatternCatalog';

export const questionTokens = [
  'comparison',
  'outcome',
  'difference',
  'similarity',
] as const;
type Token = (typeof questionTokens)[number];
type Question = readonly [Token, Token, Token];
type QuestionForm =
  | 'comparisonDifference'
  | 'outcomeDifference'
  | 'comparisonSimilarity'
  | 'outcomeSimilarity';

const forms = new Map<string, QuestionForm>([
  ['comparison,outcome,difference', 'comparisonDifference'],
  ['outcome,comparison,difference', 'outcomeDifference'],
  ['comparison,outcome,similarity', 'comparisonSimilarity'],
  ['outcome,comparison,similarity', 'outcomeSimilarity'],
]);

function validTokens(value: unknown): value is Question {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every(token => questionTokens.some(known => token === known))
  );
}

export function questionForm(value: unknown) {
  return validTokens(value) ? forms.get(value.join(',')) : undefined;
}

export function admittedQuestion(value: unknown): Question | undefined {
  return validTokens(value) && questionForm(value)
    ? Object.freeze([value[0], value[1], value[2]])
    : undefined;
}

export type SuggestedHealthPatternPlan = HealthPatternPlan & {
  readonly questionAst?: Question;
};
