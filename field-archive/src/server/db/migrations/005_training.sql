-- 12단계: AI 훈련 패널 (키워드 사전 · 금지어 · 규칙 · 고정 예시) + 문헌철 좌표 직접 입력

-- 분류별 표준 어휘 (category: program | 540.시장 | 540.현대 | common)
CREATE TABLE ai_vocab (
  id        INTEGER PRIMARY KEY,
  category  TEXT NOT NULL,
  grp       TEXT NOT NULL DEFAULT '',
  word      TEXT NOT NULL,
  position  INTEGER NOT NULL DEFAULT 0,
  UNIQUE (category, word)
);

-- 단독 키워드로 쓰지 않는 추상·범용 단어
CREATE TABLE ai_banned (word TEXT PRIMARY KEY);

-- 키워드 추출 규칙 (순서대로 지시문에 들어간다)
CREATE TABLE ai_rules (position INTEGER PRIMARY KEY, text TEXT NOT NULL);

-- 사람이 고친 도판을 모든 분석 지시문에 넣는 고정 예시 (Few-Shot)
CREATE TABLE ai_fewshot (
  photo_id   TEXT PRIMARY KEY REFERENCES archive_photos(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL
);

-- 처음 값을 넣었는지 등
CREATE TABLE ai_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

-- 문헌철 좌표 (사진에 GPS 가 없을 때 직접 입력 / 지도에서 찍기). WGS84 숫자
ALTER TABLE books ADD COLUMN geo_lat REAL;
ALTER TABLE books ADD COLUMN geo_lng REAL;
