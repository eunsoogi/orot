import { createManualHistoryRepository } from '@orot/storage';
import { createConsentAuthority } from '../../agent/execution/consentAuthority';
import { createConsentGeneration } from '../../agent/execution/consentGeneration';
import { appointment } from '../../agent/visitQuestions/testing/persistenceFixtures';
import { settledTestConnection } from '../../assistantAppearance/testSupport/settledTestConnection';
import {
  artifactId,
  questionText,
  savedVisitQuestionFixture,
} from '../../memory/testSupport/savedVisitQuestionFixture';
import { displayedVisitQuestionsBookmarkTarget } from '../../ragConversation/visitQuestionsBookmarkTarget';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';
import { createOrdinaryConversationMemoryOwner } from '../ordinaryConversationMemoryAuthority';
import { guardedNativeDatabase } from '../protectedReadEpoch';

function memoryAuthority(initial: unknown = null) {
  let stored = initial;
  let failWrite = false;
  let beforeRead: (() => Promise<void>) | undefined;
  return {
    setFailWrite(value: boolean) {
      failWrite = value;
    },
    setBeforeRead(hook?: () => Promise<void>) {
      beforeRead = hook;
    },
    authority: createConsentAuthority(
      {
        async read() {
          await beforeRead?.();
          return stored;
        },
        async write(value) {
          if (failWrite) throw new Error('Keychain unavailable.');
          stored = value;
        },
      },
      createConsentGeneration,
    ),
  };
}

async function canonicalFixture() {
  const base = await savedVisitQuestionFixture();
  const settled = settledTestConnection(base.database);
  const database = guardedNativeDatabase(
    settled,
    undefined,
    settled.transactionWithSettlement,
  );
  const storage = createConversationArtifactStorage(
    database,
    owner => owner === database,
  );
  const displayed = displayedVisitQuestionsBookmarkTarget(base.message)!;
  const auth = memoryAuthority();
  const owner = createOrdinaryConversationMemoryOwner(
    database,
    auth.authority,
    'visit-questions-link',
  );
  return { ...base, database, storage, displayed, auth, owner };
}

test('default-off, separate grants, non-canonical DB, and failed Keychain revoke fail closed', async () => {
  const f = await canonicalFixture();
  try {
    expect(await f.owner.capture()).toBeUndefined();
    const authoredNote = createOrdinaryConversationMemoryOwner(
      f.database,
      memoryAuthority().authority,
      'authored-note',
    );
    expect(await authoredNote.enable(() => true)).toBe(true);
    expect(await f.owner.capture()).toBeUndefined();

    expect(await f.owner.enable(() => true)).toBe(true);
    const admission = (await f.owner.capture())!;
    expect(admission.scope).toBe('visit-questions-link');

    // Non-canonical raw connection without nativeSettlement must refuse writes.
    const unguarded = createConversationArtifactStorage(
      f.database,
      () => false,
    );
    expect(
      await unguarded.bookmarkAutomaticVisitQuestions({
        artifactId,
        displayed: f.displayed,
        lease: { id: 'session-1', version: 0 },
        current: () => true,
        admission,
        confirmProtected: async () => true,
      }),
    ).toBeUndefined();

    // Keychain failure on revoke still clears SQLite and denies future saves.
    f.auth.setFailWrite(true);
    await expect(f.owner.revoke()).rejects.toThrow('Keychain unavailable.');
    f.auth.setFailWrite(false);
    expect(await f.owner.settingsEnrollmentIsOff()).toBe(true);
    expect(await f.owner.capture()).toBeUndefined();
    expect(
      await f.storage.bookmarkAutomaticVisitQuestions({
        artifactId,
        displayed: f.displayed,
        lease: { id: 'session-1', version: 0 },
        current: () => true,
        admission,
        confirmProtected: async () => true,
      }),
    ).toBeUndefined();
  } finally {
    f.close();
  }
});

