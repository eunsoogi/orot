import { useCallback, useLayoutEffect, useRef } from 'react';
import { Alert } from 'react-native';
import { t } from '../i18n';
import { currentCanonicalEvidenceOwner } from '../storage/canonicalEvidenceOwner';
import {
  emptyQuestionCopies,
  questionCopies,
} from '../storage/visitQuestionCopies';
import { useQuestionCopyPrompt } from './QuestionCopyPrompt';

type QuestionIdentity = { readonly identity?: { readonly id: string } };

/** A pending confirmation belongs to the exact draft that opened it. */
export function usePreparedQuestionRemovalConfirmation(draftOwner: unknown) {
  const current = useRef<object | null>(null);
  const pending = useRef<object | null>(null);
  useLayoutEffect(() => {
    current.current = {};
    return () => {
      current.current = null;
    };
  }, [draftOwner]);

  const { ask, sheet } = useQuestionCopyPrompt();
  const confirmRemoval = useCallback(
    async (
      saved: readonly { readonly id: string }[],
      selected: readonly QuestionIdentity[],
    ) => {
      const selectedIds = new Set(
        selected.map(question => question.identity?.id),
      );
      if (!saved.some(question => !selectedIds.has(question.id))) return true;
      const owner = current.current;
      if (!owner || pending.current === owner) return false;
      pending.current = owner;
      try {
        const ids = saved.map(row => row.id).filter(id => !selectedIds.has(id));
        const db = currentCanonicalEvidenceOwner();
        const notice = db
          ? await questionCopies(db, { ids })
          : emptyQuestionCopies();
        if (current.current !== owner) return false;
        const confirmed = await ask({
          notice,
          records: false,
          title: t('visitQuestions.removeSaved.title'),
          cancelLabel: t('visitQuestions.review.actions.cancel'),
          confirmLabel: t('visitQuestions.removeSaved.confirm'),
        });
        return current.current === owner ? confirmed : false;
      } catch {
        if (current.current === owner)
          Alert.alert(t('visitQuestions.save.storageFailed'));
        return false;
      } finally {
        if (pending.current === owner) pending.current = null;
      }
    },
    [ask],
  );
  return { confirmRemoval, sheet };
}
