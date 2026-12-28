import { localConversationMemoryIdPrefix } from '@orot/storage';
import {
  isProactiveMemoryStatement,
  statementFromExplicitRequest,
} from './userStatementMemory';
import { isAuthoredRoutineMemoryStatement } from './authoredRoutineMemory';

/** The words of one statement, without the differences that carry no meaning. */
export function statementWords(text: string): string {
  const authored = text.trim();
  return (statementFromExplicitRequest(authored) ?? authored)
    .normalize('NFC')
    .replace(/\s+/gu, ' ')
    .replace(/[.!。]+$/u, '')
    .toLowerCase();
}

// Both languages of the closed routine vocabulary name the same activity.
const activities: readonly (readonly [string, RegExp])[] = [
  ['reading', /책을|read books/iu],
  ['journal', /일기를|journal/iu],
  ['drawing', /그림을|drawing/iu],
  ['piano', /피아노|piano/iu],
  ['guitar', /기타를|guitar/iu],
  ['study-english', /영어를|study English/iu],
  ['study-korean', /한국어를|study Korean/iu],
  ['study-spanish', /스페인어|Spanish/iu],
  ['study-french', /프랑스어|French/iu],
];
const preferences: readonly (readonly [string, RegExp])[] = [
  ['reply-turns', /한 질문씩|one question at a time/iu],
  ['reply-language', /한국어로|영어로|in (?:Korean|English)/iu],
  ['reply-format', /표로/u],
  ['reply-length', /짧|간결|자세|concise|short|brief|detailed/iu],
];
const named = (
  subjects: readonly (readonly [string, RegExp])[],
  text: string,
) => subjects.find(([, words]) => words.test(text))?.[0];

/** What a saved note is about, so that a newer statement replaces the older
 * one. Only the closed routine and reply-preference vocabularies name a
 * subject. Any other sentence is about itself alone: guessing that two free
 * sentences share a subject could remove a note the person still wants. */
export function noteSubject(details: string): string {
  const text = details.trim();
  const subject = isAuthoredRoutineMemoryStatement(text)
    ? named(activities, text)
    : isProactiveMemoryStatement(text)
      ? named(preferences, text)
      : undefined;
  return subject ?? 'sentence:' + statementWords(text);
}

const historyKey = 'manual-history-memory:';
const noteKey = historyKey + localConversationMemoryIdPrefix;
const statementKey = 'conversation-statement:';

/** The words a memory was made from, for the two kinds that can both hold one
 * sentence of a conversation. Health history and reviews are never compared. */
function spokenWords(memoryKey: unknown, text: string): string | undefined {
  if (typeof memoryKey !== 'string') return undefined;
  const note = memoryKey.startsWith(noteKey);
  if (!note && !memoryKey.startsWith(statementKey)) return undefined;
  // A note projection has a date line and a title, a statement a date line.
  const words = text.split('\n').slice(note ? 2 : 1);
  return words.length ? statementWords(words.join('\n')) : undefined;
}

/** Return one sentence once. It can be stored as a note and as a statement
 * memory, and the note is the one the person sees and edits. Used only where a
 * lookup lists results: a saved citation of either row still opens by its ID. */
export function oncePerSentence<Row>(
  rows: readonly Row[],
  read: (row: Row) => { readonly memoryKey?: unknown; readonly text: string },
): Row[] {
  const chosen = new Map<string, Row>();
  const wordsOf = new Map<Row, string>();
  const isNote = (row: Row) => String(read(row).memoryKey).startsWith(noteKey);
  for (const row of rows) {
    const { memoryKey, text } = read(row);
    const words = spokenWords(memoryKey, text);
    if (words === undefined) continue;
    wordsOf.set(row, words);
    const prior = chosen.get(words);
    if (!prior || (isNote(row) && !isNote(prior))) chosen.set(words, row);
  }
  const placed = new Set<string>();
  return rows.flatMap(row => {
    const words = wordsOf.get(row);
    if (words === undefined) return [row];
    if (placed.has(words)) return [];
    placed.add(words);
    return [chosen.get(words)!];
  });
}
