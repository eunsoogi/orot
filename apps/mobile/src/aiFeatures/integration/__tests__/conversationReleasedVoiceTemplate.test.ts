import { proposeConversationTemplate } from '../../../ragConversation/conversationTemplateProposal';
import { composerOpeningRoutes } from '../testSupport/composerOpeningRoute';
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

test.each([
  ...composerOpeningRoutes.map(route => [route, 'urgent'] as const),
  // The control: only this turn may still ask for its usual separate opening.
  ['apple', 'not-urgent'] as const,
])(
  '%s: a released voice report that the model calls %s',
  async (route, urgency) => {
    const f = fixture(choice({ intent: 'ordinary', urgency }), true, route);
    const { providerId, modelId } = f.input.observer.templateProposalOwner!;
    const result = await proposeConversationTemplate({
      ...f.input,
      observer: {
        ...f.input.observer,
        inputOrigin: 'shortcut',
        expectedVoiceSelection: { providerId, modelId },
        modelTemplateAdmission: {
          today: null,
          current: () => true,
          releasedVoiceReport: true,
        },
      },
    });
    // `localActionOnly` is what lets the usual separate opening run.
    expect(result).toEqual({
      intent: 'ordinary',
      spent: true,
      ...(urgency === 'not-urgent' && { localActionOnly: true }),
    });
  },
);
