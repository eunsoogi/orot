import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import type { ConversationSubmittedInput } from '../../ragConversation/conversationSubmittedInput';
import {
  date,
  setup,
} from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { listGeneratedReports, listRecentMaterial } from '../catalog';
import { prepareConversationCatalogRemoval } from '../conversationCatalogExclusions';

const exclusivePhotoId = '11111111-1111-4111-8111-111111111111';
const importedDocumentId = '22222222-2222-4222-8222-222222222222';
const syntheticHash: `sha256:${string}` = `sha256:${'a'.repeat(64)}`;

function ocrInput(
  requestId: string,
  sourceId: string,
  question = 'Synthetic attachment question',
): ConversationSubmittedInput {
  return {
    schemaVersion: 1,
    inputRevision: 1,
    sessionId: 'selected',
    requestId,
    question,
    ocr: {
      providerId: 'synthetic-provider',
      modelId: 'synthetic-model',
      recipient: 'synthetic-recipient',
      remoteProcessing: false,
      consentScope: {
        purpose: 'conversation',
        policyVersion: '1',
        dataCategories: ['document_ocr'],
      },
      source: { id: sourceId, contentHash: syntheticHash },
      deletionGeneration: 1,
      sections: [
        {
          id: 'sec-1',
          text: 'Synthetic OCR text',
          startOffset: 0,
          endOffset: 18,
          pageNumber: 1,
        },
      ],
    },
  };
}

async function saveAttachmentPossibility(
  f: Awaited<ReturnType<typeof setup>>,
  id: string,
  sourceId: string,
  question = 'Synthetic attachment question',
) {
  const submittedInput = ocrInput(id, sourceId, question);
  await f.storage.startRequest({
    id,
    sessionId: 'selected',
    sessionVersion: 0,
    question,
    createdAt: date,
    submittedInput,
  });
  await f.storage.append({
    id,
    sessionId: 'selected',
    createdAt: date,
    question,
    answer: 'Synthetic attachment-backed answer',
    providerId: 'synthetic-provider',
    modelId: 'synthetic-model',
    status: 'complete',
    entryIntent: 'possibilities',
    submittedInput,
    sources: [],
    citations: [],
  });
}

test('deletes an attachment-backed possibility report, queues exclusive photo cleanup, and stays gone after reopen', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'orot-attachment-removal-'));
  const path = join(directory, 'records.sqlite');
  try {
    const f = await setup(path);
    try {
      await saveAttachmentPossibility(f, 'target', exclusivePhotoId);
      await f.save('other', { entryIntent: 'possibilities' });
      const rows = await listGeneratedReports(f.db, undefined, true);
      const row = rows.find(candidate => candidate.id === 'target');
      expect(row?.removalVersion).toBeTruthy();
      const committed = jest.fn();
      const confirm = await prepareConversationCatalogRemoval(
        f.db,
        row!,
        { current: () => true, confirmProtected: async () => true },
        committed,
      );
      expect(await confirm?.()).toBe(true);
      expect(await confirm?.()).toBe(false);
      expect(committed).toHaveBeenCalledTimes(1);
      expect(committed.mock.calls[0]?.[0]?.artifactIds).toEqual(
        new Set(['target']),
      );

      expect((await listGeneratedReports(f.db)).map(i => i.id)).toEqual([
        'other',
      ]);
      expect((await listRecentMaterial(f.db)).map(i => i.id)).toEqual([
        'other',
      ]);
      expect(await f.display(['target'])).toEqual([null]);
      const retained = await f.db.execute(
        "SELECT id FROM conversation_removed_material_questions WHERE id='target'",
      );
      expect(retained.rows).toEqual([]);
      const cleanup = await f.db.execute(
        'SELECT source_id, pending FROM conversation_session_photo_cleanup WHERE source_id=?',
        [exclusivePhotoId],
      );
      expect(cleanup.rows).toEqual([
        { source_id: exclusivePhotoId, pending: 1 },
      ]);
      const removed = await f.db.execute(
        'SELECT id FROM conversation_request_removed_sources WHERE id=?',
        [exclusivePhotoId],
      );
      expect(removed.rows).toEqual([{ id: exclusivePhotoId }]);
    } finally {
      f.close();
    }

    const reopened = openSqliteTestDatabase(path);
    try {
      expect(
        (await listGeneratedReports(reopened.database)).map(i => i.id),
      ).toEqual(['other']);
      expect(
        (await listRecentMaterial(reopened.database)).map(i => i.id),
      ).toEqual(['other']);
      const deleted = await reopened.database.execute(
        "SELECT id FROM conversation_deleted_artifacts WHERE id='target'",
      );
      expect(deleted.rows).toEqual([{ id: 'target' }]);
    } finally {
      reopened.close();
    }
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
});

