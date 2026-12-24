-- ديوان العشيرة الرقمي — سما الروسان | Neon (PostgreSQL)
-- الصقه كاملًا في Neon → SQL Editor ثم Run

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- عدّادات الأرقام المرجعية (SR-IMG-001 ، SR-VID-001 ...)
CREATE SEQUENCE IF NOT EXISTS sr_img_seq START 1;
CREATE SEQUENCE IF NOT EXISTS sr_vid_seq START 1;

CREATE TABLE IF NOT EXISTS archive_items (
  id           BIGSERIAL    PRIMARY KEY,
  ref_code     TEXT         NOT NULL UNIQUE,                 -- يُولَّد تلقائيًا بالمشغّل أدناه
  kind         TEXT         NOT NULL CHECK (kind IN ('IMG', 'VID')),
  topic        TEXT         NOT NULL,                        -- الموضوع
  era          TEXT         NOT NULL,                        -- الفترة
  title        TEXT         NOT NULL CHECK (char_length(title) BETWEEN 1 AND 300),
  item_date    TEXT         NOT NULL DEFAULT '' CHECK (char_length(item_date) <= 60),   -- التاريخ (سنة أو وصف)
  description  TEXT         NOT NULL DEFAULT '' CHECK (char_length(description) <= 4000),
  image_urls   TEXT[]       NOT NULL DEFAULT '{}',           -- روابط Cloudinary (صور فقط)
  youtube_id   TEXT         CHECK (youtube_id ~ '^[A-Za-z0-9_-]{11}$'),                 -- معرّف فيديو يوتيوب
  published_at TIMESTAMPTZ  NOT NULL DEFAULT now(),          -- تاريخ النشر تلقائيًا
  CONSTRAINT chk_media CHECK (
    (kind = 'IMG' AND cardinality(image_urls) BETWEEN 1 AND 20 AND youtube_id IS NULL) OR
    (kind = 'VID' AND youtube_id IS NOT NULL AND cardinality(image_urls) = 0)
  )
);

-- توليد الرقم المرجعي تلقائيًا (لا ترسله من التطبيق)
CREATE OR REPLACE FUNCTION set_ref_code() RETURNS trigger AS $$
DECLARE
  n BIGINT;
BEGIN
  IF NEW.kind = 'IMG' THEN
    n := nextval('sr_img_seq');
    NEW.ref_code := 'SR-IMG-' || CASE WHEN n < 1000 THEN lpad(n::text, 3, '0') ELSE n::text END;
  ELSE
    n := nextval('sr_vid_seq');
    NEW.ref_code := 'SR-VID-' || CASE WHEN n < 1000 THEN lpad(n::text, 3, '0') ELSE n::text END;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_set_ref_code ON archive_items;
CREATE TRIGGER trg_set_ref_code
  BEFORE INSERT ON archive_items
  FOR EACH ROW EXECUTE FUNCTION set_ref_code();

-- فهارس الترتيب والفلترة والبحث
CREATE INDEX IF NOT EXISTS idx_archive_published ON archive_items (published_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_archive_kind      ON archive_items (kind);
CREATE INDEX IF NOT EXISTS idx_archive_topic     ON archive_items (topic);
CREATE INDEX IF NOT EXISTS idx_archive_era       ON archive_items (era);
-- بحث جزئي في العنوان + الوصف + الرقم المرجعي (يطابق التعبير المستخدم في الخادم تمامًا)
CREATE INDEX IF NOT EXISTS idx_archive_search_trgm ON archive_items
  USING gin ((title || ' ' || coalesce(description, '') || ' ' || ref_code) gin_trgm_ops);
