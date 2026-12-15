import {
  decoded,
  firstJPEG,
  secondJPEG,
  openPhotoAnalysis,
  period,
  photoId,
} from '../testSupport/conversationPhotoAnalysisFixture';
import { conversationImageInstruction } from '../conversationImageObservations';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';

test.each(['daily_report', 'visit_questions', 'possibilities'] as const)(
  'shared %s route uses the actual sent image parts in order and publishes attachment sources without an extra prompt',
  async kind => {
    const f = await openPhotoAnalysis();
    try {
      await f.approve();
      // The integrated Settings image choice saves image use, never meal text.
      const saved = await f.settings.reloaded.read('conversation', 'model');
      const categories = saved?.permissions.flatMap(row => row.dataCategories);
      expect(categories).toContain('sent_conversation_image');
      expect(categories).not.toContain('meal_records');
      await f.add('1', [secondJPEG, firstJPEG]);
      await f.add('2', [firstJPEG], 1, period.toExclusive);
      await f.add('3', [firstJPEG]);
      await f.remove('3');
      const query = jest.spyOn(f.archive, 'execute');
      expect(await f.run({ target: { kind, mode: 'new' } })).toBe(true);
      expect(f.read.mock.calls).toEqual([[photoId('1'), 'owned']]);
      expect(f.photo.startPhotoResponse).toHaveBeenCalledTimes(1);
      const [, client, { model, directPhoto }] =
        f.photo.startPhotoResponse.mock.calls[0]!;
      expect(client).toBe('synthetic-owner');
      expect(model).toBe(f.selected.modelId);
      expect(directPhoto.text).toBe(conversationImageInstruction(kind));
      expect(directPhoto.text).not.toMatch(/private|2026|photo-reply|미반영/);
      expect(
        'jpegBase64s' in directPhoto && directPhoto.jpegBase64s.map(decoded),
      ).toEqual([decoded(secondJPEG), decoded(firstJPEG)]);
      expect(f.generate.mock.calls[0]![0]).toEqual([
        { id: 'image-1', visualObservation: '팔의 푸른 자국' },
        { id: 'image-2', visualObservation: '손등의 붉은 부위' },
      ]);
      expect(f.publish).toHaveBeenCalledWith(
        '팔의 푸른 자국, 손등의 붉은 부위',
        {
          sources: [1, 2].map(position => ({
            id: 'image-' + position,
            replyId: photoId('1'),
            position,
            label: '대화 사진 · 첨부일 2026-12-07',
            submittedAt: period.fromInclusive,
          })),
        },
      );
      expect(
        query.mock.calls.map(([statement]) => statement).join(' '),
      ).not.toMatch(
        /input_json|question|reply_text|authored_caption|result_json|source_records|\bINSERT\b/i,
      );
      expect(f.photo.input.confirm).not.toHaveBeenCalled();
      expect(f.photo.ordinaryStart).not.toHaveBeenCalled();
      expect(f.save).not.toHaveBeenCalled();
      expect(f.reconcile).not.toHaveBeenCalled();
    } finally {
      f.close();
    }
  },
);

test('only the missing, invalid and unverified portion counts, never a used, unrelated or unselected photo', async () => {
  const f = await openPhotoAnalysis({
    reply: () => JSON.stringify(['손등의 붉은 부위', null, false]),
  });
  try {
    await f.approve();
    await f.add('1', [firstJPEG, secondJPEG, firstJPEG]);
    await f.add('2', undefined, 2);
    await f.add('3', [secondJPEG]);
    await f.legacy('a');
    await f.legacy('b');
    expect(
      await f.run({
        target: { kind: 'visit_questions', mode: 'new' },
        includes: id => id !== photoId('3'),
      }),
    ).toBe(true);
    // A reviewed period chooses newest first; both share one attachment time.
    expect(f.read.mock.calls.map(([id]) => id)).toEqual([
      photoId('2'),
      photoId('1'),
    ]);
    expect(f.photo.startPhotoResponse).toHaveBeenCalledTimes(1);
    const [value, view] = f.publish.mock.calls[0]!;
    expect(value).toBe('손등의 붉은 부위');
    expect(view.sources).toHaveLength(1);
    expect(view.omission).toMatch(/^사진 4장\(첨부 날짜 2026-12-07\)/);
    expect(view.omission).toContain('파일을 찾을 수 없음');
    expect(view.omission).toContain('필요한 내용을 확인할 수 없음');
    expect(view.omission).not.toContain('\n');
    // The model input is the observations; the dated sources stay app-side.
    expect(JSON.stringify(f.generate.mock.calls.map(([o]) => o))).not.toMatch(
      /첨부|2026|파일|private|photo-reply/,
    );
  } finally {
    f.close();
  }
});

