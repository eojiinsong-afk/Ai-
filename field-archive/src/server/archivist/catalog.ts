/**
 * 9단계 ARCHIVIST — 문헌철 통합 분석에 쓰는 순수 계산 (시험하기 쉽게 따로 둔다).
 *  · 분류명 다듬기 (2~8글자 한글, 같으면 기존 분류 재사용, 없으면 새 분류)
 *  · 청구기호 발급  540.[분류]-[YYMM]-[일련번호]
 *  · 지시문 만들기 (기존 분류 목록 + 최근 교정 내역을 참고 예시로)
 *  · 답 읽기 (빈칸은 빈칸 그대로, 추측 금지)
 */

/** 한국십진분류법(KDC) 540 = 기술과학 › 건축공학. 서고의 모든 문헌철이 건축 답사라 앞자리는 늘 같고, 그 뒤의 분류명이 프로그램이다 */
export const CLASS_PREFIX = '540';

/** 분류명 뒤에 붙어도 뜻이 같은 말 ("시장건축" = "시장") */
const GENERIC_TAIL = /(건축물|건축|건물)$/;
/** 분류명 최대 글자 수 (복합문화공간 · 생활체육센터 · 버스터미널 …) */
export const CLASS_MAX = 8;

/**
 * 17단계: 분류명 다듬기 — 범위를 넓혀 새 분류를 만들 수 있게.
 *  · 여러 개를 나열하면("복합문화공간, 시장") 첫째 것이 대표
 *  · 한글 2~8글자. 기존 분류와 같으면 그대로, "○○건축"처럼 뒤에 붙은 말만 다르면 기존 것을 쓴다
 *  · 기존 분류에 없으면 새 분류 (앞 글자가 같다고 억지로 합치지 않는다: 시장 ≠ 시장골목)
 */
export function normalizeClassName(raw: string, existing: readonly string[] = [], programs: readonly string[] = []): string {
  const parts = (raw ?? '')
    .replace(/^\s*540\.?/, '')
    .split(/[,，、·/|+&]|\s(?:및|와|과|겸)\s/)
    .map((p) => p.replace(/[^가-힣]/g, ''))
    .filter((p) => p.length >= 2);
  const hangul = parts[0];
  if (!hangul) return '기타';
  if (existing.includes(hangul)) return hangul;
  const program = programs.map((p) => p.replace(/[^가-힣]/g, '')).find((p) => p === hangul);
  if (program) return program;
  const stem = hangul.replace(GENERIC_TAIL, '');
  if (stem.length >= 2 && stem !== hangul) {
    if (existing.includes(stem) || programs.some((p) => p.replace(/[^가-힣]/g, '') === stem)) return stem;
    return stem.slice(0, CLASS_MAX);
  }
  if (hangul.length <= CLASS_MAX) return hangul;
  // 너무 길면 그 안에 든 가장 긴 프로그램 이름 → 없으면 앞 8글자
  const inside = programs.map((p) => p.replace(/[^가-힣]/g, '')).filter((p) => p.length >= 2 && hangul.includes(p)).sort((a, b) => b.length - a.length)[0];
  return inside ?? hangul.slice(0, CLASS_MAX);
}

