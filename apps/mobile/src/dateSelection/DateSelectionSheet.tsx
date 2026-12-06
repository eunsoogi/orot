import { useMemo } from 'react';
import { requireNativeComponent, StyleSheet } from 'react-native';
import type { NativeSyntheticEvent, ViewProps } from 'react-native';
import { appLocaleTag, t } from '../i18n';

/**
 * One request to open the shared monthly date sheet. Dates are civil
 * `YYYY-MM-DD` values; the sheet never converts them to instants.
 *
 * - `date` is the caller's existing value. When it is nonempty and the user
 *   presses Done without touching the calendar, the sheet returns nothing so
 *   the existing value stays authoritative.
 * - `initial` is only the month and day shown first when `date` is empty;
 *   Done commits it as a new selection.
 * - `minimum` and `maximum` bound the selectable days. Omitted bounds mean the
 *   full four-digit range 0000-01-01 through 9999-12-31.
 * - `title` names the sheet; it defaults to the reference-date title.
 */
export interface DateSelectionRequest {
  readonly id: number;
  readonly date: string;
  readonly initial?: string;
  readonly minimum?: string;
  readonly maximum?: string;
  readonly title?: string;
}

/** Cancel and drag dismissal return neither field. */
export type DateSelectionResult = { date?: string; error?: string };

interface NativeDateSelectionRequest extends DateSelectionRequest {
  readonly locale: string;
  readonly copy: Readonly<Record<string, string>>;
}

interface DateSelectionSheetAnchorProps extends ViewProps {
  readonly request: NativeDateSelectionRequest;
  readonly onResult: (event: NativeSyntheticEvent<DateSelectionResult>) => void;
}

const NativeDateSelectionSheetAnchor =
  requireNativeComponent<DateSelectionSheetAnchorProps>(
    'DateSelectionSheetAnchor',
  );

/**
 * The single monthly date-selection calendar used by every date input in the
 * app. It wraps the native reference-date sheet (Cancel, title, Done and an
 * inline system month grid).
 *
 * Month and year names, weekday labels, the month/year chooser and VoiceOver
 * names follow the app language: the request carries `appLocaleTag()` and the
 * sheet copy from `t()`, so the system language never decides them.
 *
 * Keep the anchor mounted while a request may be open; the native view
 * presents from the window that contains it and a new `id` opens one sheet.
 */
export function DateSelectionSheet({
  request,
  onResult,
  testID = 'date-selection-sheet-anchor',
}: {
  readonly request: DateSelectionRequest;
  readonly onResult: (result: DateSelectionResult) => void;
  readonly testID?: string;
}) {
  const locale = appLocaleTag();
  const native = useMemo<NativeDateSelectionRequest>(
    () => ({
      ...request,
      locale,
      copy: {
        title: request.title ?? t('dateSelection.referenceDate'),
        cancel: t('dateSelection.cancel'),
        done: t('dateSelection.done'),
        preserveOriginal: t('dateSelection.preserveOriginal'),
        invalidTitle: t('dateSelection.invalidTitle'),
        invalidMessage: t('dateSelection.invalidMessage'),
        confirm: t('dateSelection.confirm'),
      },
    }),
    [request, locale],
  );
  return (
    <NativeDateSelectionSheetAnchor
      pointerEvents="none"
      accessibilityElementsHidden
      style={StyleSheet.absoluteFill}
      request={native}
      onResult={event => onResult(event.nativeEvent)}
      testID={testID}
    />
  );
}
