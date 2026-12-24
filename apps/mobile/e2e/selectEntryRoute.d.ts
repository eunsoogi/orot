export type E2EEntryRoute =
  | 'voice-call'
  | 'live-voice-geometry'
  | 'live-voice-status-speech'
  | 'storage'
  | 'appointments'
  | 'medical-appointment-classification'
  | 'medical-appointment-app-navigation'
  | 'medical-document-import'
  | 'medical-document-picker-recovery'
  | 'safe-area'
  | 'safe-area-blood-pressure'
  // Opts into the real app and visit-question route with synthetic operations.
  | 'ai-feature-visit-questions';

export function selectEntryRoute(
  settings: Record<string, unknown>,
): E2EEntryRoute;
