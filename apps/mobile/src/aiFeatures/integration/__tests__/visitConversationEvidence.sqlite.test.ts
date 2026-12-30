import { VisitQuestionCreateSchema } from '@orot/domain';
import { visitConversationSources } from '../../../agent/visitQuestions/conversationSources';
import {
  decoded,
  firstJPEG,
  openPhotoAnalysis,
  period,
  photoId,
  secondJPEG,
  photoReplyProse,
  wrappedPhotoReply,
} from '../../../healthEvidence/testSupport/conversationPhotoAnalysisFixture';
import {
  addMeal,
  runVisit as visit,
  sentImages,
} from '../testSupport/visitConversationEvidenceFixture';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { savedConversationCitations } from '../savedVisitQuestionConversationSources';
import { lacksSourceSpan } from '../savedVisitQuestionValidation';

// The reviewed period uses the device time zone, so the label date does too.
const attached = new Intl.DateTimeFormat('en-CA', {
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
}).format(new Date(period.fromInclusive));

test.each([
  [firstJPEG, '손등의 붉은 부위', 'bare'],
  [secondJPEG, '팔의 푸른 자국', 'bare'],
  [firstJPEG, '손등의 붉은 부위', 'described'],
  [secondJPEG, '팔의 푸른 자국', 'fenced'],
] as const)(
  'new visit questions get the sent JPEG bytes and a dated, image-dependent citation without a prompt',
  async (jpeg, observation, form) => {
    const f = await openPhotoAnalysis(
      form === 'bare'
        ? {}
        : {
            reply: () => wrappedPhotoReply(JSON.stringify([observation]), form),
          },
    );
    try {
      await f.approve();
      await f.add('1', [jpeg]);
      const { items, metadata, conversation } = await visit(f);
      expect(sentImages(f)).toEqual([[decoded(jpeg)]]);
      expect(items).toHaveLength(1);
      expect(items[0]!.content).toContain(observation);
      expect(items[0]!.content).toMatch(
        new RegExp(
          `^대화 사진 · 첨부일 ${attached} \\(첨부일이며 검사일이 아님\\).*진단`,
        ),
      );
      expect(JSON.stringify(items)).not.toContain(jpeg.slice(0, 40));
      expect(JSON.stringify(items)).not.toContain(photoReplyProse);
      const source = [...metadata.values()][0]!.conversationSource!;
      expect(source).toEqual({
        kind: 'conversation_photo',
        id: `${photoId('1')}#1`,
        revision: 'sent-jpeg-v1',
        occurredAt: period.fromInclusive,
        label: `대화 사진 · 첨부일 ${attached}`,
        observation,
      });
      expect(JSON.stringify(source)).not.toContain(photoReplyProse);
      expect(conversation.notices()).toEqual([]);
      expect(conversation.includesMeals).toBe(false);
      expect(conversation.current()).toBe(true);
      // A saved question keeps the typed, dated citation.
      expect(
        VisitQuestionCreateSchema.shape.conversationSources.parse([source]),
      ).toEqual([source]);
      expect(await visitConversationSources.validate(source)).toBe(true);
      await f.remove('1');
      expect(await visitConversationSources.validate(source)).toBe(false);
      expect(f.photo.input.confirm).not.toHaveBeenCalled();
      expect(f.photo.ordinaryStart).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);

test.each(['text', 'direct'] as const)(
  'without an image permission (%s) visit questions continue with a local notice and zero image dispatch',
  async mode => {
    const f = await openPhotoAnalysis();
    try {
      await f.approve(mode);
      await f.add('1', [firstJPEG]);
      const { items, conversation } = await visit(f);
      expect(f.read).not.toHaveBeenCalled();
      expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
      expect(items).toEqual([]);
      expect(conversation.tool).toBeUndefined();
      expect(conversation.notices()).toEqual([
        expect.stringMatching(/^사진 1장.*권한이 없음/),
      ]);
      expect(f.photo.input.confirm).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);

test('a missing file and the image budget only omit their own photos', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    const three = [firstJPEG, secondJPEG, firstJPEG];
    await f.add('1', three);
    await f.add('2', undefined, 2);
    const { items, conversation } = await visit(f);
    expect(sentImages(f)).toEqual([three.map(decoded)]);
    expect(items).toHaveLength(3);
    expect(conversation.notices()).toEqual([
      expect.stringMatching(/^사진 2장/),
    ]);
  } finally {
    f.close();
  }
});

test('meals come only through the period tool and the meal row, with time, slot and menu names', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve('analysis', true);
    await addMeal(f);
    const { items, metadata, conversation } = await visit(f);
    expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
    expect(conversation.includesMeals).toBe(true);
    expect(items).toHaveLength(1);
    expect(items[0]!.content).toMatch(
      /^식사 기록 .*김치찌개.*추정하지 마세요\.$/,
    );
    expect(items[0]!.content).not.toMatch(/kcal|칼로리|1인분/);
    const source = [...metadata.values()][0]!.conversationSource!;
    expect(source.kind).toBe('meal_record');
    expect(await visitConversationSources.validate(source)).toBe(true);
  } finally {
    f.close();
  }
});

test('without the meal permission, meals in the reviewed period get one local line and are never read', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    await addMeal(f);
    const { items, conversation } = await visit(f);
    expect(items).toEqual([]);
    expect(conversation.includesMeals).toBe(false);
    expect(conversation.tool).toBeUndefined();
    expect(conversation.notices()).toEqual([
      expect.stringMatching(/식단 기록 1건/),
    ]);
  } finally {
    f.close();
  }
});

test('a saved question shows its photo and meal citations from the saved labels alone', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve('analysis', true);
    await f.add('1', [firstJPEG]);
    await addMeal(f);
    const { metadata } = await visit(f);
    const sources = [...metadata.values()].map(m => m.conversationSource!);
    expect(sources.map(s => s.kind)).toEqual([
      'conversation_photo',
      'meal_record',
    ]);
    const registry = new LocalEvidenceReferenceRegistry();
    const cited = savedConversationCitations(sources, registry);
    expect(cited.map(item => item.content)).toEqual([
      expect.stringContaining('손등의 붉은 부위'),
      sources[1]!.label,
    ]);
    expect(
      lacksSourceSpan({
        kind: 'confirmed_fact',
        evidenceSpanIds: [],
        conversationSources: sources,
      } as never),
    ).toBe(false);
    await f.remove('1');
    const signal = new AbortController().signal;
    expect(await registry.revalidateEvidence([cited[0]!], signal)).toBe(false);
    expect(await registry.revalidateEvidence([cited[1]!], signal)).toBe(true);
  } finally {
    f.close();
  }
});
