import '../../aiFeatures/integration/testSupport/remoteConversationKeychain';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/memoryDatabase';
import { screen } from '@testing-library/react-native';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { savedWords } from '../../aiFeatures/integration/testSupport/rememberingModel';
import type { ProposedChangeFields } from '../../conversationTools/changeDeclaration';
import { earlierConversationNote } from '../../storage/testSupport/earlierConversationNote';
import { apiKeyModels } from '../testSupport/apiKeyModelSend';
import { tellInApp } from '../testSupport/tellInApp';

const before = '저는 혈압약을 먹어요.';
const said = '이제 그 약은 안 먹어요.';
const asks = '어떤 약을 말씀하시는 건가요?';

test.each([
  [APPLE_PROVIDER_ID, false],
  ['anthropic-api', true],
] as const)(
  '%s carries the clarification in ordinary answer text',
  async (provider, hasOldMemory) => {
    let changes: readonly ProposedChangeFields[] = [];
    let reply = '알겠어요.';
    const f = await tellInApp(provider, {
      model: { changes: () => changes, reply: () => reply },
    });
    try {
      if (hasOldMemory)
        await earlierConversationNote(f.database, {
          sessionId: 'elsewhere',
          requestId: 'old-medicine',
          text: before,
        });
      changes = [savedWords(said, '아스피린을 더 먹어요.')];
      reply = asks;
      await f.tell(said);
      expect(await screen.findByText(asks, { exact: false })).toBeTruthy();
      expect(await f.savedNotes()).toEqual(hasOldMemory ? [before] : []);
      expect(f.lines()).toEqual([]);
      expect(f.alert).not.toHaveBeenCalled();

      changes = [];
      reply = '말씀하신 약은 혈압약이군요.';
      await f.tell('혈압약이요.');
      expect(await f.savedNotes()).toEqual(['이제 혈압약은 안 먹어요.']);
      expect(f.lines().at(-1)).toContain(
        hasOldMemory ? '기억을 수정했어요' : '기억에 저장했어요',
      );
    } finally {
      await f.close();
    }
  },
);

test('with automatic memory off, a clarification only changes a memory when asked to keep it', async () => {
  let reply = asks;
  const f = await tellInApp(APPLE_PROVIDER_ID, {
    automatic: false,
    model: { reply: () => reply },
  });
  try {
    await earlierConversationNote(f.database, {
      sessionId: 'elsewhere',
      requestId: 'old-medicine',
      text: before,
    });
    await f.tell(said);
    reply = '알겠어요.';
    await f.tell('혈압약이요.');
    expect(await f.savedNotes()).toEqual([before]);
    expect(f.lines()).toEqual([]);
    reply = asks;
    await f.tell(`${said} 기억해 줘.`);
    reply = '알겠어요.';
    await f.tell('혈압약이요.');
    expect(await f.savedNotes()).toEqual(['이제 혈압약은 안 먹어요.']);
  } finally {
    await f.close();
  }
});

test('a reply that asks which medicine leaves a lookup-based proposal pending', async () => {
  let reply = '알겠어요.';
  let changes: readonly ProposedChangeFields[] = [savedWords(before)];
  const f = await tellInApp(APPLE_PROVIDER_ID, {
    model: { changes: () => changes, reply: () => reply },
  });
  try {
    await f.tell(before);
    reply = asks;
    changes = [
      {
        item: 'memory',
        action: 'change',
        target: '혈압약',
        from: said,
        text: '이제 혈압약은 안 먹어요.',
      },
    ];
    await f.tell(said);
    expect(await f.savedNotes()).toEqual([before]);
    expect(f.lines()).toEqual(['기억에 저장했어요 | 보기']);
    reply = '말씀하신 약은 혈압약이군요.';
    changes = [];
    await f.tell('혈압약이요.');
    expect(await f.savedNotes()).toEqual(['이제 혈압약은 안 먹어요.']);
  } finally {
    await f.close();
  }
});

test.each([
  [APPLE_PROVIDER_ID, '가족분은 어떤 약을 드시나요?', '혈압약이요'],
  ['anthropic-api', '여행할 도시 이름을 알려 주세요.', '부산이요'],
  ['anthropic-api', '어떤 약국을 이용하시나요?', '푸른약국이요'],
] as const)(
  'does not join a short answer to a different question (%s, %s)',
  async (provider, question, answer) => {
    let reply: string = question;
    const f = await tellInApp(provider, {
      automatic: false,
      model: { reply: () => reply },
    });
    try {
      await earlierConversationNote(f.database, {
        sessionId: 'elsewhere',
        requestId: 'old-medicine',
        text: before,
      });
      await f.tell(said);
      reply = '알겠어요.';
      await f.tell(answer);
      expect(await f.savedNotes()).toEqual([before]);
      expect(f.lines()).toEqual([]);
    } finally {
      await f.close();
    }
  },
);

const allProviders = [APPLE_PROVIDER_ID, ...apiKeyModels] as const;

test.each(allProviders)(
  '%s holds premature edit across two medicines until user names one',
  async provider => {
    const aspirin = '아스피린을 먹어요.';
    let reply = '알겠어요.';
    let changes: readonly ProposedChangeFields[] = [];
    const f = await tellInApp(provider, {
      model: { changes: () => changes, reply: () => reply },
    });
    try {
      changes = [savedWords(before)];
      await f.tell(before);
      changes = [savedWords(aspirin)];
      await f.tell(aspirin);
      reply = '어떤 약을 안 드시게 됐나요?';
      changes = [
        {
          item: 'memory',
          action: 'change',
          target: before,
          from: said,
          text: '이제 혈압약은 안 먹어요.',
        },
      ];
      await f.tell(said);
      expect((await f.savedNotes()).sort()).toEqual([aspirin, before].sort());
      reply = '알겠어요.';
      changes = [];
      await f.tell('아스피린이요.');
      expect((await f.savedNotes()).sort()).toEqual(
        [before, '이제 아스피린은 안 먹어요.'].sort(),
      );
      const boss = '팀장님이 당뇨가 있으세요.';
      changes = [savedWords(boss)];
      await f.tell(boss);
      expect((await f.savedNotes()).sort()).toEqual(
        [before, '이제 아스피린은 안 먹어요.'].sort(),
      );
      await f.tell(`${boss} 기억해 줘.`);
      expect((await f.savedNotes()).sort()).toEqual(
        [before, boss, '이제 아스피린은 안 먹어요.'].sort(),
      );
    } finally {
      await f.close();
    }
  },
  30000,
);
