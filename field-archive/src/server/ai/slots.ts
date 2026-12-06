/**
 * 칸 나눠 답하기 — AI 는 단어장 전체에서 태그를 한꺼번에 고르지 않고,
 * 기준별로 짧은 칸(객관식·단답)에만 답한다. 최종 태그는 코드가 조립하고 모순을 걸러 낸다.
 *
 *  건축 사진                         전시 사진
 *   setting   실내|실외|반외부 1개     shot_type  작품|작품캡션|전시서문·월텍스트|기타 기록|전시공간 1개
 *   program   공간 이름 1개 (자유)      medium     매체·기록 형식 0~2개
 *   materials 주재료 0~2개             themes     형식·주제 키워드 0~2개
 *   elements  구조·빛 0~2개
 *
 * 작은 모델이 긴 단어 목록 앞쪽 단어(파사드·외관…)를 관성으로 채우던 문제를 막는다:
 * 칸마다 고를 수 있는 단어가 그 기준의 몇 개뿐이고, 개수도 칸마다 0~2개로 작다.
 */
import { cleanWord, type Domain, USER_GROUP, type Vocabulary } from '../vocab/vocabulary';

export const SETTINGS = ['실내', '실외', '반외부'] as const;
export type Setting = (typeof SETTINGS)[number];

export const SHOT_TYPES = ['작품', '작품캡션', '전시서문·월텍스트', '기타 기록', '전시공간'] as const;
export type ShotType = (typeof SHOT_TYPES)[number];

/** 칸마다 최대 개수 */
export const SLOT_MAX = 2;

/** 칸 → 단어장 묶음 (그 분야의 '사용자 추가' 단어는 모든 칸에서 고를 수 있다) */
export const SLOT_GROUPS = {
  program: { domain: '건축', groups: ['공간·유형'] },
  materials: { domain: '건축', groups: ['재료·마감'] },
  elements: { domain: '건축', groups: ['구조·디테일', '빛·분위기'] },
  medium: { domain: '전시', groups: ['작품·전시 매체', '텍스트·기록 유형'] },
  themes: { domain: '전시', groups: ['형식·시각 특성', '주제·맥락'] },
} as const satisfies Record<string, { domain: Domain; groups: readonly string[] }>;
export type SlotName = keyof typeof SLOT_GROUPS;

/** 촬영 대상(shot_type)이 정해 주는 태그 — medium 칸에서는 고르지 않는다 */
const SHOT_TAG: Partial<Record<ShotType, string>> = { 작품캡션: '작품캡션', '전시서문·월텍스트': '전시서문·월텍스트' };

/** 실내 사진에 붙을 수 없는 태그 */
export const OUTDOOR_ONLY = ['파사드', '외관', '가로경관', '광장', '옥상', '외부계단'];
/** 실외 사진에 붙을 수 없는 태그 */
export const INDOOR_ONLY = ['천장구조', '아트리움', '로비', '복도', '계단실', '천창', '간접조명', '석고보드', '창가'];

/**
 * 단어 목록을 사진마다 다른 자리에서 시작하게 돌린다.
 * 작은 모델은 목록 맨 앞 단어(예전엔 늘 '노출콘크리트')를 관성으로 고르기 쉽다 → 맨 앞을 사진마다 바꾼다.
 * seed 가 같으면 결과도 같다 (같은 사진은 같은 지시문).
 */
export function rotateWords<T>(words: readonly T[], seed: number | undefined): T[] {
  if (!seed || words.length < 2) return [...words];
  const k = Math.abs(Math.trunc(seed)) % words.length;
  return [...words.slice(k), ...words.slice(0, k)];
}

/** 노출콘크리트는 거푸집 자국 같은 분명한 근거가 있을 때만 (회색 페인트·미장·석고와 헷갈리기 쉽다) */
export const EXPOSED_CONCRETE = '노출콘크리트';
export const CONCRETE_EVIDENCE = /거푸집|폼\s*타이|타이\s*홀|송판|타설|콜드\s*조인트|form\s*-?\s*tie|formwork|board[-\s]?marked/i;

/** 칸에서 고를 수 있는 단어 (단어장 묶음 이름을 바꿨다면 그 분야 전체). seed 가 있으면 순서를 돌린다 */
export function slotWords(vocab: Vocabulary, slot: SlotName, seed?: number): string[] {
  const { domain, groups } = SLOT_GROUPS[slot];
  const all = vocab.data.domains[domain] ?? {};
  const found = groups.filter((g) => g in all);
  const words = found.length ? [...found.flatMap((g) => all[g] ?? []), ...(all[USER_GROUP] ?? [])] : vocab.tagsOf(domain);
  const shotTags = Object.values(SHOT_TAG);
  return rotateWords([...new Set(words)].filter((w) => !shotTags.includes(w)), seed);
}

