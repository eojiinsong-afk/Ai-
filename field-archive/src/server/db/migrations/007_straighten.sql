-- 18단계: 자동 수직·수평 보정 — 적용한 각도, 자동으로 찾은 각도, 돌리기 전 사진(원본 복원용)
ALTER TABLE archive_photos ADD COLUMN straighten_deg REAL NOT NULL DEFAULT 0;
ALTER TABLE archive_photos ADD COLUMN auto_deg REAL NOT NULL DEFAULT 0;
ALTER TABLE archive_photos ADD COLUMN original_key TEXT;
