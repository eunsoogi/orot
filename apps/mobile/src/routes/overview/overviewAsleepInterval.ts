/** Rows that can affect the chart's asleep totals or its source-set agreement.
 * Both the display query and the comparison receipt use alias r. */
export const overviewAsleepIntervalCondition = `
  json_extract(r.payload_json, '$.concept') IN ('HKCategoryTypeIdentifierSleepAnalysis', 'sleep')
  AND julianday(json_extract(r.payload_json, '$.endedAt')) > julianday(r.effective_at)
  AND json_extract(r.payload_json, '$.value.text') IN ('1','3','4','5','asleepUnspecified','asleepCore','asleepDeep','asleepREM')
`;
