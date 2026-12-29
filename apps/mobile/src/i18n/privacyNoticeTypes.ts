/** Structured read-only notice content rendered as stacked cards for Dynamic Type legibility. */
export interface PrivacyNoticeLink {
  readonly id: string;
  readonly label: string;
  readonly url: string;
}

export interface PrivacyNoticeItem {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly detail?: string;
  readonly link?: PrivacyNoticeLink;
}

export interface PrivacyNoticeSection {
  readonly id: string;
  readonly heading: string;
  readonly paragraphs?: readonly string[];
  readonly items?: readonly PrivacyNoticeItem[];
  readonly links?: readonly PrivacyNoticeLink[];
}

export interface PrivacyNoticeDocumentContent {
  readonly id: 'privacy' | 'overseas';
  /** What the text still lacks, as its first line. */
  readonly draftStatus: string;
  readonly title: string;
  readonly localOnlyLead: string;
  readonly unifiedConsentLead: string;
  readonly sections: readonly PrivacyNoticeSection[];
}
