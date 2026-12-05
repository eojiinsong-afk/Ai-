-- 1-6단계: 작품-캡션 짝짓기
-- 손으로 지정한 짝인지 표시 (1 = 손으로 지정, 자동 계산이 덮어쓰지 않음)
ALTER TABLE archive_photos ADD COLUMN pairing_manual INTEGER NOT NULL DEFAULT 0;

-- 캡션 사진이 지워지면, 그 캡션을 손으로 지정해 둔 사진도 다시 자동 계산을 따르게 한다
CREATE TRIGGER photos_bd_pairing BEFORE DELETE ON archive_photos BEGIN
  UPDATE archive_photos SET pairing_manual = 0 WHERE paired_caption_photo_id = OLD.id;
END;

CREATE INDEX IF NOT EXISTS idx_photos_status_seq ON archive_photos (analysis_status, seq);
