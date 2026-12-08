-- 9단계: ARCHIVIST 문헌 서고 — 청구기호·서지 초록·메모/음성·도판 캡션·분류 색인·교정 내역
ALTER TABLE books ADD COLUMN call_number TEXT;
ALTER TABLE books ADD COLUMN class_name TEXT;
ALTER TABLE books ADD COLUMN dossier_json TEXT;
ALTER TABLE books ADD COLUMN dossier_status TEXT NOT NULL DEFAULT 'none';
ALTER TABLE books ADD COLUMN dossier_error TEXT;
ALTER TABLE books ADD COLUMN memo_text TEXT NOT NULL DEFAULT '';
ALTER TABLE books ADD COLUMN audio_key TEXT;
CREATE INDEX IF NOT EXISTS books_call_number ON books(call_number);

ALTER TABLE archive_photos ADD COLUMN plate_caption TEXT NOT NULL DEFAULT '';
ALTER TABLE archive_photos ADD COLUMN detail_tags_json TEXT NOT NULL DEFAULT '[]';
-- 1 = 사람이 캡션·채집 칩을 고쳤음 (다시 분석해도 덮어쓰지 않음)
ALTER TABLE archive_photos ADD COLUMN plate_edited INTEGER NOT NULL DEFAULT 0;

-- 서고 분류 색인 (540.시장, 540.현대 …)
CREATE TABLE catalog_classes (
  name          TEXT PRIMARY KEY,
  created_at    TEXT NOT NULL,
  first_book_id TEXT
);

-- 사용자가 고친 도판 캡션·채집 칩 (다음 분석 때 참고 예시로 넣는다)
CREATE TABLE plate_corrections (
  id            INTEGER PRIMARY KEY,
  photo_id      TEXT,
  book_title    TEXT NOT NULL DEFAULT '',
  before_text   TEXT NOT NULL DEFAULT '',
  after_text    TEXT NOT NULL DEFAULT '',
  created_at    TEXT NOT NULL
);
