import { possibilityReportTemplate } from '../../../ragConversation/conversationReportTemplate';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { syntheticPossibilityReportWorkflow } from './possibilityReportWorkflow';
import type {
  JsonObject,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';

const ids = (messages: LanguageModelRequest['messages']) =>
  messages.flatMap(message => {
    if (message.role !== 'user' || typeof message.content !== 'string')
      return [];
    const txt = message.content;
    if (txt.startsWith('Allowed citation references ('))
      return JSON.parse(txt.split('\n').at(-1)!) as string[];
    if (!txt.startsWith('{')) return [];
    const obj = JSON.parse(txt) as {
      evidence?: unknown[];
      records?: unknown[];
    };
    return (obj.evidence ?? obj.records ?? []).flatMap(e =>
      e &&
      typeof e === 'object' &&
      'evidenceId' in e &&
      typeof e.evidenceId === 'string'
        ? [e.evidenceId]
        : [],
    );
  });

/** Drive seven distinct, stock SQLite windows before the synthetic terminal. */
export function typedPossibilitySevenWindowTransport(
  shape: 'grounded' | 'conversation',
  reply = '어떤 기록부터 확인할까요?',
) {
  const seed = syntheticPossibilityReportWorkflow();
  let useLong = false;
  let sent = 0;
  let offered = 0;
  let known = 0;
  const workflow = (
    request: Pick<LanguageModelRequest, 'messages' | 'responseFormat'> & {
      tools?: readonly { name: string }[];
    },
  ): LanguageModelResponse => {
    if (!useLong) return seed.workflow(request);
    if (request.tools?.some(t => t.name === 'local-health-context')) {
      offered++;
      if (sent < 7) {
        const day = String(2 + sent++).padStart(2, '0');
        const next = String(3 + sent - 1).padStart(2, '0');
        return {
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [
            {
              id: 'synthetic-window-' + sent,
              name: 'local-health-context',
              arguments: {
                topics: ['measurements'],
                window: {
                  fromInclusive: '2026-10-' + day + 'T00:00:00Z',
                  toExclusive: '2026-10-' + next + 'T00:00:00Z',
                  timeZone: 'UTC',
                },
              },
            },
          ],
        };
      }
    }
    const current = [...new Set(ids(request.messages))];
    known = Math.max(known, current.length);
    if (sent === 7 && current.length >= 7) {
      const value: JsonObject =
        shape === 'grounded'
          ? {
              answerKind: 'grounded',
              answer: {
                ...answer,
                observations: 'Synthetic seven-window observation.',
              },
            }
          : { answerKind: 'conversation', answer: reply };
      const output: JsonObject = {
        type: 'result',
        value,
        citations: shape === 'grounded' ? current.slice(-1) : [],
      };
      return {
        text: JSON.stringify(output),
        structuredOutput: output,
        finishReason: 'complete',
        toolCalls: [],
      };
    }
    return seed.workflow(request);
  };
  return {
    workflow,
    start: () => {
      useLong = true;
    },
    counts: () => ({ sent, offered, known }),
  };
}

export const markedDialogueQuestion = '어떤 기록부터 확인할까요?';

export function reportShapedDialogue() {
  const template = possibilityReportTemplate();
  const questions = [
    markedDialogueQuestion,
    '궁금한 점을 알려주세요.',
    '기록을 알려주세요.',
    '어떤 내용이 궁금하세요?',
    '어떤 점을 확인할까요?',
  ];
  return [
    '# ' + template.title,
    ...template.sections.map(
      (name, index) => '## ' + name + '\n' + questions[index],
    ),
  ].join('\n');
}
