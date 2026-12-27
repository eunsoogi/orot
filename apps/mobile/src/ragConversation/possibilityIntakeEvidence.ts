import type { EvidenceItem } from '@orot/agent-runtime';
import { materialValues } from '../aiFeatures/integration/materialValues';
import type { LocalEvidenceIdentityResolver } from '../aiFeatures/integration/deletionAwareEvidence';
import { parseHealthContextScope } from '../healthEvidence/healthContext/scope';
import { isObject } from './taskHistory';
import { civilTimeFormatter } from '../i18n/civilTime';

type Dose = { at: unknown; zone?: string };

function taken(value: unknown) {
  return (
    isObject(value) &&
    (value.eventKind === 'taken' ||
      (value.eventKind === 'observed' && value.observationStatus === 'taken'))
  );
}

// Resolve the private identity, but inspect only the actual disclosed projection.
// A damaged or redacted page cannot prove intake. Never reconstruct redacted keys.
export function citedDoses(
  item: EvidenceItem,
  resolve?: LocalEvidenceIdentityResolver,
): Dose[] {
  if (item.sourceKind !== 'personal_record') return [];
  const content = materialValues(item.content);
  const original = resolve ? resolve(item) : item;
  if (!original || original.sourceKind !== 'personal_record') return [];
  const locator = original.locator;
  if (!isObject(locator)) return [];
  try {
    if (
      locator.kind === 'local_record' &&
      locator.recordKind === 'dose_event' &&
      locator.recordId === original.evidenceId &&
      content.startsWith('dose_event: ')
    ) {
      const row: unknown = JSON.parse(content.slice('dose_event: '.length));
      return isObject(row) && taken(row)
        ? [{ at: row.effectiveAt ?? item.effectiveTime }]
        : [];
    }
    const scope = parseHealthContextScope(locator);
    if (
      scope?.topic !== 'medications' ||
      !scope.window.doseHistory ||
      !content.startsWith('health_context: ')
    )
      return [];
    const page: unknown = JSON.parse(content.slice('health_context: '.length));
    if (
      !isObject(page) ||
      page.topic !== 'medications' ||
      !isObject(page.doseHistory)
    )
      return [];
    const { records, hasMore } = page.doseHistory;
    if (
      !Array.isArray(records) ||
      typeof hasMore !== 'boolean' ||
      records.length > scope.window.doseHistory.pageSize
    )
      return [];
    return records.flatMap((row: unknown) =>
      isObject(row) && taken(row) && typeof row.effectiveAt === 'string'
        ? [{ at: row.effectiveAt, zone: scope.window.timeZone }]
        : [],
    );
  } catch {
    return [];
  }
}

function clock({ at, zone }: Dose) {
  if (typeof at !== 'string' || !Number.isFinite(Date.parse(at))) return;
  try {
    const parts = civilTimeFormatter('en-GB', {
      timeZone: zone,
      hourCycle: 'h23',
      hour: '2-digit',
      minute: '2-digit',
    }).formatToParts(new Date(at));
    return (
      Number(parts.find(p => p.type === 'hour')?.value) * 60 +
      Number(parts.find(p => p.type === 'minute')?.value)
    );
  } catch {
    return;
  }
}

// Limit this check to affirmative Korean intake statements. A question about
// adherence or a symptom alone must not require a medication citation.
export function unsupportedIntake(
  answer: string,
  cited: readonly EvidenceItem[],
  resolve?: LocalEvidenceIdentityResolver,
) {
  const clauses: string[] = [];
  for (const sentence of answer.split(/[.!?。\n]/u)) {
    let start = 0;
    for (const claim of sentence.matchAll(
      /(?:복용|투약)\s*(?:을\s*)?(?:했(?:어요|습니다|다|고|으며|음)|하였(?:습니다|다)|한\s*(?:기록|사실))|약을\s*먹었(?:어요|습니다|다|고)/gu,
    )) {
      const end = claim.index ?? 0;
      clauses.push(sentence.slice(start, end));
      start = end + claim[0].length;
    }
  }
  if (!clauses.length) return false;
  const doses = cited.flatMap(item => citedDoses(item, resolve));
  if (!doses.length) return true;
  const times = new Set(doses.map(clock));
  for (const prefix of clauses) {
    // Check the clock attached to the intake clause, not an earlier reminder.
    const match = [
      ...prefix.matchAll(
        /(오전|오후)?\s*(\d{1,2})(?:시(?!간)(?:\s*(\d{1,2})분)?|:(\d{2}))/gu,
      ),
    ].at(-1);
    if (!match) continue;
    const hour = Number(match[2]);
    const minute = Number(match[3] ?? match[4] ?? 0);
    if (minute > 59 || hour > 23 || (match[1] && (hour < 1 || hour > 12)))
      return true;
    const normalized = match[1]
      ? (hour % 12) + (match[1] === '오후' ? 12 : 0)
      : hour;
    if (!times.has(normalized * 60 + minute)) return true;
  }
  return false;
}
