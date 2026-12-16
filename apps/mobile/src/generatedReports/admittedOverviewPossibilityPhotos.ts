import type { SqlDatabase } from '@orot/storage';
import { selectConversationPossibilityOriginal } from '../storage/readConversationPossibilityOriginal';
import { createReadOnlyPeriodValidation } from '../storage/readOnlyPeriodValidation';
import { displayCanonicalPossibilityPhotos } from './savedConversationPossibilityPhotos';

/** Reproof of the originally admitted Overview row only; never rerank after a tap. */
export function admittedOverviewPossibilityPhotos(
  database: SqlDatabase,
  lease: { readonly id: string; readonly version: number },
  admitted: NonNullable<
    Awaited<ReturnType<typeof selectConversationPossibilityOriginal>>
  >,
  proof: {
    current(): boolean;
    renderCurrent(): boolean;
    confirm(): Promise<boolean>;
  },
) {
  return displayCanonicalPossibilityPhotos(
    admitted.original,
    proof.renderCurrent,
    async signal => {
      const current = () =>
        !signal.aborted && proof.current() && proof.renderCurrent();
      if (!current() || !(await proof.confirm()) || !current()) return;
      const exact: { value?: typeof admitted | null } = {};
      await database.transaction(async tx => {
        exact.value = await selectConversationPossibilityOriginal(
          tx,
          database,
          {
            artifactId: admitted.original.id,
            createdAt: admitted.original.createdAt,
            lease,
          },
          current,
          createReadOnlyPeriodValidation(tx),
          'overview',
        );
      });
      if (current() && exact.value?.result && exact.value.raw === admitted.raw)
        return exact.value.original;
    },
  );
}
