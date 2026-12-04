-- 답사 서재 저장 칸 설계도 v1

CREATE TABLE books (
  id                    TEXT PRIMARY KEY,
  title                 TEXT NOT NULL,                 -- 장소명 또는 전시명
  visit_ym              TEXT,                          -- 'YYYY.MM'
  category              TEXT NOT NULL CHECK (category IN ('건축', '전시')),
  cover_photo_id        TEXT,                          -- 비어 있으면 첫 사진을 표지로
  description           TEXT NOT NULL DEFAULT '',
  location_address_json TEXT,
  created_at            TEXT NOT NULL,
  updated_at            TEXT NOT NULL
);

CREATE TABLE archive_photos (
  seq                     INTEGER PRIMARY KEY,         -- 내부 순번 (전체 글자 검색 색인과 연결)
  id                      TEXT NOT NULL UNIQUE,
  book_id                 TEXT NOT NULL REFERENCES books(id) ON DELETE CASCADE,
  filename                TEXT NOT NULL,
  object_key              TEXT NOT NULL,               -- data 폴더 기준 저장본 경로
  mime                    TEXT NOT NULL,
  fingerprint             TEXT NOT NULL UNIQUE,        -- 같은 사진 두 번 올리기 방지
  width                   INTEGER NOT NULL,
  height                  INTEGER NOT NULL,
  original_bytes          INTEGER NOT NULL,
  output_bytes            INTEGER NOT NULL,
  captured_at             TEXT,                        -- 현지 촬영 시각 (정렬·작품-캡션 연결용)
  metadata_json           TEXT NOT NULL DEFAULT '{}',
  warnings_json           TEXT NOT NULL DEFAULT '[]',
  location_address_json   TEXT,
  dominant_colors_json    TEXT NOT NULL DEFAULT '[]',
  domain                  TEXT CHECK (domain IN ('건축', '전시')),
  title                   TEXT NOT NULL DEFAULT '',
  tags_json               TEXT NOT NULL DEFAULT '[]',
  extra_tags_json         TEXT NOT NULL DEFAULT '[]',
  description             TEXT NOT NULL DEFAULT '',
  ocr_text                TEXT NOT NULL DEFAULT '',
  paired_caption_photo_id TEXT REFERENCES archive_photos(id) ON DELETE SET NULL,
  analysis_status         TEXT NOT NULL DEFAULT 'pending'
                          CHECK (analysis_status IN ('pending', 'processing', 'done', 'failed')),
  analysis_error          TEXT,
  analysis_started_at     TEXT,
  created_at              TEXT NOT NULL,
  updated_at              TEXT NOT NULL
);

CREATE INDEX archive_photos_book ON archive_photos(book_id, captured_at);
CREATE INDEX archive_photos_status ON archive_photos(analysis_status);
CREATE INDEX archive_photos_captured ON archive_photos(captured_at);

-- 태그 겹쳐 찾기용 색인 (tags_json · extra_tags_json 에서 자동으로 채워짐)
CREATE TABLE photo_tags (
  photo_id TEXT NOT NULL REFERENCES archive_photos(id) ON DELETE CASCADE,
  tag      TEXT NOT NULL,
  kind     TEXT NOT NULL CHECK (kind IN ('standard', 'extra')),
  PRIMARY KEY (photo_id, tag)
);
CREATE INDEX photo_tags_tag ON photo_tags(tag, photo_id);

-- 전체 글자 검색 색인 (3글자 조각 방식: '콘크리트'로 '노출콘크리트'를 찾음)
CREATE VIRTUAL TABLE photos_fts USING fts5(
  title, description, ocr_text, tags, extra_tags, book_title,
  tokenize = 'trigram'
);

-- ── 자동 동기화: 사진이 바뀌면 태그 색인과 글자 색인을 함께 고친다 ──

CREATE TRIGGER archive_photos_ai AFTER INSERT ON archive_photos BEGIN
  INSERT OR IGNORE INTO photo_tags (photo_id, tag, kind)
    SELECT NEW.id, value, 'standard' FROM json_each(NEW.tags_json) WHERE trim(value) <> '';
  INSERT OR IGNORE INTO photo_tags (photo_id, tag, kind)
    SELECT NEW.id, value, 'extra' FROM json_each(NEW.extra_tags_json) WHERE trim(value) <> '';
  INSERT INTO photos_fts (rowid, title, description, ocr_text, tags, extra_tags, book_title)
    VALUES (NEW.seq, NEW.title, NEW.description, NEW.ocr_text,
            (SELECT group_concat(value, ' ') FROM json_each(NEW.tags_json)),
            (SELECT group_concat(value, ' ') FROM json_each(NEW.extra_tags_json)),
            (SELECT title FROM books WHERE id = NEW.book_id));
END;

CREATE TRIGGER archive_photos_au AFTER UPDATE OF title, description, ocr_text, tags_json, extra_tags_json, book_id
ON archive_photos BEGIN
  DELETE FROM photo_tags WHERE photo_id = NEW.id;
  INSERT OR IGNORE INTO photo_tags (photo_id, tag, kind)
    SELECT NEW.id, value, 'standard' FROM json_each(NEW.tags_json) WHERE trim(value) <> '';
  INSERT OR IGNORE INTO photo_tags (photo_id, tag, kind)
    SELECT NEW.id, value, 'extra' FROM json_each(NEW.extra_tags_json) WHERE trim(value) <> '';
  DELETE FROM photos_fts WHERE rowid = NEW.seq;
  INSERT INTO photos_fts (rowid, title, description, ocr_text, tags, extra_tags, book_title)
    VALUES (NEW.seq, NEW.title, NEW.description, NEW.ocr_text,
            (SELECT group_concat(value, ' ') FROM json_each(NEW.tags_json)),
            (SELECT group_concat(value, ' ') FROM json_each(NEW.extra_tags_json)),
            (SELECT title FROM books WHERE id = NEW.book_id));
END;

CREATE TRIGGER archive_photos_ad AFTER DELETE ON archive_photos BEGIN
  DELETE FROM photos_fts WHERE rowid = OLD.seq;
  UPDATE books SET cover_photo_id = NULL WHERE cover_photo_id = OLD.id;
END;

-- 책 이름이 바뀌면 그 책 사진들의 검색 색인도 고친다
CREATE TRIGGER books_au_title AFTER UPDATE OF title ON books BEGIN
  UPDATE photos_fts SET book_title = NEW.title
    WHERE rowid IN (SELECT seq FROM archive_photos WHERE book_id = NEW.id);
END;