test('happy path saves link without copying prose, reopens, and revokes on source tombstone', async () => {
  const f = await canonicalFixture();
  try {
    expect(await f.owner.enable(() => true)).toBe(true);
    const admission = (await f.owner.capture())!;
    const receipt = await f.storage.bookmarkAutomaticVisitQuestions({
      artifactId,
      displayed: f.displayed,
      lease: { id: 'session-1', version: 0 },
      current: () => true,
      admission,
      confirmProtected: async () => true,
    });
    expect(receipt).toBeDefined();
    const accepted = await receipt!.confirmTerminalReadback({
      current: () => true,
      confirmProtected: async () => true,
      accept: () => 'saved' as const,
    });
    expect(accepted).toBe('saved');

    const refs = await f.storage.listSavedGeneratedReportReferences();
    expect(refs).toEqual([
      expect.objectContaining({ artifactId, reportKind: 'visit_questions' }),
    ]);
    const reopened = await f.storage.readSavedVisitQuestionReference(
      artifactId,
      () => true,
    );
    expect(reopened).toEqual([
      expect.objectContaining({ id: 'generated', questionText }),
    ]);
    const notes = createManualHistoryRepository(f.database);
    expect(await notes.list()).toHaveLength(0);

    await f.database.execute(
      "INSERT INTO source_deletion_tombstones (source_id, deleted_at) VALUES (?, '2026-12-14T10:00:00.000Z')",
      [appointment.id],
    );
    expect(await f.storage.listSavedGeneratedReportReferences()).toEqual([]);
    expect(
      await f.storage.readSavedVisitQuestionReference(artifactId, () => true),
    ).toBeNull();
  } finally {
    f.close();
  }
});

test('direct same-primary appointment correction during Keychain await fails closed and preserves the foreign edit', async () => {
  const f = await canonicalFixture();
  try {
    expect(await f.owner.enable(() => true)).toBe(true);
    const admission = (await f.owner.capture())!;
    const updatedPayload = JSON.stringify({
      ...appointment,
      notes: '외래 일정 수정됨',
    });
    let injected = false;
    f.auth.setBeforeRead(async () => {
      if (injected) return;
      injected = true;
      await f.database.execute(
        'UPDATE appointments SET payload_json = ? WHERE id = ?',
        [updatedPayload, appointment.id],
      );
    });
    const receipt = await f.storage.bookmarkAutomaticVisitQuestions({
      artifactId,
      displayed: f.displayed,
      lease: { id: 'session-1', version: 0 },
      current: () => true,
      admission,
      confirmProtected: async () => true,
    });
    expect(injected).toBe(true);
    expect(receipt).toBeUndefined();
    expect(await f.storage.listSavedGeneratedReportReferences()).toEqual([]);
    const row = (
      await f.database.execute(
        'SELECT payload_json FROM appointments WHERE id = ?',
        [appointment.id],
      )
    ).rows[0];
    expect(row?.payload_json).toBe(updatedPayload);
  } finally {
    f.close();
  }
});

test('source mutation during post-readback protection await blocks terminal acceptance', async () => {
  const f = await canonicalFixture();
  try {
    expect(await f.owner.enable(() => true)).toBe(true);
    const admission = (await f.owner.capture())!;
    const receipt = await f.storage.bookmarkAutomaticVisitQuestions({
      artifactId,
      displayed: f.displayed,
      lease: { id: 'session-1', version: 0 },
      current: () => true,
      admission,
      confirmProtected: async () => true,
    });
    expect(receipt).toBeDefined();
    const accept = jest.fn(() => 'saved' as const);
    const result = await receipt!.confirmTerminalReadback({
      current: () => true,
      confirmProtected: async () => {
        await f.database.execute(
          'UPDATE appointments SET payload_json = ? WHERE id = ?',
          [
            JSON.stringify({ ...appointment, notes: '사후 수정' }),
            appointment.id,
          ],
        );
        return true;
      },
      accept,
    });
    expect(result).toBeUndefined();
    expect(accept).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});
