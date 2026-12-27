import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import { sharedDatabaseReadSection } from './exclusiveDatabaseSection';
import { ownedTransactionReadEpoch } from './guardedRecordTransaction';
import {
  matchesOrdinaryConversationMemoryEnrollment,
  readExistingMemoryEnrollment,
} from './ordinaryConversationMemoryEnrollment';
import { acquireIndependentReadEpoch } from './protectedReadEpoch';

export interface CapturedVisitQuestionsLinkAdmission {
  readonly database: SqlDatabase;
  readonly scope: 'visit-questions-link';
  readonly generation: number;
  readonly deviceEpoch: string;
  isCurrent(): boolean;
  confirmDevice(): Promise<boolean>;
}

export interface VisitQuestionsLinkWriteReceipt {
  readonly artifactId: string;
  readonly revision: string;
  readonly enrollmentGeneration: number;
  confirmTerminalReadback<T>(input: {
    current: () => boolean;
    confirmProtected: () => Promise<boolean>;
    accept: () => T;
  }): Promise<T | undefined>;
}

export async function setupVisitQuestionLinkGuards(tx: SqlExecutor) {
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS saved_visit_question_tombstone
    AFTER INSERT ON conversation_deleted_artifacts BEGIN
      DELETE FROM saved_visit_question_refs WHERE artifact_id = NEW.id;
    END`);
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS saved_visit_question_invalid_parent
    AFTER INSERT ON conversation_invalid_parents BEGIN
      DELETE FROM saved_visit_question_refs WHERE artifact_id = NEW.id;
    END`);
}

type Dependencies = Readonly<{
  database: SqlDatabase;
  ensure: () => Promise<void>;
  isCurrentDatabase: (owner: SqlDatabase) => boolean;
  originalSql: string;
  catalogSql: string;
  setupTables: (tx: SqlExecutor) => Promise<void>;
  resolve: (
    tx: SqlExecutor,
    row: Record<string, unknown> | undefined,
    id: string,
    current: () => boolean,
    savedDisplay?: boolean,
  ) => Promise<{ target: string; revision: string } | null>;
}>;

/** Owner-bound canonical writer + registered-read-epoch terminal proof.
 * External awaits stay outside the SQL transaction so a stale writer cannot
 * undo a committed direct appointment correction. */
