import { compoundEvidenceReferences } from '../aiFeatures/integration/compoundEvidenceReferences';
import type { EvidenceItem, TaskResponderContract } from '@orot/agent-runtime';
import type { StreamedEvidenceLookup } from '@orot/agent-runtime';
import type { LocalEvidenceIdentityResolver } from '../aiFeatures/integration/deletionAwareEvidence';
import { parseHealthContextScope } from '../healthEvidence/healthContext/scope';
import { unsupportedIntake } from './possibilityIntakeEvidence';
import { localClaimKey } from './localEvidenceClaims';
import { requestsRoutedPossibilityReport } from './structuredPossibilityReport';
import type { GroundedRagAnswer } from './task';
import { isObject } from './taskHistory';
import {
  composeMixedMedicationPossibility,
  readBoundPossibilityProjection,
} from './possibilityBoundMedicationNarrative';
import { withPossibilityEvidenceIdentifierProse } from './possibilityEvidenceIdentifierProse';

export const possibilityAdministrativeOnly = 'possibility_administrative_only';
export const possibilityAdministrativeCitation =
  'possibility_administrative_citation';
export const possibilityUnverifiedIntake = 'possibility_unverified_intake';
type Task = TaskResponderContract<GroundedRagAnswer>;
const originalTasks = new WeakMap<Task, Task>();
// Stream ordering and period guidance are independent replay identities.
// A combined fresh version carries both, so it never reuses either name.
const ordered = ['84-ordered', '88-ordered', '88-ordered-p1'] as const;
const periodGuided = ['86p1', '88p1'] as const;
const mixed = [
  '73',
  '75',
  '77',
  '78',
  '84',
  '86',
  '88',
  ...periodGuided,
  ...ordered,
] as const;

const administrativeObservationStatuses: ReadonlySet<unknown> = new Set([
  'not_interacted',
  'notification_not_sent',
  'snoozed',
  'not_logged',
  'unknown',
]);

function isAdministrativeObservation(dose: unknown): boolean {
  return (
    isObject(dose) &&
    dose.eventKind === 'observed' &&
    administrativeObservationStatuses.has(dose.observationStatus)
  );
}

/** Only recognized current registry identities have a role. Raw source text cannot enroll itself. */
function administrativeMedicationPresence(
  item: EvidenceItem,
  resolve?: LocalEvidenceIdentityResolver,
): 'all' | 'some' | undefined {
  if (item.sourceKind !== 'personal_record') return;
  const original = resolve ? resolve(item) : item;
  const locator = original?.locator;
  if (original?.sourceKind !== 'personal_record' || !isObject(locator)) return;
  if (
    locator.kind === 'local_record' &&
    locator.recordId === original.evidenceId
  ) {
    if (locator.recordKind === 'medication_definition') return 'all';
    if (locator.recordKind !== 'dose_event') return;
    return isAdministrativeObservation(
      readBoundPossibilityProjection(item.content, 'dose_event: '),
    )
      ? 'all'
      : undefined;
  }
  if (locator.kind === 'health_overview') {
    const references = compoundEvidenceReferences(original);
    return (
      references &&
      administrativePresence(
        references,
        reference =>
          isObject(reference.locator) &&
          reference.locator.kind === 'local_record' &&
          reference.locator.recordKind === 'medication_definition' &&
          reference.locator.recordId === reference.evidenceId,
      )
    );
  }
  const period = parseHealthContextScope(locator);
  if (period?.topic !== 'medications') return;
  const facts = readBoundPossibilityProjection(
    item.content,
    'health_context: ',
  );
  if (facts?.topic !== 'medications') return;
  const doseHistory = facts.doseHistory;
  if (period.window.doseHistory) {
    if (!isObject(doseHistory) || typeof doseHistory.hasMore !== 'boolean')
      return;
    const { records } = doseHistory;
    return Array.isArray(records) &&
      records.length <= period.window.doseHistory.pageSize
      ? administrativePresence(records, isAdministrativeObservation)
      : undefined;
  }
  if (Object.hasOwn(facts, 'doseHistory')) return;
  const medications = facts.medications;
  return Array.isArray(medications)
    ? administrativePresence(
        medications,
        row =>
          isObject(row) &&
          row.source === 'healthkit_registration' &&
          row.useEvidence === 'catalog_only' &&
          row.taken === 0 &&
          row.skipped === 0,
      )
    : undefined;
}

function administrativePresence<T>(
  rows: readonly T[],
  isAdministrative: (row: T) => boolean,
) {
  const count = rows.filter(isAdministrative).length;
  return count === 0 ? undefined : count === rows.length ? 'all' : 'some';
}