/** 'YYYY.MM' → 'YYMM' (없으면 오늘) */
export function yymmOf(visitYm: string | null | undefined, now = new Date()): string {
  const m = /^(\d{4})\.(\d{2})$/.exec(visitYm ?? '');
  if (m) return `${m[1]!.slice(2)}${m[2]}`;
  return `${String(now.getFullYear()).slice(2)}${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** 청구기호: 같은 분류·같은 연월 안에서 다음 일련번호 */
export function issueCallNumber(className: string, yymm: string, taken: readonly (string | null)[]): string {
  const head = `${CLASS_PREFIX}.${className}-${yymm}-`;
  let max = 0;
  for (const t of taken) {
    if (!t?.startsWith(head)) continue;
    const n = Number(t.slice(head.length));
    if (Number.isFinite(n)) max = Math.max(max, n);
  }
  return `${head}${String(max + 1).padStart(2, '0')}`;
}

export interface PlateInput {
  index: number;
  filename: string;
  title: string;
  tags: string[];
}

export interface Correction {
  bookTitle: string;
  before: string;
  after: string;
}

export interface DossierPromptInput {
  title: string;
  visitYm: string | null;
  region: string | null;
  gps: string | null;
  memo: string;
  hasAudio: boolean;
  plates: PlateInput[];
  classes: string[];
  corrections: Correction[];
  /** AI 훈련 패널의 규칙·금지어·어휘 사전·고정 예시 (지시문 뒤에 붙는다) */
  training?: string;
}

export const DOSSIER_SCHEMA = {
  type: 'object',
  properties: {
    className: { type: 'string', description: '문헌철 전체를 대표하는 건축 프로그램 하나의 한국어 이름, 2~8글자 (예: 시장, 복합문화공간, 수영장, 공원, 지하철역). 나열 금지' },
    title: { type: 'string', description: '문헌명(대상지 이름)' },
    location: { type: 'string', description: '소재지 (메모·음성에 언급된 경우만)' },
    structure: { type: 'string', description: '구조·물성' },
    circulation: { type: 'string', description: '공간·동선' },
    alteration: { type: 'string', description: '변형·사용흔적' },
    details: { type: 'array', items: { type: 'string' }, description: '채집 디테일 목록 (짧은 명사구)' },
    abstract: { type: 'array', items: { type: 'string' }, description: '정확히 3줄: 1) 대상·성격 2) 물성·변형 3) 채집 요소' },
    transcript: { type: 'string', description: '음성 원문 받아쓰기 (음성이 없으면 빈 글자)' },
    spokenPlace: { type: 'string', description: '메모·음성에서 답사자가 말한 주소나 장소 이름을 들은 그대로 (지도 검색어로 쓴다, 없으면 빈 글자)' },
    plates: {
      type: 'array',
      items: {
        type: 'object',
        properties: { index: { type: 'integer' }, caption: { type: 'string' }, details: { type: 'array', items: { type: 'string' } } },
        required: ['index', 'caption', 'details'],
      },
    },
  },
  required: ['className', 'title', 'location', 'structure', 'circulation', 'alteration', 'details', 'abstract', 'transcript', 'spokenPlace', 'plates'],
} as const;

export function buildDossierPrompt(i: DossierPromptInput): { system: string; user: string } {
  const system = [
    '당신은 한국 도서관의 건축 문헌 사서입니다. 건축 답사 사진 묶음(문헌철)과 답사자의 메모·음성을 읽고 서지 카드를 만듭니다.',
    '규칙:',
    '- 모든 글은 한국어. 짧고 건조한 서지 문체(명사형 종결, 예: "1층 셔터 개조 흔적").',
    '- 메모·음성·사진에서 확인되지 않는 내용은 추측하지 말고 빈 글자("")나 빈 목록으로 둔다.',
    '- className 은 문헌철 전체를 대표하는 건축 프로그램 하나를 한국어 2~8글자로(예: 시장, 복합문화공간, 수영장, 공원, 지하철역, 공공청사). 청구기호 540.[프로그램]-YYMM-01 에 쓰인다. 기존 분류와 같은 유형이면 기존 분류명을 그대로 쓰고, 맞는 것이 없으면 새 분류를 만든다. 여러 개를 쉼표로 나열하지 말고 가장 대표적인 하나만.',
    '- abstract 는 정확히 3줄: ① 대상·성격 ② 물성·변형 ③ 채집 요소.',
    '- plates: 사진마다 하나. 메모·음성에 나온 디테일(예: "철파이프로 용접한 난간", "1층 셔터 개조")은 사전 단어보다 먼저, 가장 어울리는 사진의 caption·details 에 그대로 쓴다. caption 은 20자 안팎 한 줄, details 는 건축 프로그램 + 재료·구조·공간·변형 흔적을 조합한 구체적 키워드 2~4개.',
    '- spokenPlace: 메모·음성에 주소(예: 도로명·번지·동 이름)나 장소 이름이 나오면 들은 그대로 한 줄로. 사진 위치 정보에서 가져오지 말 것. 없으면 "".',
    '- JSON 하나만 답한다.',
    ...(i.training ? ['', i.training] : []),
  ].join('\n');
  const lines: string[] = [];
  lines.push(`[문헌철] ${i.title}${i.visitYm ? ` / 답사 ${i.visitYm}` : ''}`);
  if (i.region || i.gps) lines.push(`[사진 위치 정보] ${[i.region, i.gps].filter(Boolean).join(' · ')}`);
  lines.push(`[기존 분류] ${i.classes.length ? i.classes.map((c) => `540.${c}`).join(', ') : '(아직 없음)'}`);
  lines.push(`[메모] ${i.memo.trim() || '(없음)'}`);
  lines.push(i.hasAudio ? '[음성] 함께 보낸 음성 메모를 받아써서 transcript 에 넣고 내용에 반영하세요.' : '[음성] 없음 → transcript 는 ""');
  lines.push('[도판 목록] (사진 순서 = index)');
  for (const p of i.plates) lines.push(`  ${p.index}. ${p.filename}${p.title ? ` — ${p.title}` : ''}${p.tags.length ? ` [${p.tags.slice(0, 5).join(', ')}]` : ''}`);
  if (i.corrections.length) {
    lines.push('[사용자 교정 예시 — 이 사용자는 캡션·채집 요소를 이렇게 고쳤습니다. 같은 문체와 단어 선택을 따르세요]');
    for (const c of i.corrections) lines.push(`  · (${c.bookTitle}) "${c.before}" → "${c.after}"`);
  }
  lines.push('');
  lines.push(`답 양식(JSON Schema): ${JSON.stringify(DOSSIER_SCHEMA)}`);
  return { system, user: lines.join('\n') };
}

export interface DossierAnswer {
  className: string;
  title: string;
  location: string;
  structure: string;
  circulation: string;
  alteration: string;
  details: string[];
  abstract: string[];
  transcript: string;
  /** 메모·음성에서 말한 주소·장소 (지도 검색어) */
  spokenPlace: string;
  plates: Array<{ index: number; caption: string; details: string[] }>;
}

const str = (v: unknown, max = 400) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const strs = (v: unknown, n: number, max = 40) =>
  Array.isArray(v)
    ? [...new Set(v.map((x) => str(x, max)).filter(Boolean))].slice(0, n)
    : [];

/** AI 답을 읽어 모양을 맞춘다. 사진 번호가 범위를 벗어나면 버린다 */
export function parseDossier(text: string, plateCount: number): DossierAnswer {
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(text) as Record<string, unknown>;
  } catch {
    const m = /\{[\s\S]*\}/.exec(text);
    if (!m) throw new Error('통합 분석 답이 JSON 이 아닙니다');
    j = JSON.parse(m[0]) as Record<string, unknown>;
  }
  const abstract = strs(j.abstract, 3, 160);
  const seen = new Set<number>();
  const plates = (Array.isArray(j.plates) ? j.plates : [])
    .map((p) => p as Record<string, unknown>)
    .map((p) => ({ index: Number(p.index), caption: str(p.caption, 60), details: strs(p.details, 4) }))
    .filter((p) => Number.isInteger(p.index) && p.index >= 1 && p.index <= plateCount && !seen.has(p.index) && seen.add(p.index));
  return {
    className: str(j.className, 20),
    title: str(j.title, 80),
    location: str(j.location, 120),
    structure: str(j.structure),
    circulation: str(j.circulation),
    alteration: str(j.alteration),
    details: strs(j.details, 12),
    abstract,
    transcript: str(j.transcript, 4000),
    spokenPlace: str(j.spokenPlace, 120),
    plates,
  };
}
