import { appSpacing } from '../layout/appSpacing';
import { useState, type ComponentRef } from 'react';
import { Linking, Modal, ScrollView, View, StyleSheet } from 'react-native';
import { DayPhotoChoices } from './DayPhotoChoices';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { SelectedModelControl } from '../layout/SelectedModelControl';
import { useAccessibilityFocus } from '../layout/useAccessibilityFocus';
import { appColors } from '../layout/appColors';
import { ClassificationProgressRing } from '../medicalAppointments/ClassificationProgress';
import type { DietRouteActions } from './dietRouteActions';
import { localDateKey } from './dietSession';
import { useDayProgressAnnouncements } from './useDayProgressAnnouncements';
import { useDayClassification } from './useDayClassification';

type Props = { day: string; actions: DietRouteActions; manual: () => void };
export function DayClassification(props: Props) {
  const [visible, setVisible] = useState(false);
  return visible ? (
    <Panel {...props} close={() => setVisible(false)} />
  ) : (
    <AppButton
      variant="secondary"
      title={props.day === localDateKey() ? '오늘 사진 분류' : '이날 사진 분류'}
      onPress={() => setVisible(true)}
    />
  );
}

function Panel({ day, actions, manual, close }: Props & { close: () => void }) {
  const flow = useDayClassification(day, actions, close);
  const { scan, phase, message, checked, results, target, granted, count } =
    flow;
  const [expanded, setExpanded] = useState(false);
  const focus = useAccessibilityFocus<ComponentRef<typeof View>>(phase);
  const sending = phase === 'sending';
  useDayProgressAnnouncements(sending, count, checked.size);
  const busy = sending || phase === 'saving' || phase === 'loading';
  const denied = scan?.access === 'denied' || scan?.access === 'restricted';
  const photos = scan?.fresh ?? [];
  const entries = photos.filter(p => !results || results.has(p.assetLocalId));
  const settings = () => {
    close();
    actions.push('settings-provider');
  };
  const cancel = () => {
    if (sending) flow.cancel();
    else if (phase !== 'saving') close();
  };
  return (
    <Modal presentationStyle="pageSheet" onRequestClose={cancel}>
      <ScrollView style={styles.page} contentContainerStyle={styles.list}>
        <View accessible ref={focus} accessibilityRole="header">
          <Text>
            {day} · {results ? '분류된 사진' : '사진 분류'}
          </Text>
        </View>
        {target ? (
          <SelectedModelControl
            local={false}
            name={
              target.recipient + ' · ' + target.modelName + ' · 사진 분류 가능'
            }
            onPress={busy ? undefined : settings}
          />
        ) : null}
        {results && ![...results.values()].includes('food') && count > 0 ? (
          <Text>
            음식 사진을 찾지 못했어요. 모두 보기에서 직접 고를 수 있어요.
          </Text>
        ) : null}
        {message ? <Text accessibilityRole="alert">{message}</Text> : null}
        {phase === 'loading' ? <Text>이전에 등록한 사진 확인 중</Text> : null}
        {phase === 'saving' ? (
          <Text>선택한 사진을 준비하고 있어요.</Text>
        ) : null}
        {sending ? (
          <>
            <View
              accessible
              accessibilityRole="progressbar"
              accessibilityLabel="사진 분류 중"
              accessibilityValue={{ min: 0, max: checked.size, now: count }}
            >
              <View
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              >
                <ClassificationProgressRing
                  classified={count}
                  total={checked.size}
                  size={160}
                  saving={false}
                />
              </View>
            </View>
            <Text>
              사진 분류 중 {count} / {checked.size}
            </Text>
            <Text>
              취소하면 남은 묶음은 보내지 않아요. 이미 보낸 묶음은 되돌릴 수
              없어요.
            </Text>
          </>
        ) : null}
        {!busy ? (
          <>
            {!target ? (
              <AppButton title="분류 모델 설정 열기" onPress={settings} />
            ) : null}
            {denied ? <Text>사진 보관함 접근이 허용되지 않았어요.</Text> : null}
            {scan?.access === 'limited' ? (
              <>
                <Text>허용한 사진 {scan.ids?.length}장만 확인했어요.</Text>
                <AppButton
                  title="사진 더 고르기"
                  onPress={() => flow.load(false, true)}
                />
              </>
            ) : null}
            {denied || scan?.access === 'limited' ? (
              <AppButton
                title="설정 열기"
                onPress={() => Linking.openSettings()}
              />
            ) : null}
            {scan?.more ? (
              <Text>사진이 많아 최신 300장만 확인했어요.</Text>
            ) : null}
            {scan && !denied ? (
              <>
                <Text>
                  이미 등록됨 {scan.registered}장 · 제외 {scan.skipped}장 · 읽지
                  못함 {scan.failed}장
                </Text>
                {scan.failed ? (
                  <Text>
                    기기에 원본이 없거나 읽을 수 없는 사진은 직접 고르기로
                    추가해 주세요.
                  </Text>
                ) : null}
                {!photos.length ? (
                  <Text>
                    {scan.ids?.length
                      ? '새로 분류할 사진이 없어요.'
                      : '이날 찍은 사진이 없어요.'}
                  </Text>
                ) : null}
                {photos.length && !results ? (
                  <>
                    <Text>
                      선택한 날짜의 축소본 {checked.size}장과 음식 여부를 묻는
                      질문을 보내요. 음식이 아닌 사진도 포함돼요. 사진 속
                      사람·장소·글자도 전송돼요. 위치 정보는 지우고 긴 변 512px
                      이하로 줄여요. 이용료가 발생할 수 있어요.
                    </Text>
                    <AppButton
                      title={expanded ? '접기' : '전송 내용 확인'}
                      variant="secondary"
                      onPress={() => setExpanded(!expanded)}
                    />
                  </>
                ) : null}
                {results ? (
                  <>
                    <Text accessibilityLiveRegion="polite">
                      응답 {count}장 · 선택 {checked.size}장 · 음식 아님{' '}
                      {[...results.values()].filter(v => v === 'other').length}
                      장
                    </Text>
                    <AppButton
                      title={expanded ? '후보만 보기' : '모두 보기'}
                      onPress={() => setExpanded(!expanded)}
                    />
                  </>
                ) : null}
                <DayPhotoChoices
                  entries={entries}
                  expanded={expanded}
                  flow={flow}
                />
                {results && entries.length ? (
                  <AppButton
                    title={
                      checked.size
                        ? '선택한 사진 ' + checked.size + '장 등록 검토'
                        : '모두 제외'
                    }
                    onPress={flow.review}
                  />
                ) : null}
                {!results && photos.length ? (
                  <AppButton
                    disabled={!checked.size}
                    title={granted ? '시작' : '이 모델에 사진 전송 동의'}
                    onPress={() => {
                      setExpanded(false);
                      flow.start();
                    }}
                  />
                ) : null}
                {results || scan.skipped ? (
                  <AppButton
                    variant="secondary"
                    title="제외한 사진까지 다시 분류하기"
                    onPress={() => flow.load(true)}
                  />
                ) : null}
              </>
            ) : null}
            <AppButton
              variant="secondary"
              title="직접 고르기"
              onPress={() => {
                close();
                manual();
              }}
            />
          </>
        ) : null}
        <AppButton
          variant="cancel"
          disabled={phase === 'saving'}
          title="취소"
          onPress={cancel}
        />
      </ScrollView>
    </Modal>
  );
}
const styles = StyleSheet.create({
  page: { backgroundColor: appColors.background },
  list: { padding: appSpacing.xxl, gap: appSpacing.lg },
});
