import { Alert, AppState } from 'react-native';
import {
  useQuestionCopyPrompt,
  type AskCopies,
} from '../nextVisitQuestions/QuestionCopyPrompt';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { catalogRemovalAction } from './GeneratedReportCatalogRemoval';
import { shareConversationReport } from './protectedConversationShare';
import { generatedReportCopy as copy } from './text';
import type { GeneratedReportReader, GeneratedReportRow } from './types';

export type CatalogShare = (
  row: GeneratedReportRow,
  anchor: string,
) => (() => void) | undefined;

/** A pending share and a destructive prompt cannot compete for the same
 * route. A covered route can keep its paint but loses its outstanding offer. */
export function catalogBrowserActions(
  open: () => Promise<GeneratedReportReader>,
  current: () => boolean,
  pending: { current: AbortController | null },
  remove: (key: string) => void,
  ownership: NavigationRouteOwnership,
  ask?: AskCopies,
) {
  const onShare: CatalogShare = (row, anchor) => {
    if (!current() || pending.current?.signal.aborted === false) return;
    const controller = new AbortController();
    pending.current = controller;
    const owns = () => pending.current === controller && current();
    const cancel = () => controller.abort();
    const leave = ownership.subscribe(() => {
      if (!owns()) cancel();
    });
    shareConversationReport(row, anchor, controller, owns)
      .catch(() => 'unavailable')
      .then(result => {
        if (
          result === 'unavailable' &&
          owns() &&
          !controller.signal.aborted &&
          AppState.currentState === 'active'
        )
          Alert.alert(copy.catalogShareFailed);
      })
      .finally(() => {
        leave();
        cancel();
      });
    return cancel;
  };
  return {
    onShare,
    onRemove: catalogRemovalAction(
      open,
      current,
      pending,
      remove,
      current,
      ask,
    ),
  };
}

/** Own the route's copy-selection sheet alongside its share and remove actions. */
export function useCatalogBrowserActions(
  destination: boolean,
  ownership: NavigationRouteOwnership | undefined,
  open: () => Promise<GeneratedReportReader>,
  current: () => boolean,
  pending: { current: AbortController | null },
  setRows: (
    update: (
      previous: readonly GeneratedReportRow[],
    ) => readonly GeneratedReportRow[],
  ) => void,
) {
  const { ask, sheet } = useQuestionCopyPrompt();
  const actions =
    destination && ownership
      ? catalogBrowserActions(
          open,
          current,
          pending,
          key => setRows(previous => previous.filter(item => item.key !== key)),
          ownership,
          ask,
        )
      : {};
  return { actions, sheet };
}
