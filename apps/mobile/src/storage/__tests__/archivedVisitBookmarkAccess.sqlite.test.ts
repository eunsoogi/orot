import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import {
  artifactId,
  questionText,
  rationale,
  savedVisitQuestionFixture,
} from '../../memory/testSupport/savedVisitQuestionFixture';

const lease = { id: 'selected', version: 0 };

test.each([
  'save',
  'abandoned',
  'wrong lease',
  'owner retired',
  'replaced',
  'closed',
  'denied at commit',
] as const)(
  'the existing archived Visit writer consumes one exact protected preview: %s',
  async mode => {
    const f = await savedVisitQuestionFixture({ includePersonalSource: true });
    try {
      const page = await conversationSavedHistoryDisplayOption(
        async () => f.storage,
      )(lease.id, lease.version, new AbortController().signal);
      const row = page.rows[0];
      if (row?.kind !== 'answer' || !row.archivedVisitBookmark)
        throw new Error('Expected an admitted synthetic archive marker.');
      let active = true;
      const current = () => active;
      const preview = await f.storage.readArchivedVisitBookmarkPreview({
        marker: row.archivedVisitBookmark,
        lease,
        current,
      });
      if (!preview) throw new Error('Expected exact synthetic preview.');
      expect(preview.questions).toEqual([
        expect.objectContaining({
          id: f.generated.identity.id,
          questionText,
          rationale,
        }),
      ]);
      expect(await f.rawPinIds()).toEqual([]);
      const confirmProtected = jest.fn(async () => true);
      if (mode === 'abandoned')
        f.storage.abandonArchivedVisitBookmarkPreview(preview);
      else if (mode === 'owner retired') active = false;
      else if (mode === 'replaced') await f.replaceQuestionText('Replacement');
      else if (mode === 'closed') await f.retireArchived('closed');
      else if (mode === 'denied at commit')
        confirmProtected.mockResolvedValue(false).mockResolvedValueOnce(true);
      const input = {
        preview,
        lease: mode === 'wrong lease' ? { ...lease, version: 1 } : lease,
        current,
        confirmProtected,
      };
      if (mode === 'denied at commit') {
        await expect(
          f.storage.bookmarkArchivedVisitQuestions(input),
        ).rejects.toThrow('The visit preview lost native protection.');
        expect(confirmProtected).toHaveBeenCalledTimes(2);
      } else
        await expect(
          f.storage.bookmarkArchivedVisitQuestions(input),
        ).resolves.toBe(mode === 'save');
      expect(await f.rawPinIds()).toEqual(mode === 'save' ? [artifactId] : []);
      if (mode === 'save') {
        expect(await f.readOriginal()).toEqual([
          { id: f.generated.identity.id, questionText, rationale },
        ]);
        await expect(
          f.storage.bookmarkArchivedVisitQuestions(input),
        ).resolves.toBe(false);
        expect(await f.rawPinIds()).toEqual([artifactId]);
      }
    } finally {
      f.close();
    }
  },
);
