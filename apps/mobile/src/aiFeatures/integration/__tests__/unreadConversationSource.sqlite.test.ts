import {
  loadCitedSource,
  type CitedSourcePorts,
} from '../../../agent/visitQuestions/citedSource';
import { conversationSourceItem } from '../../../agent/visitQuestions/conversationEvidence';
import {
  readConversationEvidenceSource,
  visitConversationSources,
} from '../../../agent/visitQuestions/conversationSources';
import {
  firstJPEG,
  openPhotoAnalysis,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import { openLocalAgentMemoryDatabase } from '../../../storage/secureDatabase';
import {
  addMeal,
  runVisit,
  type PhotoFixture,
} from '../testSupport/visitConversationEvidenceFixture';

const ports = {
  conversation: visitConversationSources,
} as unknown as CitedSourcePorts;

/** Lets every statement that reads `table` fail, as a full or busy store does. */
async function breakReads({ archive }: PhotoFixture, table: string) {
  const execute = archive.execute.bind(archive);
  return jest
    .spyOn(archive, 'execute')
    .mockImplementation(async (sql, values) => {
      if (sql.includes(table)) throw new Error('synthetic read failure');
      return execute(sql, values);
    });
}
const closeDatabase = async () => {
  const open = jest.mocked(openLocalAgentMemoryDatabase);
  const database = await open();
  open.mockRejectedValue(new Error('synthetic closed store'));
  return { mockRestore: () => open.mockResolvedValue(database) };
};

const photo = {
  add: (f: PhotoFixture) => f.add('1', [firstJPEG]),
  remove: (f: PhotoFixture) => f.remove('1'),
};
const meal = {
  add: (f: PhotoFixture) => addMeal(f),
  remove: (f: PhotoFixture) =>
    f.archive.execute(
      "UPDATE meal_entries SET deleted_at = '2026-12-07T14:00:00.000Z'",
    ),
};

test.each([
  ['a photo whose store cannot be opened', photo, closeDatabase],
  [
    'a photo whose list cannot be read',
    photo,
    (f: PhotoFixture) => breakReads(f, 'conversation_direct_photo_replies'),
  ],
  ['a meal whose store cannot be opened', meal, closeDatabase],
  [
    'a meal that cannot be read',
    meal,
    (f: PhotoFixture) => breakReads(f, 'meal_entries'),
  ],
])(
  '%s is a failed read, not a deleted or changed source',
  async (_name, { add, remove }, fail) => {
    const f = await openPhotoAnalysis();
    try {
      await f.approve('analysis', true);
      await add(f);
      const { metadata } = await runVisit(f);
      const source = [...metadata.values()][0]!.conversationSource!;
      const item = conversationSourceItem(source);
      const current = { metadata: { conversationSource: source } };
      expect(await loadCitedSource(ports, item)).toMatchObject(current);

      const failure = await fail(f);
      await expect(loadCitedSource(ports, item)).rejects.toThrow();
      // A failed read propagates from validate and reports unavailable, never missing.
      await expect(visitConversationSources.validate(source)).rejects.toThrow();
      const { signal } = new AbortController();
      expect(await readConversationEvidenceSource(source, signal)).toEqual({
        status: 'unavailable',
      });
      failure.mockRestore();

      expect(await loadCitedSource(ports, item)).toMatchObject(current);
      expect(
        await readConversationEvidenceSource(source, signal),
      ).toMatchObject({ status: 'available' });
      await remove(f);
      expect(await loadCitedSource(ports, item)).toEqual({
        refused: 'source_deleted',
      });
      expect(await readConversationEvidenceSource(source, signal)).toEqual({
        status: 'missing',
      });
    } finally {
      f.close();
    }
  },
);
