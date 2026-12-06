/**
 * 사진에 위치가 없는 이유 — 서버(사진 처리)와 화면(조사서·지도 NO GPS 칸)이 함께 쓴다. 다른 모듈을 불러오지 않는다.
 */
export type GpsNote = 'ok' | 'no_exif' | 'no_gps_tags' | 'gps_no_fix' | 'zero' | 'invalid';

export const GPS_NOTE_TEXT: Record<Exclude<GpsNote, 'ok'>, { short: string; long: string }> = {
  no_exif: {
    short: '카메라 정보 없음',
    long: '사진에 카메라 정보(EXIF)가 아예 없습니다. 카카오톡·메신저·SNS 로 주고받거나 캡처·편집 앱을 거치면 지워집니다. 카메라에서 바로 옮긴 원본을 놓아 주세요.',
  },
  no_gps_tags: {
    short: '위치 항목 없음',
    long: '카메라 정보는 있지만 위치 항목이 없습니다. GPS 가 없는 카메라(예: 리코 GR 은 휴대폰 앱 연동이 필요)이거나, 휴대폰 카메라 위치 접근이 꺼져 있었거나, 공유할 때 "위치 포함"을 끈 경우입니다.',
  },
  gps_no_fix: {
    short: '위치 못 잡음',
    long: '위치 칸은 있지만 좌표가 비어 있습니다. 찍을 때 GPS 신호를 못 잡았거나(실내·지하), GPS 가 없는 카메라가 빈칸만 남긴 경우입니다.',
  },
  zero: { short: '0,0 좌표', long: '좌표가 0,0 으로 적혀 있습니다. 위치를 못 잡은 기기가 남기는 값이라 위치 없음으로 봅니다.' },
  invalid: { short: '좌표 형식 오류', long: '위치 항목은 있지만 좌표를 읽을 수 없는 형식이거나 범위를 벗어났습니다.' },
};

/** 여러 사진의 이유를 한 줄로: "카메라 정보 없음 12장 · 위치 항목 없음 3장" */
export function summarizeGpsNotes(notes: ReadonlyArray<GpsNote | null | undefined>): string {
  const count = new Map<string, number>();
  for (const n of notes) {
    const key = n && n !== 'ok' ? GPS_NOTE_TEXT[n].short : '이유 모름(예전에 올린 사진)';
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k, n]) => `${k} ${n}장`)
    .join(' · ');
}
