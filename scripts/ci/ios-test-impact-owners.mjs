// Maintained native tests can span non-obvious cohorts, so explicit inventory ownership takes precedence over filename heuristics.
export const maintainedNativeTestOwners = new Map([
  [
    'apps/mobile/ios/orotintegrationtests/realtimevoicemanagedresponsestests.swift',
    ['core-integration'],
  ],
  [
    'apps/mobile/ios/orotintegrationtests/realtimevoicetoollifecycletests.swift',
    ['core-integration'],
  ],
  ['apps/mobile/ios/orotintegrationtests/realtimevoicelifecycletests.swift', ['core-integration']],
  [
    'apps/mobile/ios/orotintegrationtests/realtimevoiceservercommanddiagnosticstests.swift',
    ['core-integration'],
  ],
  [
    'apps/mobile/ios/orotintegrationtests/realtimevoiceresultdispatchtests.swift',
    ['core-integration'],
  ],
  [
    'apps/mobile/ios/orotintegrationtests/realtimevoiceconnectingcuetests.swift',
    ['core-integration'],
  ],
  [
    'apps/mobile/ios/orotintegrationtests/realtimevoicesystemlifecycletests.swift',
    ['core-integration'],
  ],
  ['apps/mobile/ios/orotintegrationtests/standardadapterintegrationtests.swift', ['provider']],
  ['apps/mobile/ios/orotuitests/recordingexportuitests.swift', ['recording-evidence']],
  ['apps/mobile/ios/orotuitests/transcriptevidenceuitests.swift', ['recording-evidence']],
  ['apps/mobile/ios/orotuitests/pageactiondeleteplaceuitests.swift', ['recording-evidence']],
  [
    'apps/mobile/ios/orotuitests/orientationpresentationanchoruitests.swift',
    ['navigation-features'],
  ],
  [
    'apps/mobile/ios/orotintegrationtests/windowpresentationanchorintegrationtests.swift',
    ['core-integration'],
  ],
  ['apps/mobile/ios/orotuitests/pagedhealthrecordsuitests.swift', ['navigation-routes']],
  [
    'apps/mobile/ios/orotuitests/foregroundresponsivenessuitests.swift',
    ['navigation-responsiveness'],
  ],
  [
    'apps/mobile/ios/orotuitests/unifiedimportuitests.swift',
    ['core-ui', 'health-observations', 'health-recovery', 'navigation-imports'],
  ],
  ['apps/mobile/ios/orotuitests/storagemigrationuitests.swift', ['calendar-appointments']],
  ['apps/mobile/ios/orotuitests/manualhistoryuitests.swift', ['calendar-appointments']],
  [
    'apps/mobile/ios/orotintegrationtests/navigationlayoutintegrationtests.swift',
    ['core-integration'],
  ],
  [
    'apps/mobile/ios/orotintegrationtests/navigationrailframeintegrationtests.swift',
    ['core-integration'],
  ],
  [
    'apps/mobile/ios/orotintegrationtests/navigationselectionglasstests.swift',
    ['core-integration'],
  ],
]);

// Shared UI and recording sources retain all of their independently scheduled test dependents.
export const sharedUiCohorts = [
  'core-ui',
  'recording-evidence',
  'navigation',
  'recordings',
  'questions',
  'calendar',
  'provider',
  'health',
  'microphone',
  'selection',
];
export const recordingCohorts = [
  'core-integration',
  'recording-evidence',
  'persistence',
  'isolation',
  'backup',
  'recordings',
  'microphone',
  'speech',
];

// The presentation anchor reaches its direct native, share-sheet and orientation consumers.
export const windowAnchorCohorts = [
  'core-integration',
  'recording-evidence',
  'navigation-features',
];
export const workflowProgressCohorts = ['core-integration'];

// Provider changes reach both native bridges and the feature workflows that consume them.
export const providerCohorts = [
  'core-integration',
  'provider',
  'selection',
  'local-model',
  'questions',
  'calendar',
  'health',
];
