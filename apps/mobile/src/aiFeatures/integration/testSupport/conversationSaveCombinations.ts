import { createDailyReportIdentity } from '@orot/domain';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import type {
  ConversationEntryContext,
  ConversationIntent,
} from '../conversationIntent';
import {
  composer,
  noIO,
  offerPhoto,
  prior,
  textRequests,
  yes,
} from './conversationToolOfferRequests';
import type { TextOfferInput } from './conversationPreparedOffer';

export const visit =
  textRequests['composer visit questions on screen'].observer;
export const owner = visit.templateProposalOwner!;
export const cue = textRequests['composer current statement cue'].question!;
type SaveOptions = Pick<TextOfferInput, 'question' | 'remote'> & {
  admission?: boolean;
  prior?: boolean;
};

export function saveInput(
  observer: Partial<RagConversationObserver>,
  options: SaveOptions = {},
): TextOfferInput {
  return {
    observer: composer({ ...visit, ...observer }),
    question: options.question,
    visitAdmission: options.admission !== false,
    priorStatement: options.prior,
    priorAnswer: Boolean(observer.retainedHistory),
    remoteMemory: true,
    remote: options.remote,
  };
}

/** One thing each save may need before the model runs, toggled one bit each. */
const variations: readonly [Partial<RagConversationObserver>, SaveOptions][] = [
  [{ retentionSession: undefined }, {}],
  [{ retentionRequestId: undefined }, {}],
  [{ confirmHistorySave: undefined }, {}],
  [{ templateProposalOwner: { ...owner, current: () => false } }, {}],
  [{ expectedVoiceSelection: {} } as never, {}],
  [{ protectedLocalInput: true }, {}],
  [{ inputOrigin: 'shortcut' }, {}],
  [
    {
      ordinaryMemorySidecarReady: () => false,
      bindOrdinaryMemorySidecar: () => undefined,
    },
    {},
  ],
  [
    {
      retainedHistory: [{ id: 'answer', question: prior, answer: 'synthetic' }],
      reportBookmark: { lease: { id: 'session', version: 0 }, current: yes },
    } as never,
    {},
  ],
  [{}, { question: cue }],
  [{}, { admission: false }],
  [{}, { remote: true }],
  [{}, { prior: true }],
];

/** Enumerate each input lazily so the probe never retains all the owner callbacks. */
export function* saveCombinations() {
  for (let mask = 0; mask < 2 ** variations.length; mask++) {
    const chosen = variations.filter(
      (_, bit) => Math.floor(mask / 2 ** bit) % 2 === 1,
    );
    const observer = Object.assign({}, ...chosen.map(([o]) => o));
    const options = Object.assign({}, ...chosen.map(([, o]) => o));
    yield saveInput(observer, options);
  }
}

const identity = createDailyReportIdentity('2035-01-01', 'UTC')!;
const entry = (
  intent: ConversationIntent,
  extra: Partial<ConversationEntryContext> = {},
): ConversationEntryContext => ({ intent, entryKey: 'synthetic', ...extra });
const entries = [
  entry('conversation'),
  entry('daily-report'),
  entry('health-summary'),
  entry('possibilities'),
  entry('medical-literature'),
  entry('visit-questions'),
  entry('visit-questions', { appointmentId: 'appointment' }),
  entry('conversation', {
    dailyReport: { identity, runId: 'report', revision: 1 },
  }),
  entry('conversation', { directDailyReportRequest: true }),
  entry('conversation', { reportRequest: identity }),
  entry('possibilities', { typedPossibilityReport: true }),
  entry('possibilities', { reportRequest: identity }),
];

/** Apply each further condition by itself and paired with each original bit.
 * The submitted photo is built after the provider and statement cue are known. */
export function* additionalSaveInputs() {
  for (const variation of [undefined, ...variations]) {
    const input = variation ? saveInput(...variation) : saveInput({});
    const { observer } = input;
    const withObserver = (extra: Partial<RagConversationObserver>) => ({
      ...input,
      observer: { ...observer, ...extra },
    });
    yield withObserver({
      photoInput: offerPhoto(
        input.question ?? '오늘 걸음 수 알려 줘.',
        input.remote,
      ),
    });
    yield withObserver({
      selectedRecordingTranscript:
        textRequests['composer selected recording'].observer
          .selectedRecordingTranscript,
    });
    for (const name of [
      'daily report',
      'health summary',
      'possibility report',
      'visit questions',
    ]) {
      const report = textRequests[`composer ${name} on screen`].observer;
      yield withObserver({
        visitQuestionsBookmark: report.visitQuestionsBookmark,
        reportBookmark: report.reportBookmark,
        possibilityBookmark: report.possibilityBookmark,
      });
    }
    yield {
      ...withObserver({ authorizeStandingAuthoredMemory: noIO }),
      standingAuthoredNote: true,
    };
    yield { ...input, withoutToolCalling: true };
    for (const context of entries) yield { ...input, remoteMemory: context };
  }
}
