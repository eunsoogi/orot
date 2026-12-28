import { t } from '../i18n';
import type { sendReviewedDirectPhotoGroup } from './sendReviewedDirectPhotoGroup';

type Failure = Exclude<
  Awaited<ReturnType<typeof sendReviewedDirectPhotoGroup>>,
  { status: 'answer' }
>;

/** Use the same static context message as a text turn; all other photo failures
 * retain their existing presentation and never display provider text. */
export function directPhotoFailureCopy(result: Failure, unavailable: string) {
  if (result.status === 'context_limit')
    return t('ragConversation.possibilityContextLimit');
  return result.status === 'unsupported' ||
    result.status === 'unavailable' ||
    (result.status === 'refused' && result.reason === 'provider')
    ? unavailable
    : undefined;
}
