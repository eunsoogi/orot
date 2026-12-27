import { readChangeRecord } from '../ci/change-record.mjs';
import { affectedPaths, readEventPayload } from '../ci/check-scope.mjs';

function recordOnly(args) {
  // Quality leaves use shallow checkouts. Without the shared record they cannot know the scope.
  const { output, reason } = readChangeRecord(process.env.OROT_CHANGE_RECORD, args);
  if (output === null) throw new Error(`Change record is ${reason}`);
  return output;
}

/** Keep complete inventory validation and pass only changed files to per-file tools. */
export function selectAffectedEntries(
  entries,
  {
    eventName = process.env.GITHUB_EVENT_NAME,
    payload = readEventPayload(),
    runDiff = recordOnly,
  } = {},
) {
  const scope = affectedPaths(eventName, payload, runDiff);
  if (scope.mode !== 'affected') {
    console.log(
      `Affected files are not established (${scope.reason}); checking the complete scope.`,
    );
    return { entries, complete: true };
  }
  const paths = new Set(scope.paths);
  const selected = entries.filter((entry) => entry.kind === 'surface' && paths.has(entry.path));
  // Deleted files and other surfaces stay visible, so an empty selection is never silent.
  console.log(
    `Affected scope: ${paths.size} changed paths, ${selected.length} files for this check.`,
  );
  for (const entry of selected) console.log(`  ${entry.path}`);
  return { entries: selected, complete: false };
}
