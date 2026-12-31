import type { ToolCall } from '@orot/model-runtime';
import type {
  HealthContextHeartRateCategory,
  HealthContextTopic,
} from '../../../healthEvidence/healthContext/types';
import { measurementPeriodWindow } from '../../../storage/testSupport/measurementPeriodFixture';

const healthTool = 'local-health-context';
export const lookupAnswer = '합성 기록을 확인했어요.';

/** What the model asks the health lookup for. */
export type Lookup = {
  readonly topic: HealthContextTopic;
  readonly heartRate?: HealthContextHeartRateCategory;
  /** One medication by its name. */
  readonly medicationName?: string;
  /** Another tool that it asks instead. */
  readonly tool?: Pick<ToolCall, 'name' | 'arguments'>;
  /** The answer points to a saved result. */
  readonly saved?: boolean;
};

/** The same text for two runs of one case: no random name and no time of now. */
export const withoutRunNames = (text: string) =>
  text
    .replace(/[0-9a-f]{8}-[0-9a-f-]{27}|[0-9a-f]{32}/gu, 'id')
    .replace(/(orot-chatgpt|ai-feature)-\d+-\d+/gu, '$1')
    .replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/gu, time =>
      Math.abs(Date.now() - Date.parse(time)) < 3 * 3_600_000 ? 'now' : time,
    );

/** A model that asks for one lookup and answers every later request. It cites
 * a lookup result that the request contains, if it cites at all. */
export function lookupScript(first: Lookup) {
  let lookup = first;
  let cites = true;
  let looked = false;
  let before = () => {};
  let answering = () => {};
  return {
    looked: () => looked,
    /** The next question makes the model look something up again. */
    lookUpAgain(next: Lookup) {
      lookup = next;
      looked = false;
      before = () => {};
    },
    answerWithoutCitation() {
      cites = false;
    },
    beforeLookup(run: () => void) {
      before = run;
    },
    /** While the model writes an answer, before that answer arrives. */
    beforeAnswer(run: () => void) {
      answering = run;
    },
    reply(body: string) {
      if (!looked && body.includes(lookup.tool?.name ?? healthTool)) {
        looked = true;
        before();
        if (lookup.tool) return { id: 'call_1', ...lookup.tool } as ToolCall;
        return {
          id: 'call_1',
          name: healthTool,
          arguments: {
            topics: [lookup.topic],
            period: {
              mode: 'dates',
              fixedDates: {
                ...measurementPeriodWindow,
                ...(lookup.heartRate ? { heartRate: lookup.heartRate } : {}),
                ...(lookup.medicationName
                  ? {
                      doseHistory: {
                        medicationName: lookup.medicationName,
                        page: 0,
                        pageSize: 20,
                      },
                    }
                  : {}),
              },
            },
          },
        } as ToolCall;
      }
      answering();
      const cited =
        cites && body.match(/\\*"evidenceId\\*":\\*"(e\d+)\\*"/u)?.[1];
      const overCited = lookup.saved ? 'prior_output' : 'grounded';
      return JSON.stringify({
        type: 'result',
        value: {
          answerKind: cited ? overCited : 'conversation',
          answer: lookupAnswer,
          a2uiFrames: [],
        },
        citations: cited ? [cited] : [],
      });
    },
  };
}
