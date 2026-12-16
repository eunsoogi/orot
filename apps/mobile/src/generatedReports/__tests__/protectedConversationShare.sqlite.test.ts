import { AppState } from 'react-native';
import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { readPossibilityPhotoSources } from '../../diseaseHypotheses/possibilityPhotoSources';
import { date } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { deferred } from '../../../test-support/deferred';
import { conversationShareFixture } from '../testSupport/conversationShareFixture';
import { savedAnswer } from '../testSupport/ownedPossibilityFixture';
import {
  canShareConversationReport,
  shareConversationReport,
} from '../protectedConversationShare';

const originalState = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = originalState;
});

test('an exact typed original is eligible, but its photo-linked and uncommitted peers are not', async () => {
  const f = await conversationShareFixture();
  try {
    const answer = 'A\nB\nC\nD\nE';
    const ranges = [0, 2, 4, 6, 8].map(n => [n, n + 1] as const);
    const typed = {
      answer,
      entryIntent: 'possibilities' as const,
      sources: [f.personal],
      citations: [f.personal.reference],
      possibilityOriginal: {
        version: 1 as const,
        revision: fingerprint([1, answer, ranges]),
        ranges,
      },
    };
    await f.save('typed', typed);
    const replyId = 'photo-reply:' + 'a'.repeat(32);
    await f.storage.writeDirectPhotoReply(
      'selected',
      0,
      {
        id: replyId,
        createdAt: date,
        submittedAt: date,
        photoCount: 2,
        text: 'Synthetic stored reply',
      },
      () => true,
    );
    const photo = readPossibilityPhotoSources({
      version: 1,
      photos: [
        {
          replyId,
          position: 2,
          submittedAt: date,
          label: '대화 사진 첨부일 ' + date.slice(0, 10),
          revision: 'sent-jpeg-v1',
        },
      ],
    });
    expect(photo).toBeDefined();
    await f.save('with-photo', { ...typed, possibilityPhotoSources: photo });
    await f.save('uncommitted', { entryIntent: 'possibilities' }, false);
    const rows = await f.reader.list();
    const select = (id: string) => rows.find(row => row.id === id)!;
    for (const id of ['with-photo', 'uncommitted']) {
      const row = select(id);
      expect(row).toBeDefined();
      expect(canShareConversationReport(row)).toBe(false);
      expect(
        await shareConversationReport(
          row,
          'anchor',
          new AbortController(),
          () => true,
        ),
      ).toBe('unavailable');
    }
    expect(f.native.prepare).not.toHaveBeenCalled();
    const row = select('typed');
    expect(canShareConversationReport(row)).toBe(true);
    expect(
      await shareConversationReport(
        row,
        'anchor',
        new AbortController(),
        () => true,
      ),
    ).toBe('cancelled');
    expect(f.native.present).toHaveBeenCalledWith(
      f.token,
      require('node:crypto').createHash('sha256').update(answer).digest('hex'),
    );
    await f.db.execute(
      "UPDATE health_observations SET payload_json=json_set(payload_json,'$.value',777) WHERE id=?",
      [f.inside.id],
    );
    expect(
      await shareConversationReport(
        row,
        'anchor',
        new AbortController(),
        () => true,
      ),
    ).toBe('unavailable');
    expect(f.native.present).toHaveBeenCalledTimes(1);
  } finally {
    f.close();
  }
});

test('a different positive lock generation cannot reauthorize the approved text', async () => {
  const f = await conversationShareFixture();
  try {
    f.generation.mockResolvedValueOnce('44d9fbd5-1fa0-48d3-a85b-3d5557282ede');
    expect(
      await shareConversationReport(
        f.row,
        'anchor',
        new AbortController(),
        () => true,
      ),
    ).toBe('unavailable');
    expect(f.generation).toHaveBeenCalledTimes(2);
    expect(f.native.present).not.toHaveBeenCalled();
    expect(f.native.retire).toHaveBeenCalledWith(f.token);
  } finally {
    f.close();
  }
});

test.each([true, false])(
  'only the original catalog object grants a protected request (pattern %s)',
  async pattern => {
    const f = await conversationShareFixture(pattern);
    try {
      expect(canShareConversationReport(f.row)).toBe(true);
      expect(canShareConversationReport({ ...f.row })).toBe(false);
      const controller = new AbortController();
      const share = () =>
        shareConversationReport(f.row, 'anchor', controller, () => true);
      expect(await share()).toBe('cancelled');
      expect(f.native.prepare).toHaveBeenCalledWith({
        anchor: 'anchor',
        id: 'target',
        createdAt: f.row.createdAt,
        kind: f.row.kind,
        session: 'selected',
        version: 0,
        generation: expect.any(Number),
        schema: expect.any(Number),
      });
      const digest = require('node:crypto')
        .createHash('sha256')
        .update(savedAnswer)
        .digest('hex');
      expect(f.native.present).toHaveBeenCalledWith(f.token, digest);
      expect(f.native.retire).toHaveBeenCalledWith(f.token);
      expect(f.unexpectedSourceRead).not.toHaveBeenCalled();
      expect(await f.body()).toContain(savedAnswer);
    } finally {
      f.close();
    }
  },
);

test.each([
  'rewrite',
  'source',
  'delete',
  'session',
  'database',
  'route',
  'row',
  'permission',
])(
  'a %s change while acquiring the native owner refuses presentation',
  async reason => {
    const f = await conversationShareFixture(true);
    const ready = deferred<string>();
    const controller = new AbortController();
    try {
      f.native.prepare.mockReturnValueOnce(ready.promise);
      const run = shareConversationReport(
        f.row,
        'anchor',
        controller,
        () => true,
      );
      expect(f.native.prepare).toHaveBeenCalledTimes(1);
      switch (reason) {
        case 'rewrite':
          await f.db.execute(
            "UPDATE conversation_artifacts SET result_json=json_set(result_json,'$.answer','Different') WHERE id='target'",
          );
          break;
        case 'source':
          await f.db.execute(
            "UPDATE health_observations SET payload_json=json_set(payload_json,'$.value',888) WHERE id=?",
            [f.inside.id],
          );
          break;
        case 'delete':
          await f.db.execute(
            "DELETE FROM conversation_artifacts WHERE id='target'",
          );
          break;
        case 'session':
          await f.db.execute(
            "UPDATE conversation_artifact_sessions SET version=version+1 WHERE id='selected'",
          );
          break;
        case 'database':
          f.replaceOwner();
          break;
        case 'route':
          controller.abort();
          break;
        case 'row':
          Object.assign(f.row, { id: 'peer', key: 'conversation:peer' });
          expect(canShareConversationReport(f.row)).toBe(false);
          break;
        case 'permission':
          f.generation.mockResolvedValueOnce(null);
          break;
      }
      ready.resolve(f.token);
      expect(await run).not.toBe('completed');
      expect(f.native.present).not.toHaveBeenCalled();
      expect(f.native.retire).toHaveBeenCalledWith(f.token);
    } finally {
      ready.resolve(f.token);
      f.close();
    }
  },
);
