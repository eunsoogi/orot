import { conversationSourceUnchanged } from '../../../agent/visitQuestions/conversationSources';
import {
  firstJPEG,
  openPhotoAnalysis,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { openLocalAgentMemoryDatabase } from '../../../storage/secureDatabase';
import { runVisit } from '../testSupport/visitConversationEvidenceFixture';

/** Starts one app write while the first list of sent photos is being read. */
async function writeDuringRead(
  { archive }: Awaited<ReturnType<typeof openPhotoAnalysis>>,
  statement: string,
) {
  // The app writes through the guarded database, which tells its readers.
  const app = await openLocalAgentMemoryDatabase();
  const execute = archive.execute.bind(archive);
  const writes: Promise<unknown>[] = [];
  jest.spyOn(archive, 'execute').mockImplementation((sql, values) => {
    const read = execute(sql, values);
    if (!writes.length && sql.includes('AS attached_at'))
      writes.push(app.execute(statement));
    return read;
  });
  return writes;
}

test.each([
  [
    'an unrelated write does not make a sent photo look changed',
    "UPDATE meal_entries SET deleted_at = '2026-12-07T14:00:00.000Z' WHERE id = 'none'",
    true,
  ],
  [
    'a photo deleted meanwhile no longer opens afterwards',
    `INSERT INTO conversation_deleted_artifacts VALUES ('photo-reply:${'1'.repeat(32)}')`,
    false,
  ],
])('%s', async (_name, sql, valid) => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve('analysis', true);
    await f.add('1', [firstJPEG]);
    const { metadata } = await runVisit(f);
    const source = [...metadata.values()][0]!.conversationSource!;
    expect(await conversationSourceUnchanged(source)).toBe(true);
    const writes = await writeDuringRead(f, sql);
    expect(await conversationSourceUnchanged(source)).toBe(true);
    expect(writes).toHaveLength(1);
    await Promise.all(writes);
    expect(await conversationSourceUnchanged(source)).toBe(valid);
  } finally {
    jest.restoreAllMocks();
    f.close();
  }
});
