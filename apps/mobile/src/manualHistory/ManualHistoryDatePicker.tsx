import {
  DateSelectionSheet,
  type DateSelectionResult,
} from '../dateSelection/DateSelectionSheet';

/**
 * Compatibility entry for the read-only health timeline, which is scheduled
 * for removal and is intentionally not migrated. It keeps that screen's
 * `{ id, date }` contract and test ID on top of the shared date-selection
 * sheet, because the native sheet it used to name no longer exists.
 * Delete this file together with the health timeline screen; new callers use
 * `DateSelectionSheet` directly.
 */
export function ManualHistoryDatePicker({
  request,
  onResult,
}: {
  readonly request: { id: number; date: string };
  readonly onResult: (result: DateSelectionResult) => void;
}) {
  return (
    <DateSelectionSheet
      request={request}
      onResult={onResult}
      testID="manual-history-date-sheet-anchor"
    />
  );
}
