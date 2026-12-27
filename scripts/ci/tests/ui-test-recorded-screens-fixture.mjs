// Real accessibility trees that XCTest logged for the open visit question at the largest text size, reduced to depth,
// type and identifier. The log loaded identifiers lazily: rationale, Edit, selection and Save were named from an earlier
// run whose card had the same element sequence. That run also supplies the rationale text view.
export const openQuestion = `
0 Other rag-conversation-history
1 ScrollView -
2 Other -
3 Button conversation-visit-prepare
3 Other conversation-assistant-message
4 Other conversation-message-body
5 Other conversation-message-body
6 StaticText rag-conversation-answer-body
6 Other next-visit-question-0
6 Other inline-visit-review
6 Other conversation-question-region
6 Other next-visit-question-text-0-field
6 Other -
7 TextView next-visit-question-text-0
6 Button next-visit-question-priority-0
6 Button next-visit-question-up-0
6 Button next-visit-question-down-0
6 Button next-visit-question-remove-0
6 StaticText -
6 Other next-visit-question-rationale-0-field
6 Other -
7 TextView next-visit-question-rationale-0
6 StaticText -
6 Other visit-question-footer-0
6 Button next-visit-question-details-0
6 Other inline-visit-select-0
6 Button inline-visit-save
6 Button inline-visit-regenerate
3 StaticText conversation-answer-timestamp`;

// Real frames from Home in landscape (874 x 402) while the visit action stood above the list and 16 drags moved nothing.
export const landscapeHome = `
0 Other navigation-route-scroll 62 0 750 368
1 ScrollView - 62 0 750 368
2 Other overview-overview-sections 86 -470.3 702 808.3
2 Button overview-artifact-visit-questions-create 656 -94.7 132 44
2 Other overview-health-overview-section 86 -12.3 702 222.3
2 Other overview-metric-grid 86 43.7 702 166.3
2 Other overview-metric-summary-sleep 86 43.7 300 32.3
2 Other overview-metric-sleep 86 43.7 344 166.3
2 Other overview-widget-drag-sleep 386 43.7 44 44
2 Other overview-heart-panel 444 43.7 344 162.3
2 Other overview-widget-drag-heartRate 744 43.7 44 44
0 Button assistant-floating-identity 389 8 96 100
0 Other conversation-floating-composer-overlay 62 228 750 140`;

export const portraitHome = `
0 Other navigation-route-scroll 0 62 402 812
1 Other overview-metric-sleep 20 535 362 166.3
1 Other overview-widget-drag-sleep 338 535 44 44
0 Button assistant-floating-identity 153 62 96 100
0 Other conversation-floating-composer-overlay 0 720 402 154`;

// The heart card without a reorder grip, from the run whose reveal still asked for one. Its texts were measured on that
// run's screenshot, where the readings themselves were blank.
export const griplessHome = `
0 Other navigation-route-scroll 0 62 402 812
1 Other tile-heart 20 571.3 362 130.3
2 StaticText heart-title 20 571.3 31 12
2 Other overview-heart-panel 20 571.3 362 130.3
2 StaticText resting-title 20 625 69 16
2 StaticText walking-title 20 656 79 16
2 StaticText workout-title 20 686 55 15
0 Button assistant-floating-identity 153 62 96 100
0 Other conversation-floating-composer-overlay 0 720 402 154
1 StaticText composer-placeholder 74 748 110 16`;
