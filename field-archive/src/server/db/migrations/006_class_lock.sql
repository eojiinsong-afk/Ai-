-- 17단계: 사용자가 직접 고른 분류는 다시 통합 분석해도 바꾸지 않는다
ALTER TABLE books ADD COLUMN class_locked INTEGER NOT NULL DEFAULT 0;
