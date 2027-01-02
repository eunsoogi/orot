import { act, render, screen, waitFor } from '@testing-library/react-native';
import { t } from '../../i18n';
import { SavedMemoryDetail } from '../SavedMemoryDetail';
import {
  openLockedMemories,
  recentMemoryText,
  type OpenedMemory,
  saveMemoriesOfEveryKind,
} from './lockedSavedMemories';
import { savedMemoryWords as words } from './savedMemoryWords';

/** What each detail shows, and how the person opened it. */
const opened = {
  'answer in the list': ['conversation-answer:answer-turn', words.typedAnswer],
  'daily report in the list': ['link daily_report', words.dailyReport],
  'summary in the list': ['link health_summary', words.healthSummary],
  'summary section in the list': [
    'link health_summary_section',
    words.healthSummarySection,
  ],
  'possibility report in the list': [
    'link disease_possibilities',
    words.possibilities,
  ],
  'conversation possibility report in the list': [
    'link conversation_disease_possibilities',
    words.conversationPossibilities,
  ],
  'visit questions in the list': ['link visit_questions', words.visitQuestions],
  'typed record in the list': ['history typed', words.typedHistory],
  'memory in the recent items': ['memory preference', recentMemoryText],
  'note in the recent items': [
    'history local statement',
    words.rememberedStatement,
  ],
} as const satisfies Record<string, readonly [string, string]>;
export type Opened = keyof typeof opened;
export const all = Object.keys(opened) as Opened[];
export const recent = all.filter(name => name.endsWith('recent items'));
export const reports = all.filter(name =>
  /report|summary|questions/u.test(name),
);

// Each case opens the app over a real database.
jest.setTimeout(60_000);
let file: Awaited<ReturnType<typeof saveMemoriesOfEveryKind>>;
beforeAll(async () => {
  file = await saveMemoriesOfEveryKind();
}, 120_000);
afterAll(() => file.remove());

/** Runs everything the app does in 200 ms: every read that has begun ends, and
 * a timer that would start another one fires. `withDetail` holds the clock, so
 * this does not wait. */
export const settle = () => act(() => jest.advanceTimersByTimeAsync(200));
export const text = (key: Parameters<typeof t>[0]) =>
  screen.queryByText(t(key));
export const denied = () =>
  text('savedMemory.notFound') ??
  text('savedMemory.invalidated') ??
  text('savedMemory.generatedReportUnavailable');
export const failed = () =>
  text('savedMemory.failed') ?? text('manualHistory.error.history');

/** One opened detail over its own copy of the file. */
export const withDetail = (
  name: Opened,
  run: (
    f: Omit<Awaited<ReturnType<typeof openLockedMemories>>, 'choose'> & {
      memory: OpenedMemory;
      show: () => ReturnType<typeof render>;
      body: () => unknown;
      shown: () => Promise<void>;
    },
  ) => Promise<void>,
) =>
  file.withCopy(async copy => {
    const { choose, ...app } = await openLockedMemories(copy);
    try {
      const [target, word] = opened[name];
      const memory = await choose(target, recent.includes(name));
      jest.useFakeTimers();
      const body = () => screen.queryAllByText(word, { exact: false })[0];
      await run({
        ...app,
        memory,
        body,
        show: () => render(<SavedMemoryDetail {...memory} />),
        async shown() {
          await waitFor(() => expect(body()).toBeTruthy(), { timeout: 5_000 });
          expect(denied()).toBeNull();
          expect(failed()).toBeNull();
        },
      });
    } finally {
      jest.useRealTimers();
      app.close();
    }
  });
