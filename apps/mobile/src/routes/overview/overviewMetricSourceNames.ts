import { t } from '../../i18n';

/** Display only the labels carried by compatible records in this projection.
 * Never return source identifiers or invent a label for unknown metadata. */
export function overviewMetricSourceNames(
  rows: readonly Readonly<Record<string, unknown>>[],
): string[] {
  const names = new Set<string>();
  let unknown = false;
  for (const row of rows) {
    if (typeof row.name === 'string' && row.name.trim()) names.add(row.name);
    else unknown = true;
  }
  const sorted = [...names].sort();
  if (unknown) sorted.push(t('overview.sourceUnknown'));
  return sorted;
}
