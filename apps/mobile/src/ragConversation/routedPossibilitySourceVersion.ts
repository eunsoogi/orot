/** Only the final wire changes; preserve the original planner and saved recipe. */
const bases = {
  '80-alias-correction-sources': '80-alias-correction',
  '80-provider-report-output-sources': '80-provider-report-output',
  '82-alias-correction-sources': '82-alias-correction',
  '92-sources': '92',
} as const;

export const routedSourceBindingPlanners = {
  '80-alias-correction-sources': '80',
  '80-provider-report-output-sources': '80',
  '82-alias-correction-sources': '82',
  '92-sources': '83',
} as const satisfies Record<keyof typeof bases, '80' | '82' | '83'>;

export function routedPossibilitySourceBase(version: string) {
  return Object.hasOwn(bases, version)
    ? bases[version as keyof typeof bases]
    : undefined;
}

export function routedPossibilitySourceVersion<T extends string>(version: T) {
  const sources = `${version}-sources`;
  return Object.hasOwn(bases, sources)
    ? (sources as keyof typeof bases)
    : version;
}
