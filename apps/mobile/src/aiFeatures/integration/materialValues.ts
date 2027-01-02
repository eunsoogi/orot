import { subscribeLocalDataClear } from '../../storage/localDataClearEvents';
import { readableHealthMaterial } from './readableHealthMaterial';
import {
  isOverviewMaterialKind,
  readableOverviewMaterial,
} from './readableOverviewMaterial';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';

/** Material of this session only. Nothing here is written to storage. */
const maximumMaterials = 1024;
const typedByContent = new Map<string, string>();

/** Keep the typed values next to the exact text that a model received. */
export function rememberMaterialValues(content: string, typed: string) {
  if (content === typed) return;
  typedByContent.delete(content);
  typedByContent.set(content, typed);
  if (typedByContent.size > maximumMaterials)
    typedByContent.delete(typedByContent.keys().next().value!);
}

// Deleted records leave no copy of their values in memory.
subscribeLocalDataClear(() => typedByContent.clear());

/** The typed values behind material for a model, for the checks of this app.
 * Material that an earlier app version saved holds them in its own text. */
export function materialValues(content: string): string {
  return typedByContent.get(content) ?? content;
}

/** Text of these kinds is app-made JSON. A document or a transcript is not. */
const wordedKinds = new Set([
  'health_context',
  'typed_heart_rate',
  'health_overview',
  'sensor_period_summary',
  'selected_health_records',
  'appointment',
  'dose_event',
  'encounter',
  'health_observation',
  'medication_assertion',
  'medication_definition',
  'symptom_entry',
  'visit_brief',
  'visit_question',
  'visit_question_record',
]);
const semanticsLine = '\nsourceSemantics: ';

function periodZone(value: Record<string, unknown>) {
  const { timeZone } = (value.period ?? {}) as { timeZone?: unknown };
  return typeof timeZone === 'string' ? timeZone : undefined;
}

/** Word one `kind: {…}` text. A period keeps its own zone and everything else
 * has the zone of the device. Text of another shape is returned unchanged. */
export function readableMaterialText(typed: string, timeZone?: string): string {
  const separator = typed.indexOf(': ');
  const kind = typed.slice(0, separator);
  if (
    separator < 0 ||
    (!wordedKinds.has(kind) && !isOverviewMaterialKind(kind))
  )
    return typed;
  const [body, semantics] = typed.slice(separator + 2).split(semanticsLine);
  try {
    const value = JSON.parse(body!) as Record<string, unknown>;
    const zone = timeZone ?? periodZone(value);
    const readable = isOverviewMaterialKind(kind)
      ? readableOverviewMaterial(kind, value, zone)
      : readableHealthMaterial(value, zone);
    const text = `${kind}: ${JSON.stringify(readable)}`;
    if (semantics === undefined) return text;
    const { sourceSemantics } = readableHealthMaterial(
      { sourceSemantics: JSON.parse(semantics) as unknown },
      zone,
    );
    return text + semanticsLine + JSON.stringify(sourceSemantics);
  } catch {
    return typed;
  }
}

/** Whether an earlier app version wrote this text. Words do not change again. */
export const isEarlierMaterialForm = (content: string) =>
  readableMaterialText(content) !== content;

/** Both forms of one material. The readable one follows from the typed one, so
 * a check finds the words of a model even when only the values were kept. */
export function materialForms(content: string) {
  const typed = materialValues(content);
  return {
    typed,
    readable: typed === content ? readableMaterialText(typed) : content,
  };
}

/** Register material in the words of the app and keep its typed values. */
export function addReadableMaterial(
  registry: LocalEvidenceReferenceRegistry,
  input: Parameters<LocalEvidenceReferenceRegistry['add']>[0],
) {
  const item = registry.add({
    ...input,
    content: readableMaterialText(input.content),
  });
  rememberMaterialValues(item.content, registry.redactText(input.content));
  return item;
}
