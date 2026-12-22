import { conversationToolIds as ids } from '../../../conversationTools/conversationToolDeclarations';
import { prepareTextOffer } from '../testSupport/conversationPreparedOffer';
import {
  remote,
  textRequests,
} from '../testSupport/conversationToolOfferRequests';

import { missingGeneratedSave } from '../../../conversationTools/generatedSaveRequest';

const providerId = 'synthetic-tools';
const cases = [
  ['answer to save', ids.answer],
  ['daily report on screen', ids.dailyReport],
  ['health summary on screen', ids.healthSummary],
  ['possibility report on screen', ids.possibilities],
  ['visit questions on screen', ids.visitQuestions],
] as const;

test.each(cases)(
  'binds only a current %s on another tool model',
  async (name, id) => {
    const request = textRequests['composer ' + name];
    const model = { providerId, modelId: remote().modelId };
    const observer = {
      ...request.observer,
      expectedConversationModel: model,
      templateProposalOwner: {
        ...request.observer.templateProposalOwner!,
        ...model,
      },
    };
    const input = {
      ...request,
      observer,
      remote: true,
      remoteMemory: true,
      syntheticProviderId: providerId,
    };
    expect((await prepareTextOffer(input)).actions).toContain(id);
    const voice = {
      ...observer,
      inputOrigin: undefined,
      expectedVoiceSelection: model,
      liveSaveCurrent: () => true,
    };
    const actions = async (extra: Partial<typeof voice>) =>
      (await prepareTextOffer({ ...input, observer: { ...voice, ...extra } }))
        .actions;
    expect(await actions({})).toContain(id);
    expect(await actions({ liveSaveCurrent: () => false })).not.toContain(id);
    expect(await actions({ retentionSession: undefined })).not.toContain(id);
    expect(
      await actions({ expectedVoiceSelection: { ...model, modelId: 'other' } }),
    ).not.toContain(id);
    expect(
      (await prepareTextOffer({ ...input, withoutToolCalling: true })).actions,
    ).not.toContain(id);
  },
);

test.each([
  ['이 답 저장해 줘', ids.answer],
  ['이 일일 보고서를 보관해 주세요', ids.dailyReport],
  ['그 건강 요약 기억해 줘', ids.healthSummary],
  ['이 질병 가능성 보고서를 저장해 줘', ids.possibilities],
  ['진료 질문 저장해 줘', ids.visitQuestions],
  ['Please save this answer.', ids.answer],
])('refuses missing or unrelated originals for %s', (request, id) => {
  expect(missingGeneratedSave(request, [])).toBe(true);
  expect(missingGeneratedSave(request, [{ id: ids.currentStatement }])).toBe(
    true,
  );
  expect(missingGeneratedSave(request, [{ id }])).toBe(false);
});

test.each(['내가 한 말 기억해 줘', '이 답 저장하지 마', '새 보고서 만들어 줘'])(
  'keeps unrelated requests out of the local refusal: %s',
  request => expect(missingGeneratedSave(request, [])).toBe(false),
);
