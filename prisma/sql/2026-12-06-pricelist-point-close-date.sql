-- ⏰ שעת סגירה לפי נקודה (ריק = כמו המכירה). תוספת בלבד.
ALTER TABLE "PricelistPoint" ADD COLUMN IF NOT EXISTS "closeDate" TIMESTAMP(3);
