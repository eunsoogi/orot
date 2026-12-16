import { presentSavedHealthPattern } from '../routes/overview/healthPatternResultPresentation';
import type { SavedHealthPattern } from '../storage/savedHealthPattern';

export function selectedPatternText(pattern: SavedHealthPattern) {
  const visible = presentSavedHealthPattern(pattern);
  if (!visible) return;
  const { status, question, period, statement, comparison, rule } = visible;
  // Match the existing saved-result presentation without carrying its sources.
  return JSON.stringify({
    kind: 'health_pattern',
    status,
    question,
    period,
    statement,
    comparison,
    rule,
  });
}
