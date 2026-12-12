import {
  DietExportProgress,
  DietNotice,
  type DietNoticeContent,
} from './DietNotice';

/**
 * The one notice slot under the 식사 상세 title (#3307/#3311 design): the preparing banner
 * first, then the export notice, then the detail notice with its "등록한 식사 보기" link.
 * An export that ends quietly leaves the detail notice to show again (#3315).
 */
export function MealDetailNoticeSlot({
  preparing,
  exportNotice,
  detailNotice,
  onOpenMeal,
}: {
  readonly preparing: boolean;
  readonly exportNotice: DietNoticeContent | null;
  readonly detailNotice: DietNoticeContent | null;
  readonly onOpenMeal: (mealId: string) => void;
}) {
  if (preparing) return <DietExportProgress />;
  if (exportNotice) return <DietNotice notice={exportNotice} />;
  if (detailNotice)
    return <DietNotice notice={detailNotice} onOpenMeal={onOpenMeal} />;
  return null;
}
