import { useLayoutEffect, useRef } from 'react';
import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';
import { catalogRowOwner, isCatalogDeletionSelection } from './catalogRowOwner';
import { useQuestionCopyPrompt } from '../nextVisitQuestions/QuestionCopyPrompt';
import { catalogRemovalAction } from './GeneratedReportCatalogRemoval';
import { canRemoveCatalogRow } from './otherCatalogExclusions';
import { openGeneratedReportReader } from './readers';
import { generatedReportCopy as copy } from './text';
import type { GeneratedReportRow } from './types';

/** A registered action belongs to the exact admitted body revision. After a
 * committed deletion, its own invalidation may retire that body before Back. */
export function useGeneratedReportDetailRemoval(input: {
  row: GeneratedReportRow;
  ownership?: NavigationRouteOwnership;
  revision?: number;
  visible: boolean;
  current: () => boolean;
  presented?: () => boolean;
  routeCurrent: () => boolean;
  onDeleted?: () => Promise<boolean>;
}) {
  const {
    row,
    ownership,
    revision,
    visible,
    current,
    routeCurrent,
    onDeleted,
  } = input;
  const { ask, sheet } = useQuestionCopyPrompt();
  const pending = useRef<AbortController | null>(null);
  const latest = useRef(input);
  latest.current = input;
  useLayoutEffect(() => {
    // Losing focus ends the prompt even if this retained route comes back
    // before native delivers the old confirmation.
    const cancel = () => pending.current?.abort();
    const unsubscribe = ownership?.subscribe(() => {
      if (!ownership.isCurrent()) cancel();
    });
    return () => {
      unsubscribe?.();
      cancel();
    };
  }, [row, ownership]);
  const sameRoute = () =>
    latest.current.row === row &&
    latest.current.ownership === ownership &&
    latest.current.visible &&
    ownership?.isCurrent() === true &&
    routeCurrent();
  const catalogCurrent = catalogRowOwner(row);
  const active =
    visible &&
    Boolean(onDeleted) &&
    Boolean(ownership) &&
    revision !== undefined &&
    isCatalogDeletionSelection(row) &&
    Boolean(row.removalVersion) &&
    // A row listed as unavailable is deleted in the list, never from here.
    !row.unavailable &&
    canRemoveCatalogRow(row) &&
    catalogCurrent?.() === true;
  const admitted = () =>
    sameRoute() &&
    latest.current.revision === revision &&
    catalogCurrent?.() === true &&
    current();
  const remove = catalogRemovalAction(
    openGeneratedReportReader,
    admitted,
    pending,
    () => {
      onDeleted?.().catch(() => false);
    },
    sameRoute,
    ask,
  );
  const label = copy.catalogRemove;
  useNavigationRouteActions(
    active
      ? [
          {
            id: `generated-material-detail-delete:${revision}`,
            testID: 'generated-material-detail-delete',
            label,
            accessibilityLabel: label,
            systemImageName: 'trash',
            destructive: true,
            disabled: !(input.presented ?? admitted)(),
            onPress: () => remove(row),
          },
        ]
      : [],
    visible,
  );
  return sheet;
}
