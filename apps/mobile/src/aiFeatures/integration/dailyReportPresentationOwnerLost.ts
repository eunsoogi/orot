/** Whether a display lookup was read from a store owner that has since been
 * replaced. Its saved body and actions are then never shown; the new owner's
 * saved values are read instead. */
export function dailyReportPresentationOwnerLost(value: object | null) {
  const owner =
    value && 'presentationOwner' in value
      ? (value as { presentationOwner?: () => boolean }).presentationOwner
      : undefined;
  return owner?.() === false;
}