export function createVisitQuestionsLinkBookmark({
  database,
  ensure,
  isCurrentDatabase,
  originalSql,
  catalogSql,
  setupTables,
  resolve,
}: Dependencies) {
  return async function bookmarkAutomaticVisitQuestions(input: {
    artifactId: string;
    displayed: string;
    lease: { id: string; version: number };
    current: () => boolean;
    admission: CapturedVisitQuestionsLinkAdmission;
    confirmProtected: () => Promise<boolean>;
    /** Keeps the proof of the stored link when an error follows the commit. */
    onCommitted?: (receipt: VisitQuestionsLinkWriteReceipt) => void;
  }): Promise<VisitQuestionsLinkWriteReceipt | undefined> {
    const live = () =>
      isCurrentDatabase(database) &&
      input.current() &&
      input.admission.isCurrent() &&
      input.admission.scope === 'visit-questions-link' &&
      input.admission.database === database;
    if (!live()) return undefined;
    if ((await input.confirmProtected()) !== true || !live()) return undefined;
    if ((await input.admission.confirmDevice()) !== true || !live())
      return undefined;
    await ensure();
    if (!live()) return undefined;

    const receipt = (
      expectedRevision: string,
    ): VisitQuestionsLinkWriteReceipt => ({
      artifactId: input.artifactId,
      revision: expectedRevision,
      enrollmentGeneration: input.admission.generation,
      async confirmTerminalReadback(terminal) {
        const readEpoch = acquireIndependentReadEpoch(database);
        if (!readEpoch) return undefined;
        let retired = false;
        const stopWatch = readEpoch.beforeDispatch(() => {
          retired = true;
        });
        if (!stopWatch) {
          readEpoch.dispose();
          return undefined;
        }
        const epochLive = () =>
          !retired && readEpoch.current() && live() && terminal.current();
        try {
          if (!epochLive()) return undefined;
          const runRead = sharedDatabaseReadSection(database);
          if (!runRead) return undefined;
          const verified = await runRead(async readExec => {
            if (!epochLive()) return false;
            const row = (
              await readExec.execute(
                `SELECT b.revision, a.result_json, a.session_id, a.created_at ${catalogSql} AND a.id = ? AND s.id = ? AND s.version = ?`,
                [input.artifactId, input.lease.id, input.lease.version],
              )
            ).rows[0];
            if (row?.revision !== expectedRevision || !epochLive())
              return false;
            const enrollment = await readExistingMemoryEnrollment(
              readExec,
              'visit-questions-link',
            );
            if (
              enrollment.generation !== input.admission.generation ||
              !matchesOrdinaryConversationMemoryEnrollment(
                enrollment,
                input.admission.deviceEpoch,
              ) ||
              !epochLive()
            )
              return false;
            const resolved = await resolve(
              readExec,
              row,
              input.artifactId,
              epochLive,
              false,
            );
            return Boolean(
              resolved &&
              resolved.revision === expectedRevision &&
              resolved.target === input.displayed &&
              epochLive(),
            );
          });
          if (!verified || !epochLive()) return undefined;
          if ((await terminal.confirmProtected()) !== true || !epochLive())
            return undefined;
          if ((await input.admission.confirmDevice()) !== true || !epochLive())
            return undefined;
          return terminal.accept();
        } finally {
          stopWatch();
          readEpoch.dispose();
        }
      },
    });
    let committed: VisitQuestionsLinkWriteReceipt | undefined;
    try {
      await database.transaction(async tx => {
        if (ownedTransactionReadEpoch(tx) === undefined || !live()) return;
        const enrollment = await readExistingMemoryEnrollment(
          tx,
          'visit-questions-link',
        );
        if (
          enrollment.generation !== input.admission.generation ||
          !matchesOrdinaryConversationMemoryEnrollment(
            enrollment,
            input.admission.deviceEpoch,
          ) ||
          !live()
        )
          return;
        const row = (
          await tx.execute(
            `SELECT a.result_json, a.session_id, a.created_at FROM conversation_artifacts a ${originalSql} AND a.id = ? AND s.id = ? AND s.version = ?`,
            [input.artifactId, input.lease.id, input.lease.version],
          )
        ).rows[0];
        const result = await resolve(tx, row, input.artifactId, live, false);
        if (!result || result.target !== input.displayed || !live()) return;

        await setupTables(tx);
        await tx.execute(
          'INSERT INTO saved_visit_question_refs VALUES (?, ?, ?) ON CONFLICT(artifact_id) DO NOTHING',
          [input.artifactId, result.revision, new Date().toISOString()],
        );
        const sealEpoch = ownedTransactionReadEpoch(tx);
        if (sealEpoch === undefined || !live())
          throw new RetainedSourceInvalidError(
            'The visit link write lost canonical ownership.',
          );
        const pinRow = (
          await tx.execute(
            `SELECT b.revision, a.result_json, a.session_id, a.created_at ${catalogSql} AND a.id = ? AND s.id = ? AND s.version = ?`,
            [input.artifactId, input.lease.id, input.lease.version],
          )
        ).rows[0];
        const recheckedEnrollment = await readExistingMemoryEnrollment(
          tx,
          'visit-questions-link',
        );
        const rechecked = await resolve(
          tx,
          pinRow,
          input.artifactId,
          live,
          false,
        );
        if (
          pinRow?.revision !== result.revision ||
          rechecked?.revision !== result.revision ||
          rechecked.target !== input.displayed ||
          recheckedEnrollment.generation !== input.admission.generation ||
          !matchesOrdinaryConversationMemoryEnrollment(
            recheckedEnrollment,
            input.admission.deviceEpoch,
          ) ||
          ownedTransactionReadEpoch(tx) !== sealEpoch ||
          !live()
        )
          throw new RetainedSourceInvalidError(
            'The displayed visit report moved before saving.',
          );
        tx.commit();
        committed = receipt(result.revision);
        input.onCommitted?.(committed);
      });
    } catch (error) {
      if (error instanceof RetainedSourceInvalidError) return undefined;
      throw error;
    }
    return committed;
  };
}
