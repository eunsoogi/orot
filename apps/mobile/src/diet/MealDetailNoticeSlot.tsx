import { DietNotice, DietProgress, type DietNoticeContent } from './DietNotice';

/**
 * The one notice slot under the 식사 상세 title (#3307/#3311 design): the progress banner of
 * an export or of photos being added first, then the export notice, then the detail notice
 * with its "등록한 식사 보기" link.
 * An export that ends quietly leaves the detail notice to show again (#3315).
 */
export function MealDetailNoticeSlot({
  adding = false,
  operationId,
  cancel,
  preparing,
  exportNotice,
  detailNotice,
  onOpenMeal,
}: {
  readonly adding?: boolean;
  readonly operationId?: string;
  readonly cancel?: () => void;
  readonly preparing: boolean;
  readonly exportNotice: DietNoticeContent | null;
  readonly detailNotice: DietNoticeContent | null;
  readonly onOpenMeal: (mealId: string) => void;
}) {
  // Adding clears both notices before it starts, so its banner never joins one.
  return (
    <>
      <DietProgress
        adding={adding}
        operationId={operationId}
        cancel={cancel}
        exporting={preparing}
      />
      {preparing ? null : exportNotice ? (
        <DietNotice notice={exportNotice} />
      ) : detailNotice ? (
        <DietNotice notice={detailNotice} onOpenMeal={onOpenMeal} />
      ) : null}
    </>
  );
}
