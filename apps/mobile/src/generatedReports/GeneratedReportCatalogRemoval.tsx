import {
  removalBody,
  showSkipped,
  type AskCopies,
} from '../nextVisitQuestions/QuestionCopyPrompt';
import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { Alert, View } from 'react-native';
import { canShareConversationReport } from './protectedConversationShare';
import type { CatalogShare } from './catalogBrowserActions';
import { MaterialLibrarySwipeRow } from '../layout/MaterialLibrarySwipeRow';
import type { GeneratedReportReader, GeneratedReportRow } from './types';
import { generatedReportCopy as copy } from './text';
import { canRemoveCatalogRow } from './otherCatalogExclusions';
import { presentConfirmation } from '../ui/confirmDialog';

/** The native chooser must stay with this mounted row, even if the same
 * persistent ID appears again after navigation. VoiceOver uses the same actions. */
export function GeneratedReportCatalogRemoval({
  row,
  disabled = false,
  remove,
  share,
  revealed,
  onReveal,
  children,
  divider,
}: {
  readonly row: GeneratedReportRow;
  readonly remove?: (row: GeneratedReportRow) => void;
  readonly share?: CatalogShare;
  readonly revealed: boolean;
  readonly onReveal: (next: boolean) => void;
  readonly children: (
    insideSwipeFace: boolean,
    closedRowRemove?: () => void,
    closedRowShare?: () => void,
  ) => ReactNode;
  readonly divider: boolean;
  readonly disabled?: boolean;
}) {
  const instance = useId();
  const owner = useRef<object | null>(null);
  const render = {};
  useLayoutEffect(() => {
    owner.current = render;
    return () => {
      owner.current = null;
    };
  });
  if (!remove || !canRemoveCatalogRow(row)) return children(false);
  const anchor = `generated-report-owner-${instance}-${row.key}`;
  const requestShare =
    share && canShareConversationReport(row)
      ? () => {
          if (disabled || owner.current !== render) return;
          onReveal(false);
          share(row, anchor);
        }
      : undefined;
  const requestRemove = () => {
    if (disabled || owner.current !== render) return;
    onReveal(false);
    remove(row);
  };
  const deletion = {
    testID: `generated-report-remove-${row.key}`,
    label: copy.catalogRemove,
    symbol: 'trash',
    tone: 'destructive' as const,
    onPress: () => {
      if (!requestShare || revealed) requestRemove();
    },
  };
  const surface = (
    <MaterialLibrarySwipeRow
      disabled={disabled}
      nativeDeleteAppearance="full-size-delete"
      divider={divider}
      revealed={revealed}
      onRevealedChange={onReveal}
      testID={`generated-report-swipe-${row.key}`}
      faceTestID={`generated-report-${row.key}-face`}
      actions={
        requestShare
          ? [
              {
                testID: `generated-report-share-${instance}-${row.key}`,
                label: copy.catalogShare,
                caption: copy.catalogShare,
                symbol: 'square.and.arrow.up',
                tone: 'primary',
                iconOnly: true,
                onPress: () => {
                  if (revealed) requestShare();
                },
              },
              { ...deletion, iconOnly: true },
            ]
          : [deletion]
      }
    >
      {revealed || disabled
        ? children(true)
        : children(true, requestRemove, requestShare)}
    </MaterialLibrarySwipeRow>
  );
  return requestShare ? (
    <View collapsable={false} testID={anchor}>
      {surface}
    </View>
  ) : (
    surface
  );
}

/** One exact browser request owns the prompt, including delayed callbacks. */
export function catalogRemovalAction(
  open: () => Promise<GeneratedReportReader>,
  current: () => boolean,
  pending: { current: AbortController | null },
  remove: (key: string) => void,
  committedCurrent = current,
  ask?: AskCopies,
) {
  return (row: GeneratedReportRow) => {
    if (!current() || pending.current?.signal.aborted === false) return;
    const controller = new AbortController();
    pending.current = controller;
    requestGeneratedReportCatalogRemoval(
      row,
      open,
      current,
      controller,
      () => remove(row.key),
      committedCurrent,
      ask,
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
  committedCurrent = current,
  ask?: AskCopies,
) {
  if (!current()) return;
  const live = () => current() && !controller.signal.aborted;
  const failed = () => {
    if (live()) Alert.alert(copy.catalogRemoveFailed);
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
    if (row.origin === 'visit' && remove.notice && ask) {
      const choice = await ask({
        notice: remove.notice,
        records: true,
        title: copy.catalogRemove,
        cancelLabel: copy.catalogRemoveCancel,
        confirmLabel: copy.catalogRemove,
        signal: controller.signal,
      });
      if (!choice || !live()) return;
      if (await remove(choice)) {
        showSkipped(choice);
        if (!controller.signal.aborted && committedCurrent()) removed();
      } else failed();
      return;
    }
    let confirming = false;
    presentConfirmation(
      copy.catalogRemove,
      row.origin === 'visit'
        ? removalBody(
            true,
            remove.notice ?? { answers: [], calls: 0, reports: 0, memories: 0 },
          )
        : copy.catalogRemoveConfirmation,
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
                // The committed event can retire the body, not its exact route.
                if (didRemove) {
                  if (!controller.signal.aborted && committedCurrent())
                    removed();
                } else failed();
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
  } catch {
    failed();
  } finally {
    if (!awaitingConfirmation) controller.abort();
  }
}
