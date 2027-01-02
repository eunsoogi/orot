import { t } from '../i18n';
import { DietNotice, DietProgress } from './DietNotice';
import type { useMealReviewAlbumRetry } from './useMealReviewAlbumRetry';

export function MealReviewAlbumNotice({
  registered,
  failed,
  retry,
}: {
  registered: number;
  failed: string | undefined;
  retry: ReturnType<typeof useMealReviewAlbumRetry>;
}) {
  return (
    <>
      {registered > 0 ? (
        <DietNotice
          notice={{
            message: t('diet.review.registered', { count: registered }),
          }}
        />
      ) : null}
      <DietProgress
        adding={retry.busy}
        operationId={retry.operationId}
        cancel={retry.cancel}
        exporting={false}
      />
      {failed ? (
        <DietNotice notice={{ message: failed, retryActions: retry.actions }} />
      ) : null}
    </>
  );
}