test('deleting an attachment-backed report preserves imported source_records and peer-referenced photos', async () => {
  const f = await setup();
  try {
    await f.db.execute(
      "INSERT INTO source_records (id, ingested_at, payload_json) VALUES (?, ?, '{}')",
      [importedDocumentId, date],
    );
    await saveAttachmentPossibility(f, 'target', importedDocumentId);
    await saveAttachmentPossibility(f, 'peer-shared', exclusivePhotoId);
    await saveAttachmentPossibility(f, 'target-shared', exclusivePhotoId);

    const rows = await listGeneratedReports(f.db, undefined, true);
    for (const id of ['target', 'target-shared']) {
      const row = rows.find(candidate => candidate.id === id);
      const confirm = await prepareConversationCatalogRemoval(f.db, row!, {
        current: () => true,
        confirmProtected: async () => true,
      });
      expect(await confirm?.()).toBe(true);
    }

    expect(
      (
        await f.db.execute('SELECT id FROM source_records WHERE id=?', [
          importedDocumentId,
        ])
      ).rows,
    ).toEqual([{ id: importedDocumentId }]);
    const cleanup = await f.db.execute(
      'SELECT source_id FROM conversation_session_photo_cleanup',
    );
    const removed = await f.db.execute(
      'SELECT id FROM conversation_request_removed_sources',
    );
    expect(cleanup.rows).toEqual([]);
    expect(removed.rows).toEqual([]);
    expect((await listGeneratedReports(f.db)).map(i => i.id)).toEqual([
      'peer-shared',
    ]);
  } finally {
    f.close();
  }
});

test('cancel, denied protection, and stale version leave attachment-backed reports and cleanup queues untouched', async () => {
  const f = await setup();
  try {
    await saveAttachmentPossibility(f, 'target', exclusivePhotoId, '');
    const row = (await listGeneratedReports(f.db, undefined, true)).find(
      candidate => candidate.id === 'target',
    )!;
    let current = true;
    let positive = true;
    const authority = {
      current: () => current,
      confirmProtected: async () => positive,
    };

    const cancelled = await prepareConversationCatalogRemoval(
      f.db,
      row,
      authority,
    );
    current = false;
    expect(await cancelled?.()).toBe(false);
    current = true;

    const denied = await prepareConversationCatalogRemoval(
      f.db,
      row,
      authority,
    );
    positive = false;
    expect(await denied?.()).toBe(false);
    positive = true;

    const stale = await prepareConversationCatalogRemoval(f.db, row, authority);
    await f.db.execute(
      'UPDATE conversation_artifact_sessions SET version=version+1',
    );
    expect(await stale?.()).toBe(false);
    expect((await listGeneratedReports(f.db)).map(i => i.id)).toEqual([
      'target',
    ]);
    const cleanup = await f.db.execute(
      'SELECT source_id FROM conversation_session_photo_cleanup',
    );
    expect(cleanup.rows).toEqual([]);
  } finally {
    f.close();
  }
});
