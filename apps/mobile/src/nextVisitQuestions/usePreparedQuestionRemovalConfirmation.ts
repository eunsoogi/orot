import { useCallback, useLayoutEffect, useRef } from 'react';
import { confirmDialog } from '../ui/confirmDialog';
import { t } from '../i18n';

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

  return useCallback(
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
        const confirmed = await confirmDialog({
          title: t('visitQuestions.removeSaved.title'),
          message: t('visitQuestions.removeSaved.body'),
          cancelLabel: t('visitQuestions.review.actions.cancel'),
          confirmLabel: t('visitQuestions.removeSaved.confirm'),
          tone: 'destructive',
        });
        return confirmed && current.current === owner;
      } finally {
        if (pending.current === owner) pending.current = null;
      }
    },
    [],
  );
}