const reportRelevance =
  'Focus on reported symptoms and changes, relevant clinical findings, measured trends, and explicitly recorded intake where pertinent. ' +
  'Medication registration, archive flags and scheduled/reminder times are administrative context, not evidence for or against disease or actual intake. Omit those fields from report claims, citations and next steps. Do not ask the user to collect scheduling or registration details. ' +
  'A confirmed or recorded dose may be relevant at its actual event time, not its scheduled time. Do not infer diagnosis or cause from intake alone. If usable observations are missing, clarify the symptoms and when they began rather than inventing a possibility.';

export function withPossibilityClinicalRelevance(
  base: Task,
  resolve?: LocalEvidenceIdentityResolver,
  taskVersion = '73',
): Task {
  const mixedPolicy = mixed.some(version => version === taskVersion);
  const task: Task = {
    ...base,
    taskVersion,
    createMessages(input) {
      const messages = base.createMessages(input);
      if (!requestsRoutedPossibilityReport(input)) return messages;
      return messages.map(message => {
        if (message.role !== 'user' || typeof message.content !== 'string')
          return message;
        const payload = JSON.parse(message.content);
        return {
          ...message,
          content: JSON.stringify({ ...payload, reportRelevance }),
        };
      });
    },
    validateResult(value, input, boundCitations) {
      if (
        !requestsRoutedPossibilityReport(input) ||
        !isObject(value) ||
        value.answerKind !== 'grounded'
      )
        return base.validateResult(value, input, boundCitations);
      const classified = input.evidence.items.map(item => ({
        item,
        presence: administrativeMedicationPresence(item, resolve),
      }));
      const administrative = classified.flatMap(({ item, presence }) =>
        presence === 'all' ? [item] : [],
      );
      const hasMixedAdministrativeAlias =
        mixedPolicy && classified.some(({ presence }) => presence === 'some');
      if (
        administrative.length &&
        administrative.length === input.evidence.items.length
      )
        return {
          status: 'needs_clarification',
          message: possibilityAdministrativeOnly,
        };
      const validated = base.validateResult(value, input, boundCitations);
      if (validated.status !== 'valid' || !boundCitations) return validated;
      if (taskVersion !== '71') {
        const keys = new Set(boundCitations.map(localClaimKey));
        const cited = input.evidence.items.filter(item =>
          keys.has(localClaimKey(item)),
        );
        if (unsupportedIntake(validated.value.answer, cited, resolve))
          return {
            status: 'needs_clarification',
            message: possibilityUnverifiedIntake,
          };
      }
      if (!administrative.length && !hasMixedAdministrativeAlias)
        return validated;
      const adminKeys = new Set(administrative.map(localClaimKey));
      if (
        [...boundCitations, ...(validated.value.localReferences ?? [])].some(
          item => adminKeys.has(localClaimKey(item)),
        )
      )
        return {
          status: 'needs_clarification',
          message: possibilityAdministrativeCitation,
        };
      if (
        mixedPolicy &&
        isObject(value.answer) &&
        !('literature' in value) &&
        !('localClaims' in value)
      ) {
        const keys = new Set(boundCitations.map(localClaimKey));
        const cited = input.evidence.items.filter(item =>
          keys.has(localClaimKey(item)),
        );
        const answer =
          cited.length === boundCitations.length &&
          composeMixedMedicationPossibility(
            cited,
            resolve,
            taskVersion === '78',
          );
        if (!answer)
          return {
            status: 'needs_clarification',
            message: possibilityAdministrativeCitation,
          };
        // Validate the assembled body before issuing its ownership receipt.
        return base.validateResult({ ...value, answer }, input, boundCitations);
      }
      return validated;
    },
  };
  const guarded = ['77', '78'].includes(taskVersion)
    ? withPossibilityEvidenceIdentifierProse(task)
    : task;
  originalTasks.set(guarded, base);
  return guarded;
}

/** Fresh sends and actual cold factory recreation bind their own exact alias owner. */
export function bindPossibilityClinicalRelevance(
  task: Task,
  resolve?: LocalEvidenceIdentityResolver,
): Task {
  const base = originalTasks.get(task);
  if (!base || !resolve) return task;
  return withPossibilityClinicalRelevance(base, resolve, task.taskVersion);
}

/** Fresh copy has a distinct execution identity; keep the same clinical owner gate. */
export function withVersionedConversationPrompt(
  task: Task,
  systemPrompt: string,
  taskVersion: (typeof mixed)[number],
  lookup?: StreamedEvidenceLookup,
): Task {
  const base = originalTasks.get(task);
  if (!base) throw new Error('Expected a versioned Conversation task.');
  const updated = { ...base, systemPrompt, ...lookup };
  return withPossibilityClinicalRelevance(updated, undefined, taskVersion);
}
