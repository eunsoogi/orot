import { summaryProseForDisplay } from './summaryPartialEvidence';
import { t } from '../i18n';
import type { EvidenceReference } from '@orot/agent-runtime';
import { View } from 'react-native';
import { AiResponseText } from '../layout/AiResponseText';
import { AppText as Text } from '../layout/AppText';
import { EvidenceLinks } from './DiseaseEvidenceLinks';
import { ConversationPhotosUsed } from './ConversationPhotosUsed';
import { getDiseaseHypothesisCopy } from './copy';
import { readableHypothesis } from './readableHypothesis';
import { styles } from './DiseaseHypothesesScreen.styles';
import type { DiseaseHypothesisAnalysis } from './types';
import { OMITTED_SUMMARY_CONTENT_NOTE } from './summaryPartialValidation';

/** Shows one saved result with its validated evidence; it never starts a model call. */
export function DiseaseHypothesesScreenOutput({
  analysis,
  onOpenSource,
}: {
  readonly analysis: DiseaseHypothesisAnalysis;
  readonly onOpenSource: (reference: EvidenceReference) => void;
}) {
  const copy = getDiseaseHypothesisCopy();

  return (
    <View style={styles.panel}>
      <View style={styles.results} testID="disease-hypotheses-results">
        <Text testID="disease-hypotheses-search-scope">
          {analysis.presentation === 'symptom_summary'
            ? copy.summaryScope
            : t('summaryEvidence.scope')}
        </Text>
        {analysis.omittedUnsupportedContent === true ? (
          <Text testID="symptom-summary-omitted-content">
            {OMITTED_SUMMARY_CONTENT_NOTE}
          </Text>
        ) : null}
        <ConversationPhotosUsed
          analysis={analysis}
          lines={analysis.conversationPhotos}
          labelStyle={styles.label}
        />
        {analysis.hypotheses
          .map(readableHypothesis)
          .map((hypothesis, index) => (
            <View key={`${hypothesis.title}-${index}`} style={styles.results}>
              <View style={styles.card} testID="disease-hypotheses-result-card">
                {hypothesis.supportingEvidence.every(
                  ref => ref.sourceKind === 'external_medical',
                ) ? (
                  <Text style={styles.label}>
                    {t('summaryEvidence.notDiagnosis')}
                  </Text>
                ) : null}
                <Text accessibilityRole="header" style={styles.title}>
                  {hypothesis.title}
                </Text>
                <AiResponseText>
                  {summaryProseForDisplay(hypothesis.summary)}
                </AiResponseText>
                {hypothesis.uncertainty ? (
                  <>
                    <Text style={styles.label}>{copy.uncertainty}</Text>
                    <Text>{hypothesis.uncertainty}</Text>
                  </>
                ) : null}
                {hypothesis.contraryEvidence.length === 0 &&
                analysis.presentation !== 'symptom_summary' ? (
                  <Text>{copy.noContrary}</Text>
                ) : null}
                {hypothesis.missingData.length > 0 ||
                analysis.presentation !== 'symptom_summary' ? (
                  <Text style={styles.label}>{copy.missingData}</Text>
                ) : null}
                {hypothesis.missingData.length === 0 &&
                analysis.presentation !== 'symptom_summary' ? (
                  <Text>{copy.noAdditionalInfo}</Text>
                ) : null}
                {hypothesis.missingData.map(item => (
                  <Text key={item}>• {item}</Text>
                ))}
              </View>
              <EvidenceLinks
                title={copy.supporting}
                references={hypothesis.supportingEvidence}
                onOpenSource={onOpenSource}
              />
              <EvidenceLinks
                title={copy.contrary}
                references={hypothesis.contraryEvidence}
                onOpenSource={onOpenSource}
              />
            </View>
          ))}
      </View>
    </View>
  );
}
