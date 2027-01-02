import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { readVisitQuestionGeneration } from '../../ragConversation/conversationVisitQuestionGeneration';
import { installOverviewVisitReplyLifecycle } from './testSupport/overviewVisitReplyLifecycle';
import {
  draftText,
  openOverviewVisitScene,
  unstoredDraftNotice,
} from './testSupport/overviewVisitTakeoverHarness';
import { questions, read } from './testSupport/visitReplyScripts';

jest.mock('../../aiFeatures/integration/visitQuestionsContextLoader', () => ({
  loadVisitQuestionsContext: async () =>
    require('../../agent/visitQuestions/localContext'),
}));
jest.mock('../../agent/visitQuestions/localContext', () => ({
  prepareUpcomingVisitQuestionContext: jest.fn(),
}));
installOverviewVisitReplyLifecycle();
jest.setTimeout(60000);

const unreadPrefix = '다음 출처는 읽지 못해 답변에 반영하지 못했어요.';
const unreadSourceName = '저장된 AI 결과';

describe('At a Glance visit unstored drafts and unread earlier results', () => {
  test.each(['on-device', 'anthropic-api', 'account'] as const)(
    'shows unstored draft and allows saving across storage failures for %s',
    async model => {
      const faults = [
        ['answer', { failStorage: /^append(?!ToolEvent)/ }],
        ['tool activity', { failStorage: /^appendToolEvent$/ }],
        [
          'source capture',
          {
            capture: () => {
              throw new Error('synthetic capture failure');
            },
          },
        ],
      ] as const;
      for (const [label, faultPatch] of faults) {
        const scene = await openOverviewVisitScene({
          model,
          saved: false,
          initialFault: { ...faultPatch },
        });
        try {
          const first = await scene.press([read, questions()]);
          expect(first.hasDraft).toBe(true);
          if (model !== 'on-device' || label === 'answer') {
            expect(`${model}/${label} hit`).toBe(
              `${model}/${label} ${first.storageFaultHit ? 'hit' : 'miss'}`,
            );
            expect(
              first.all.some(line => line.includes(unstoredDraftNotice)),
            ).toBe(true);
          } else {
            expect(
              first.all.some(line => line.includes(unstoredDraftNotice)),
            ).toBe(first.storageFaultHit);
          }
          expect(first.bubble?.type).not.toBe('error');
          await fireEvent.press(screen.getByTestId('inline-visit-select-0'));
          const saveBtn = screen.getByTestId('inline-visit-save');
          expect(saveBtn).toBeEnabled();
          await fireEvent.press(saveBtn);
          await waitFor(async () =>
            expect(
              (await scene.f.records.list('visit_question')).length,
            ).toBeGreaterThan(0),
          );
          const countAfterSave = (await scene.f.records.list('visit_question'))
            .length;
          scene.resetFault();
          const second = await scene.press([read, questions()]);
          expect(second.hasDraft).toBe(true);
          expect(
            second.all.some(line => line.includes(unstoredDraftNotice)),
          ).toBe(false);
          expect((await scene.f.records.list('visit_question')).length).toBe(
            countAfterSave,
          );
        } finally {
          await scene.close();
        }
      }
    },
  );

  test('shows unstored draft and allows saving when on-device emits a tool call and tool/source storage fails', async () => {
    const faults = [
      [
        'tool activity',
        { failStorage: /^appendToolEvent$/, healthCoverageGap: true },
      ],
      [
        'source capture',
        {
          capture: () => {
            throw new Error('synthetic capture failure');
          },
          healthCoverageGap: true,
        },
      ],
    ] as const;
    for (const [label, faultPatch] of faults) {
      const scene = await openOverviewVisitScene({
        model: 'on-device',
        saved: false,
        initialFault: { ...faultPatch },
      });
      try {
        const first = await scene.press([read, questions()]);
        expect(`${label}:calls=${first.calls}`).toBe(
          `${label}:calls=${first.calls >= 2 ? first.calls : 2}`,
        );
        expect(first.storageFaultHit).toBe(true);
        expect(first.hasDraft).toBe(true);
        expect(first.all.some(line => line.includes(unstoredDraftNotice))).toBe(
          true,
        );
        expect(first.bubble?.type).not.toBe('error');
        await fireEvent.press(screen.getByTestId('inline-visit-select-0'));
        const saveBtn = screen.getByTestId('inline-visit-save');
        expect(saveBtn).toBeEnabled();
        await fireEvent.press(saveBtn);
        await waitFor(async () =>
          expect(
            (await scene.f.records.list('visit_question')).length,
          ).toBeGreaterThan(0),
        );
        const countAfterSave = (await scene.f.records.list('visit_question'))
          .length;
        scene.resetFault();
        const second = await scene.press([read, questions()]);
        expect(second.hasDraft).toBe(true);
        expect(
          second.all.some(line => line.includes(unstoredDraftNotice)),
        ).toBe(false);
        expect((await scene.f.records.list('visit_question')).length).toBe(
          countAfterSave,
        );
      } finally {
        await scene.close();
      }
    }
  });

  test('still rejects invalid citations even when answer storage fails', async () => {
    const scene = await openOverviewVisitScene({
      model: 'anthropic-api',
      initialFault: { failStorage: /^append(?!ToolEvent)/ },
    });
    try {
      const invalid = await scene.press([read, questions('evidence-99')]);
      expect(invalid.hasDraft).toBe(false);
      expect(invalid.cardStatus).toContain(
        '만든 질문을 기록과 맞춰 확인하지 못해 표시하지 않았어요. 다시 시도해 주세요.',
      );
    } finally {
      await scene.close();
    }
  });

  test('continues generation when earlier AI results fail and shows the notice once', async () => {
    const scene = await openOverviewVisitScene({
      model: 'anthropic-api',
      initialFault: {
        artifacts: () => {
          throw new Error('synthetic artifact preparation failure');
        },
      },
    });
    try {
      const res = await scene.press([read, questions()]);
      expect(res.hasDraft).toBe(true);
      expect(res.all.some(line => line.includes(unreadPrefix))).toBe(true);
      expect(res.all.some(line => line.includes(unreadSourceName))).toBe(true);
      expect(res.outcome?.status).toBe('answer');
      if (res.outcome?.status === 'answer') {
        const occurrences =
          res.outcome.answer.split(unreadSourceName).length - 1;
        expect(occurrences).toBe(1);
        const rows = await scene.f.database.execute(
          'SELECT result_json FROM conversation_artifacts',
        );
        const parsed =
          rows.rows.length > 0
            ? JSON.parse(String(rows.rows[0]!.result_json))
            : {};
        const persisted = readVisitQuestionGeneration(parsed);
        expect(persisted?.localNotices.join('\n') ?? '').toContain(
          unreadSourceName,
        );
      }
    } finally {
      await scene.close();
    }

    const control = await openOverviewVisitScene({ model: 'anthropic-api' });
    try {
      const ok = await control.press([read, questions()]);
      expect(ok.hasDraft).toBe(true);
      expect(ok.all.some(line => line.includes(unreadPrefix))).toBe(false);
      expect(ok.all.some(line => line.includes(draftText))).toBe(true);
    } finally {
      await control.close();
    }
  });

  test('still fails when health records cannot be read', async () => {
    const scene = await openOverviewVisitScene({
      model: 'on-device',
      initialFault: {
        health: () => {
          throw new Error('synthetic health failure');
        },
      },
    });
    try {
      const failed = await scene.press();
      expect(failed.hasDraft).toBe(false);
      expect(failed.cardStatus).toContain(
        '건강 기록을 읽지 못해 진료 질문을 만들지 못했어요. 잠시 후 다시 시도해 주세요.',
      );
    } finally {
      await scene.close();
    }
  });
});
