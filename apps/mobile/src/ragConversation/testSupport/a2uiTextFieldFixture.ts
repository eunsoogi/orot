import { conversationA2UICatalog } from '../conversationA2UI';
import { frame } from './a2uiLocalFormFixtures';

export function textFieldFixture(
  answer: string,
  label: string,
  defaultVariant: string,
) {
  function proposal(
    variant = defaultVariant,
    extra: Record<string, unknown> = {},
    dataModel?: Record<string, unknown>,
    tail: string[] = [],
  ) {
    return {
      answerKind: 'conversation',
      answer,
      a2uiFrames: [
        frame('createSurface', {
          catalogId: conversationA2UICatalog,
          ...(dataModel ? { dataModel } : {}),
          components: [
            { id: 'root', component: 'Column', children: ['intro', 'draft'] },
            { id: 'intro', component: 'Text', text: answer },
            {
              id: 'draft',
              component: 'TextField',
              variant,
              label,
              value: { '@path': '/form/notes' },
              ...extra,
            },
          ],
        }),
        ...tail,
      ],
    };
  }

  function prose() {
    return { status: 'valid', value: { answerKind: 'conversation', answer } };
  }
  return { proposal, prose };
}
