import { readHealthQuantityContext } from './quantityQuery';
import { scopedQuantityMutationPredicate } from './scopedQuantityMutationPredicate';
import { readScopedQuantityMembers } from './readScopedQuantityMembers';
import { capturePatternMembership } from './scopedPatternMembership';
import { healthContextCalendarParameter } from './calendarSql';
import { stableJson } from '../../aiFeatures/integration/evidenceUtils';

/** Preserve the selected quantity result exactly. A protected Pattern scope
 * adds its own complete raw members beside the existing aggregation. */
export async function readPatternScopedQuantity(
  ...args: Parameters<typeof readHealthQuantityContext>
) {
  const result = await readHealthQuantityContext(...args);
  const [
    tx,
    days,
    ,
    family = 'all',
    dataAvailableThrough,
    indexedLatest = false,
    calendarTimestampKeys,
    mode,
    selectedPoints,
  ] = args;
  await capturePatternMembership(
    tx,
    'quantity',
    [
      family,
      dataAvailableThrough ?? null,
      indexedLatest,
      calendarTimestampKeys ?? healthContextCalendarParameter(days),
      stableJson(selectedPoints ?? []),
    ],
    (groupKey, signal) =>
      mode
        ? Promise.resolve(undefined)
        : readScopedQuantityMembers(tx, {
            days,
            family,
            dataAvailableThrough,
            indexedLatest,
            calendarTimestampKeys,
            selectedPoints,
            groupKey,
            signal,
          }),
    mode
      ? undefined
      : scopedQuantityMutationPredicate({
          days,
          family,
          dataAvailableThrough,
          indexedLatest,
          calendarTimestampKeys,
          selectedPoints,
        }),
  );
  return result;
}
