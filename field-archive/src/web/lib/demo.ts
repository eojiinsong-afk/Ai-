/** 8단계: 시연 되돌리기 뒤 화면 정리 */
import { safeStorage } from './prefs';

const NOTICE = 'far.demo.notice';
export const DEMO_NOTICE_STOPPED = '분석을 안전하게 멈춘 뒤 시연 시작 상태로 되돌렸습니다';

/** 이 앱이 기억해 둔 화면 설정 (트레이·보기·필터) 열쇠들 — 'far.' 로 시작한다 */
/** 기기 설정(보기 모드·레이저·소리)은 시연 초기화에서도 그대로 둔다 */
const DEVICE_PREFS = new Set(['far.layout', 'far.laser', 'far.sound', 'far.bgm', 'far.scan.follow']);
export const screenPrefKeys = (keys: readonly string[]) => keys.filter((k) => k.startsWith('far.') && k !== NOTICE && !DEVICE_PREFS.has(k));

let reloading = false;

/** 트레이·화면 설정을 비우고 새로 고친다 (되돌린 창과 다른 창 모두) */
export function reloadAfterDemoReset(notice = '시연 시작 상태로 되돌렸습니다'): void {
  if (reloading) return;
  reloading = true;
  try {
    const s = safeStorage();
    if (s) {
      for (const k of screenPrefKeys(Array.from({ length: s.length }, (_, i) => s.key(i) ?? ''))) s.removeItem(k);
      sessionStorage.setItem(NOTICE, notice);
    }
  } catch {
    /* 못 지워도 새로 고침은 한다 */
  }
  const loc = (globalThis as { location?: { hash: string; reload(): void } }).location;
  if (loc) {
    loc.hash = '#/';
    loc.reload();
  }
}

/** 새로 고친 뒤 한 번 보여 줄 알림 */
export function takeDemoNotice(): string | null {
  try {
    const n = sessionStorage.getItem(NOTICE);
    if (n) sessionStorage.removeItem(NOTICE);
    return n;
  } catch {
    return null;
  }
}
