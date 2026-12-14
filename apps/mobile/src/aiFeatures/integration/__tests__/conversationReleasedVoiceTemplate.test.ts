import { proposeConversationTemplate } from '../../../ragConversation/conversationTemplateProposal';
import {
  choice,
  fixture,
} from '../testSupport/conversationTemplateProposalFixture';

test.each(['same', 'different', 'retired', 'not-released'] as const)(
  'only an active released voice report enters the normal router: %s',
  async mode => {
    const f = fixture(choice({ intent: 'ordinary' }));
    const owner = f.input.observer.templateProposalOwner!;
    const result = await proposeConversationTemplate({
      ...f.input,
      observer: {
        ...f.input.observer,
        inputOrigin: 'shortcut',
        expectedVoiceSelection: {
          providerId: owner.providerId,
          modelId: mode === 'different' ? 'different' : owner.modelId,
        },
        modelTemplateAdmission: {
          today: null,
          current: () => mode !== 'retired',
          ...(mode === 'not-released' ? {} : { releasedVoiceReport: true }),
        },
      },
    });
    if (mode === 'same') {
      expect(result).toEqual({ intent: 'ordinary', spent: true });
      expect(f.generate).toHaveBeenCalledTimes(1);
    } else {
      expect(result).toBeUndefined();
      expect(f.generate).not.toHaveBeenCalled();
    }
  },
);
