-- 2단계: 손으로 고친 사진 표시 (다시 분석하기 전에 "직접 고친 내용이 바뀝니다" 확인용)
ALTER TABLE archive_photos ADD COLUMN edited INTEGER NOT NULL DEFAULT 0;
