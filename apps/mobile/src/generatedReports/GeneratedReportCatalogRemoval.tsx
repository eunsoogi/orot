import type { ReactNode } from 'react';
import { Alert } from 'react-native';
import { MaterialLibrarySwipeRow } from '../layout/MaterialLibrarySwipeRow';
import type { GeneratedReportReader, GeneratedReportRow } from './types';
import { generatedReportCopy as copy } from './text';
import { canRemoveCatalogRow } from './otherCatalogExclusions';
import { AuthoredVisitAnswerDeletionError } from './preserveAuthoredVisitAnswers';

/** Swipe and accessibility actions share the same protected deletion prompt. */
export function GeneratedReportCatalogRemoval({
  row,
  remove,
  revealed,
  onReveal,
  children,
  divider,
}: {
  readonly row: GeneratedReportRow;
  readonly remove?: (row: GeneratedReportRow) => void;
  readonly revealed: boolean;
  readonly onReveal: (next: boolean) => void;
  readonly children: (
    insideSwipeFace: boolean,
    closedRowRemove?: () => void,
  ) => ReactNode;
  readonly divider: boolean;
}) {
  if (!remove || !canRemoveCatalogRow(row)) return children(false);
  const requestRemove = () => {
    onReveal(false);
    remove(row);
  };
  return (
    <MaterialLibrarySwipeRow
      disabled={false}
      nativeDeleteAppearance="full-size-delete"
      divider={divider}
      revealed={revealed}
      onRevealedChange={onReveal}
      testID={`generated-report-swipe-${row.key}`}
      faceTestID={`generated-report-${row.key}-face`}
      actions={[
        {
          testID: `generated-report-remove-${row.key}`,
          label: copy.catalogRemove,
          symbol: 'trash',
          tone: 'destructive',
          onPress: requestRemove,
        },
      ]}
    >
      {children(true, revealed ? undefined : requestRemove)}
    </MaterialLibrarySwipeRow>
  );
}

/** One exact browser request owns the prompt, including delayed callbacks. */
export function catalogRemovalAction(
  open: () => Promise<GeneratedReportReader>,
  current: () => boolean,
  pending: { current: AbortController | null },
  remove: (key: string) => void,
) {
  return (row: GeneratedReportRow) => {
    if (!current() || pending.current?.signal.aborted === false) return;
    const controller = new AbortController();
    pending.current = controller;
    requestGeneratedReportCatalogRemoval(row, open, current, controller, () =>
      remove(row.key),
    );
  };
}

/** Keep a cancelled prompt inert even when native hands back an old callback. */
export async function requestGeneratedReportCatalogRemoval(
  row: GeneratedReportRow,
  open: () => Promise<GeneratedReportReader>,
  current: () => boolean,
  controller: AbortController,
  removed: () => void,
) {
  if (!current()) return;
  const live = () => current() && !controller.signal.aborted;
  const failed = (error?: unknown) => {
    if (live())
      Alert.alert(
        copy.catalogRemoveFailed,
        error instanceof AuthoredVisitAnswerDeletionError
          ? copy.catalogRemoveAuthoredVisitAnswer
          : undefined,
      );
  };
  let awaitingConfirmation = false;
  try {
    const reader = await open();
    if (!live()) return;
    const remove = await reader.prepareCatalogRemoval?.(
      row,
      controller.signal,
      live,
    );
    if (!live()) return;
    if (!remove) {
      failed();
      return;
    }
    let confirming = false;
    Alert.alert(
      copy.catalogRemove,
      copy.catalogRemoveConfirmation,
      [
        {
          text: copy.catalogRemoveCancel,
          style: 'cancel',
          onPress: () => controller.abort(),
        },
        {
          text: copy.catalogRemove,
          style: 'destructive',
          onPress: () => {
            if (confirming) return;
            if (!live()) {
              controller.abort();
              return;
            }
            confirming = true;
            remove()
              .then(didRemove => {
                if (!live()) return;
                if (didRemove) removed();
                else failed();
              }, failed)
              .finally(() => controller.abort());
          },
        },
      ],
      {
        cancelable: true,
        onDismiss: () => {
          if (!confirming) controller.abort();
        },
      },
    );
    awaitingConfirmation = true;
  } catch (error) {
    failed(error);
  } finally {
    if (!awaitingConfirmation) controller.abort();
  }
}