export interface SlotAnswer {
  setting: string;
  program: string;
  /** 재료를 고른 근거 (보이는 질감·이음매·자국). 이 칸을 답했는데 비어 있으면 재료 태그를 붙이지 않는다 */
  material_evidence?: string;
  materials: string[];
  elements: string[];
  shot_type: string;
  medium: string[];
  themes: string[];
  /** 예전 양식(태그를 한꺼번에 고르던 답)도 받아 준다 */
  standard_tags: string[];
  extra_tags: string[];
  domain: string;
}

/** 단답 칸의 "없음·모름" 같은 답 → 빈칸 */
const NONE = /^(없음|모름|알\s*수\s*없음|불명|해당\s*없음|기타|n\/?a|none|unknown|-)$/i;
const pick = (list: string[], max = SLOT_MAX) => list.map((w) => cleanWord(String(w))).filter((w) => w && !NONE.test(w)).slice(0, max);

export interface AssembledTags {
  standard: string[];
  extra: string[];
  /** 모순 규칙으로 뺀 태그 (시험·문제 확인용) */
  removed: string[];
  domain: Domain | null;
}

/**
 * 칸 답을 최종 태그로 조립한다.
 *  1. 칸마다 앞에서 2개까지만 (공간 이름은 1개)
 *  2. 단어장에 있으면(동의어 포함) 표준 태그, 없으면 보조 태그
 *  3. 실내·실외와 맞지 않는 태그, 촬영 대상과 맞지 않는 태그는 뺀다
 *  4. 재료 근거 칸이 비어 있으면 재료는 빼고, 노출콘크리트는 거푸집 자국 같은 근거가 적혀 있을 때만 남긴다
 *  태그가 0개여도 괜찮다 — 억지로 채우지 않는다.
 */
export function assembleTags(a: SlotAnswer, vocab: Vocabulary, bookDomain: Domain): AssembledTags {
  const setting = (SETTINGS as readonly string[]).includes(a.setting.trim()) ? (a.setting.trim() as Setting) : null;
  const shot = (SHOT_TYPES as readonly string[]).includes(a.shot_type.trim()) ? (a.shot_type.trim() as ShotType) : null;

  // 근거 칸을 답한 경우에만 근거 규칙을 쓴다 (예전 양식의 답은 그대로)
  const evidence = typeof a.material_evidence === 'string' ? a.material_evidence.trim() : null;
  const materials = evidence === '' || (evidence !== null && NONE.test(evidence)) ? [] : a.materials;

  const candidates: string[] = [];
  if (bookDomain === '건축' || setting || a.program || materials.length || a.elements.length) {
    candidates.push(...pick([a.program], 1), ...pick(materials), ...pick(a.elements));
  }
  if (shot) {
    const shotTag = SHOT_TAG[shot];
    if (shotTag) candidates.push(shotTag);
    // 캡션 사진에는 작품의 매체가 보이지 않는다 → 매체 칸은 쓰지 않는다
    if (shot !== '작품캡션') candidates.push(...pick(a.medium));
    candidates.push(...pick(a.themes));
  }
  candidates.push(...a.standard_tags);

  const split = vocab.splitTags(candidates, a.extra_tags);
  const blocked = new Set<string>(setting === '실내' ? OUTDOOR_ONLY : setting === '실외' ? INDOOR_ONLY : []);
  // 작품 사진이라면 캡션·서문 태그는 모순
  if (shot === '작품' || shot === '전시공간') for (const t of Object.values(SHOT_TAG)) blocked.add(t);
  if (evidence !== null && !CONCRETE_EVIDENCE.test(evidence)) blocked.add(EXPOSED_CONCRETE);
  const removed = [...a.materials.filter((m) => !materials.includes(m)).map((m) => cleanWord(String(m))), ...split.standard.filter((t) => blocked.has(t))];

  let domain: Domain | null = null;
  if (a.domain === '건축' || a.domain === '전시') domain = a.domain;
  else if (shot) domain = shot === '전시공간' ? '건축' : '전시';
  else if (setting) domain = '건축';

  return { standard: split.standard.filter((t) => !blocked.has(t)), extra: split.extra, removed, domain };
}
