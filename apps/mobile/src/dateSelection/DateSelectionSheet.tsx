import { useLayoutEffect, useMemo, useRef } from 'react';
import { requireNativeComponent, StyleSheet } from 'react-native';
import type { NativeSyntheticEvent, ViewProps } from 'react-native';
import { appLocaleTag, t } from '../i18n';
import { measurePhotoViewerRail } from '../layout/usePhotoViewerRail';
import { modalRailContinuity } from '../navigation/modalRailKeyboardReflow';
import { createNavigationGeometrySnapshot } from '../navigation/navigationGeometry';
import { useNavigationWindowObservation } from '../navigation/NavigationGeometryProvider';
import { useRetainedAttachedRail } from '../navigation/useRetainedAttachedRail';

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
  readonly rail: {
    readonly side: 'left' | 'right';
    readonly laneWidth: number;
    readonly railRightInset: number;
    readonly top: number;
    readonly bottom: number;
    readonly windowWidth: number;
    readonly windowHeight: number;
  } | null;
  readonly copy: Readonly<Record<string, string>>;
}

interface DateSelectionSheetAnchorProps extends ViewProps {
  readonly request: NativeDateSelectionRequest;
  readonly onResult: (
    event: NativeSyntheticEvent<DateSelectionResult & { id: number }>,
  ) => void;
}

const NativeDateSelectionSheetAnchor =
  requireNativeComponent<DateSelectionSheetAnchorProps>(
    'DateSelectionSheetAnchor',
  );

/**
 * The single monthly date-selection calendar used by every date input in the
 * app. It wraps the native reference-date sheet (Cancel, title, Done and an
 * app-drawn month grid with its own previous/next month buttons).
 *
 * Month and year names, weekday labels, day names, the month/year wheel and
 * every VoiceOver name follow the app language: the request carries
 * `appLocaleTag()` and all control copy from `t()`, so neither the system nor
 * the bundle language decides them. The grid uses no system date picker.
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
  const currentRequest = useRef<number | null>(null);
  useLayoutEffect(() => {
    currentRequest.current = request.id;
    return () => {
      currentRequest.current = null;
    };
  }, [request.id]);
  const locale = appLocaleTag();
  const { geometry, attachedWindowID, readingWindowID, presentationDetached } =
    useNavigationWindowObservation();
  const attached =
    !presentationDetached && readingWindowID === attachedWindowID;
  // The native date host presents over the full window, even from a nested
  // presenter. It independently validates its own converted frame and axis.
  const windowGeometry =
    attached &&
    geometry &&
    createNavigationGeometrySnapshot({
      ...geometry,
      viewportBounds: geometry.windowBounds,
    });
  const measured = measurePhotoViewerRail(
    windowGeometry || null,
    { top: 0, bottom: 0 },
    true,
  );
  // Retain the exact native owner of this still-presented request. UIKit
  // independently evaluates the current control capacity from window geometry.
  const proof = useRetainedAttachedRail(
    attached ? geometry : null,
    measured && geometry
      ? {
          side: measured.side,
          laneWidth: measured.laneWidth,
          railRightInset: measured.edge,
          top: measured.top,
          bottom: measured.bottom,
          windowWidth: geometry.windowBounds.width,
          windowHeight: geometry.windowBounds.height,
        }
      : undefined,
    JSON.stringify([readingWindowID, request.id]),
    ({ geometry: previous }, incoming) =>
      attachedWindowID ? modalRailContinuity(previous, incoming) : false,
  );
  const native = useMemo<NativeDateSelectionRequest>(() => {
    return {
      ...request,
      locale,
      rail: proof?.placement ?? null,
      copy: {
        title: request.title ?? t('dateSelection.referenceDate'),
        cancel: t('dateSelection.cancel'),
        done: t('dateSelection.done'),
        preserveOriginal: t('dateSelection.preserveOriginal'),
        invalidTitle: t('dateSelection.invalidTitle'),
        invalidMessage: t('dateSelection.invalidMessage'),
        confirm: t('dateSelection.confirm'),
        previousMonth: t('dateSelection.previousMonth'),
        nextMonth: t('dateSelection.nextMonth'),
        chooseMonthYear: t('dateSelection.chooseMonthYear'),
        expanded: t('dateSelection.expanded'),
        collapsed: t('dateSelection.collapsed'),
        today: t('dateSelection.today'),
        monthColumn: t('dateSelection.monthColumn'),
        yearColumn: t('dateSelection.yearColumn'),
      },
    };
  }, [request, locale, proof]);
  return (
    <NativeDateSelectionSheetAnchor
      pointerEvents="none"
      accessibilityElementsHidden
      style={StyleSheet.absoluteFill}
      request={native}
      onResult={event => {
        const { id, ...result } = event.nativeEvent;
        if (id > 0 && id === request.id && currentRequest.current === id)
          onResult(result);
      }}
      testID={testID}
    />
  );
}
