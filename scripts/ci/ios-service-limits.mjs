// Comparison for #4671 only, not for `main` (decision 22): does app preparation stall less often when services that
// the selected test does not use are stopped right after the Simulator boot? Only the Simulator of this job changes.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { recordStage } from './ios-job-stages.mjs';
import { readCommand } from './ios-progress.mjs';

/**
 * Every service that is stopped, all from LaunchDaemons of the iOS 27.0 runtime and all busy in earlier records.
 * Left alone because the app or XCTest can use them: SpringBoard, PosterBoard, backboardd, diagnosticd, apsd,
 * accountsd, cloudd, healthd, calaccessd, remindd, contactsd, assetsd, mobileassetd, locationd, geod, assistantd,
 * intelligenceplatformd, mediaremoted, sharingd, linkd and biomed.
 */
export const stoppedServices = Object.freeze([
  'com.apple.chronod', // widgets
  'com.apple.rapportd', // nearby devices
  'com.apple.homed', // Home
  'com.apple.financed', // Wallet
  'com.apple.passd',
  'com.apple.coreidvd',
  'com.apple.amsengagementd', // App Store, media and ads
  'com.apple.ap.promotedcontentd',
  'com.apple.appstored',
  'com.apple.itunescloudd',
  'com.apple.jetpackassetd', // News, Fitness, Screen Time and Mail
  'com.apple.newsd',
  'com.apple.fitnesscoachingd',
  'com.apple.ScreenTimeAgent',
  'com.apple.email.maild',
  'com.apple.siriactionsd', // Shortcuts, Siri knowledge and suggestions
  'com.apple.siriknowledged',
  'com.apple.suggestd',
  'com.apple.searchd', // search inside the Simulator
  'com.apple.spotlightknowledged',
  'com.apple.sociallayerd', // shared links and bookmarks
  'com.apple.WebBookmarks.webbookmarksd',
]);

/** The time comes out of the same 20 minutes. A Mac that needs longer goes on, and its record says so. */
export const serviceLimitMs = 90_000;

/**
 * One program start for all services, because a busy Mac can take seconds for each. `disable` keeps a service from
 * starting again, `bootout` ends the running one. Without the root of the runtime, `launchctl` would be the one of
 * the Mac, so nothing is done then.
 */
const script = `root=$SIMULATOR_ROOT
[ -n "$root" ] && [ -x "$root/bin/launchctl" ] || { echo "OROT_NO_SIMULATOR_ROOT"; exit 0; }
export DYLD_ROOT_PATH=$root
for label in "$@"; do
  "$root/bin/launchctl" disable "system/$label" && echo "OROT_DISABLED $label"
  "$root/bin/launchctl" bootout "system/$label" && echo "OROT_ENDED $label"
done
echo OROT_LIST
"$root/bin/launchctl" list
exit 0`;

/** Reruns of one test job use one build. Odd attempts run as today, even attempts stop the services. */
export function serviceWay(attempt) {
  if (!/^[1-9]\d*$/.test(attempt ?? '')) throw new Error('The comparison needs the run attempt');
  return Number(attempt) % 2 === 0 ? 'stopped-services' : 'present';
}

/** Read what really happened, so that a job whose services went on running is not counted as the new way. */
export function readServiceResult(output) {
  const [actions, list] = (output ?? '').split(/^OROT_LIST$/m);
  const named = (marker) =>
    [...actions.matchAll(new RegExp(`^${marker} (\\S+)$`, 'gm'))].map((match) => match[1]);
  const disabled = named('OROT_DISABLED');
  const running =
    list === undefined
      ? null
      : stoppedServices.filter((label) =>
          list
            .split('\n')
            .some((line) => /^\d+\s/.test(line) && line.trim().endsWith('\t' + label)),
        );
  const complete = disabled.length === stoppedServices.length && running?.length === 0;
  return {
    outcome: complete ? 'stopped' : 'incomplete',
    disabled,
    ended: named('OROT_ENDED'),
    running,
  };
}

/** Record the way of this attempt, and stop the services only in the new way. It never decides the job. */
export async function limitServices(
  directory,
  { env = process.env, limitMs = serviceLimitMs } = {},
) {
  const way = serviceWay(env.GITHUB_RUN_ATTEMPT);
  const startedAt = Date.now();
  let result = { outcome: 'not-used' };
  if (way !== 'present') {
    recordStage({ stage: 'service-limits', event: 'started', startedAt, at: startedAt }, env);
    const { udid } = JSON.parse(readFileSync(join(directory, 'simulator-owner.json'), 'utf8'));
    // `simctl` also takes "booted" and device names, which reach Simulators of other work.
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(udid ?? ''))
      throw new Error('The comparison needs the exact Simulator of this job');
    const { output, failure } = await readCommand(
      'xcrun',
      ['simctl', 'spawn', udid, '/bin/sh', '-c', script, 'orot-services', ...stoppedServices],
      limitMs,
    );
    result = { ...readServiceResult(output), failure, output };
  }
  const at = Date.now();
  recordStage(
    { stage: 'service-limits', event: 'finished', outcome: result.outcome, startedAt, at },
    env,
  );
  writeFileSync(
    join(directory, 'service-limits.json'),
    JSON.stringify(
      { way, elapsedMs: at - startedAt, services: stoppedServices, ...result },
      null,
      2,
    ) + '\n',
  );
  console.log(`IOS_SERVICES way=${way} outcome=${result.outcome} elapsed_ms=${at - startedAt}`);
  return result.outcome;
}
