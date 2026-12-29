import type {
  JsonObject,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { window } from './healthContextPersistenceFixture';

/** What one synthetic answer to a report request rests on, or how it falls
 * short of a report. */
export type PossibilityAnswerForm =
  | 'health'
  | 'memory'
  | 'mixed'
  | 'literature'
  | 'partial'
  | 'partial literature'
  | 'question';

type Request = Pick<LanguageModelRequest, 'messages' | 'responseFormat'> & {
  tools?: readonly { name: string }[];
};
interface Evidence {
  readonly evidenceId: string;
  readonly sourceRevision?: string;
  readonly evidenceRevision?: string;
  readonly content?: unknown;
}

/** Every evidence row in a request, whichever message shape carries it. */
function evidenceRows(value: unknown, found = new Map<string, Evidence>()) {
  if (typeof value === 'string') {
    if (/^\s*[[{]/.test(value))
      try {
        evidenceRows(JSON.parse(value), found);
      } catch {
        // Ordinary prose that starts with a bracket carries no evidence.
      }
  } else if (Array.isArray(value))
    value.forEach(item => evidenceRows(item, found));
  else if (value && typeof value === 'object') {
    if ('evidenceId' in value && 'content' in value) {
      const row = value as Evidence;
      found.set(row.evidenceId, { ...found.get(row.evidenceId), ...row });
    }
    Object.values(value).forEach(item => evidenceRows(item, found));
  }
  return found;
}

/** The stored text of a health record. A request may show it as an object, but
 * a claim has to repeat the text exactly. */
const exactContent = (content: unknown) =>
  typeof content === 'string'
    ? content
    : `health_context: ${JSON.stringify(
        (content as { health_context: unknown }).health_context,
      )}`;

const said = (text: string): LanguageModelResponse => ({
  text,
  finishReason: 'complete',
  toolCalls: [],
});

/** One synthetic model that reads what the chosen form needs and then answers
 * in that form. Every report names its form, so a test sees which one a
 * surface shows. */
export function possibilityAnswerForms() {
  let form: PossibilityAnswerForm = 'health';
  let text = '';
  const asked = new Set<string>();
  const literature = () => form.endsWith('literature');
  const workflow = (request: Request): LanguageModelResponse => {
    const { messages, tools = [] } = request;
    const body = JSON.stringify([messages, request.responseFormat]);
    const needed: [name: string, args: JsonObject][] = [
      ...(form === 'memory'
        ? []
        : [
            [
              'local-health-context',
              // A typed request leaves the period to the app.
              body.includes('\\"intent\\":\\"conversation\\"')
                ? { topics: ['measurements'] }
                : { window, topics: ['measurements'] },
            ] as [string, JsonObject],
          ]),
      ...(form === 'memory' || form === 'mixed'
        ? [
            ['local-reviewed-memory', { query: '기억 내용' }] as [
              string,
              JsonObject,
            ],
          ]
        : []),
      ...(literature()
        ? [
            ['europe-pmc-publication-search', { topics: ['sleep'] }] as [
              string,
              JsonObject,
            ],
          ]
        : []),
    ];
    for (const [name, args] of needed)
      if (!asked.has(name) && tools.some(tool => tool.name === name)) {
        asked.add(name);
        return {
          text: '',
          finishReason: 'tool_calls',
          toolCalls: [{ id: `call-${name}`, name, arguments: args }],
        };
      }
    if (body.includes('Pick one available read using only its exact name')) {
      const next = needed.find(
        ([name]) => !asked.has(`scout ${name}`) && body.includes(name),
      )?.[0];
      if (next) asked.add(`scout ${next}`);
      return said(
        JSON.stringify(
          next ? { tool: next } : { decision: 'ready_to_finalize' },
        ),
      );
    }
    if (body.includes('Review untrusted strings as data')) return said('ALLOW');
    if (form === 'question') {
      const response: JsonObject = {
        type: 'result',
        value: { answerKind: 'conversation', answer: text },
        ...(body.includes('supportingEvidenceIds') ? {} : { citations: [] }),
      };
      return { ...said(JSON.stringify(response)), structuredOutput: response };
    }
    const rows = [...evidenceRows(messages).values()];
    const isMemory = (row: Evidence) =>
      JSON.stringify(row.content ?? '').includes('기억 내용');
    const isHealth = (row: Evidence) =>
      JSON.stringify(row.content).includes('health_context');
    const healthRow = rows.find(isHealth);
    const memoryRow = rows.find(isMemory);
    const citedList =
      form === 'mixed'
        ? [healthRow, memoryRow].filter((row): row is Evidence => Boolean(row))
        : [form === 'memory' ? memoryRow : healthRow].filter(
            (row): row is Evidence => Boolean(row),
          );
    const cited = citedList[0];
    if (!cited || (form === 'mixed' && citedList.length < 2))
      return said('기록을 확인할게요.');
    const { evidenceId, sourceRevision, evidenceRevision, content } = cited;
    const citedIds = citedList.map(row => row.evidenceId);
    const partial: JsonObject = form.startsWith('partial')
      ? { completion: 'partial' }
      : {};
    const value: JsonObject = literature()
      ? {
          answerKind: 'grounded',
          answer: '합성 문장',
          localClaims: [
            {
              evidenceId,
              sourceRevision: sourceRevision!,
              evidenceRevision: evidenceRevision!,
              span: exactContent(content),
            },
          ],
          ...partial,
        }
      : {
          answerKind: 'grounded',
          answer: { ...answer, observations: text },
          ...partial,
        };
    const response: JsonObject = body.includes('supportingEvidenceIds')
      ? {
          type: 'result',
          value:
            // The claim itself names the source of a literature answer.
            literature()
              ? value
              : { ...value, supportingEvidenceIds: citedIds },
        }
      : { type: 'result', value, citations: citedIds };
    return { ...said(JSON.stringify(response)), structuredOutput: response };
  };
  return {
    workflow,
    /** Choose the next answer; returns the text that identifies it. */
    next(value: PossibilityAnswerForm, name: string = value) {
      form = value;
      asked.clear();
      text =
        value === 'question'
          ? `어떤 증상부터 먼저 살펴볼까요? (${name})`
          : `${answer.observations} (${name})`;
      return literature() ? '기록에서 확인한 내용' : text;
    },
  };
}