test('revocation during an active image request cancels the adapter, the next bundle and the result', async () => {
  const f = await openPhotoAnalysis({ holdNative: true });
  try {
    await f.approve();
    await f.add('1', [firstJPEG]);
    await f.add('2', [secondJPEG]);
    const sent = new Promise<void>(resolve => {
      f.photo.startPhotoResponse.mockImplementationOnce(async () => resolve());
    });
    const run = f.run();
    await Promise.race([sent, run]);
    await f.settings.authority.revoke();
    expect(await run).toBe(false);
    expect(f.photo.cancelResponse).toHaveBeenCalledWith(
      'one-synthetic-request',
    );
    // Both chosen files were read locally before sending; only one was sent.
    expect(f.photo.startPhotoResponse).toHaveBeenCalledTimes(1);
    expect(f.read).toHaveBeenCalledTimes(2);
    expect(f.generate).not.toHaveBeenCalled();
    expect(f.publish).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test('an unavailable bundle leaves other evidence available without retrying or copying an adapter error', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    await f.add('1', [firstJPEG]);
    f.photo.startPhotoResponse.mockRejectedValueOnce(
      new Error('synthetic transport refusal'),
    );
    expect(await f.run()).toBe(true);
    expect(f.photo.startPhotoResponse).toHaveBeenCalledTimes(1);
    expect(f.photo.ordinaryStart).not.toHaveBeenCalled();
    expect(f.generate.mock.calls[0]![0]).toEqual([]);
    expect(f.publish).toHaveBeenCalledWith('나머지 자료', {
      sources: [],
      omission: expect.stringMatching(/^사진 1장.*사진을 처리할 수 없음$/),
    });
  } finally {
    f.close();
  }
});

test('unknown sizes affect only the omitted subset and never justify reconstructing an image', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    await f.add('1', [firstJPEG]);
    await f.add('2', undefined, 2);
    await f.add('3', undefined);
    await f.add('4', ['not a JPEG']);
    expect(await f.run()).toBe(true);
    expect(f.photo.startPhotoResponse).toHaveBeenCalledTimes(1);
    expect(f.publish.mock.calls[0]![1].omission).toMatch(/^사진 첨부 3건/);
    expect(f.publish.mock.calls[0]![1].sources).toHaveLength(1);
  } finally {
    f.close();
  }
});

test('a partial budget admits only the first image, and a zero budget never opens any file', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.approve();
    await f.add('1', [secondJPEG, firstJPEG]);
    await f.add('2', [firstJPEG]);
    expect(await f.run({ budget: { images: 1, characters: 100 } })).toBe(true);
    expect(
      f.photo.startPhotoResponse.mock.calls[0]![2].directPhoto,
    ).toMatchObject({ jpegBase64: secondJPEG });
    expect(f.publish.mock.calls[0]![0]).toBe('팔의 푸른 자국');
    expect(f.publish.mock.calls[0]![1].omission).toMatch(/^사진 2장.*분량/);
    expect(await f.run({ budget: { images: 2, characters: 0 } })).toBe(true);
    expect(f.publish.mock.calls[1]![1].omission).toMatch(/^사진 3장.*분량/);
    expect(f.read).toHaveBeenCalledTimes(1);
    expect(f.photo.startPhotoResponse).toHaveBeenCalledTimes(1);
  } finally {
    f.close();
  }
});

test('saved outputs, retired summaries and pattern comparisons never open the archive or publish a notice', async () => {
  const f = await openPhotoAnalysis();
  try {
    await f.add('1', [firstJPEG]);
    const open = jest.mocked(openLocalAgentMemoryDatabase);
    open.mockClear();
    for (const kind of ['health_pattern_finder', 'health_summary'] as const)
      expect(await f.run({ target: { kind, mode: 'new' } })).toBe(false);
    for (const kind of [
      'daily_report',
      'visit_questions',
      'possibilities',
    ] as const)
      expect(await f.run({ target: { kind, mode: 'saved' } })).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(f.read).not.toHaveBeenCalled();
    expect(f.publish).not.toHaveBeenCalled();
    await f.store.hideSession('owned', 0);
    expect(await f.run()).toBe(true);
    expect(f.publish).toHaveBeenCalledWith('나머지 자료', { sources: [] });
    expect(f.photo.startPhotoResponse).not.toHaveBeenCalled();
  } finally {
    f.close();
  }
});

test('an echo, estimated value or clinical assertion never reaches the text step, result or source list', async () => {
  const f = await openPhotoAnalysis({
    reply: () =>
      JSON.stringify([firstJPEG, '혈압 120 추정', '피부염으로 진단']),
  });
  try {
    await f.approve();
    await f.add('1', [firstJPEG, secondJPEG, firstJPEG]);
    expect(await f.run()).toBe(true);
    expect(f.generate.mock.calls[0]![0]).toEqual([]);
    expect(f.publish).toHaveBeenCalledWith('나머지 자료', {
      sources: [],
      omission: expect.stringMatching(/^사진 3장/),
    });
    expect(JSON.stringify(f.publish.mock.calls)).not.toContain(firstJPEG);
    expect(f.photo.startPhotoResponse).toHaveBeenCalledTimes(1);
  } finally {
    f.close();
  }
});
