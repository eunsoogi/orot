import type { ModelSettingsServices } from '../agent/execution/ModelSettingsServices';
import { calendarDecisionsModel } from '@orot/provider-openai';
import { voiceSettingsStore } from '../voiceSettings/voiceSettingsStore';
import { readOpenAiDecisionsWitness } from '../providers/calendarDecisions/openAiDecisionsCatalog';
import { isCalendarDecisionsSelection } from '../providers/calendarDecisions/calendarDecisionsIdentity';

/** A previously approved saved choice can show its check on upgrade before
 * the first catalog is cached. It still never enters the fresh options. */
export async function readCalendarCatalogDisplay(
  services: ModelSettingsServices,
  revision: number,
  signal: AbortSignal,
  current: () => boolean,
) {
  const { calendar, voice, reuseApproval } = services;
  const owned = () =>
    !signal.aborted && current() && voice.accountRevisionMatches(revision);
  const catalog =
    voice === voiceSettingsStore
      ? await readOpenAiDecisionsWitness(revision)
      : undefined;
  if (!owned()) return [];
  if (catalog?.())
    return [services.calendarOption(calendarDecisionsModel, revision, catalog)];
  if (!reuseApproval) return [];
  try {
    const saved = await calendar.load();
    if (!owned() || !saved || !isCalendarDecisionsSelection(saved)) return [];
    const option = services.calendarOption(saved.modelId, revision);
    if (
      !(await reuseApproval(
        { slot: 'calendar', option, signal, isCurrent: owned },
        calendar,
      )) ||
      !owned()
    )
      return [];
    return [option];
  } catch {
    return [];
  }
}
