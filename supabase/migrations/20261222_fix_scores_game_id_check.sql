-- ============================================================================
-- REFLEXA v2 Hotfix: Allow all 10 game IDs in public.scores CHECK constraint
-- Root cause: Legacy CHECK (game_id IN (...6 old games...)) rejected inserts
-- for signal-snap, color-clash, twin-lane (today's Daily Challenge!), and
-- echo-grid — causing rolled-back inserts (missing sequence IDs 124..131).
-- Run this once in Supabase Dashboard -> SQL Editor.
-- ============================================================================

-- 1. Drop ALL existing CHECK constraints on public.scores that reference game_id
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conname
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'scores'
      AND c.contype = 'c'
      AND pg_get_constraintdef(c.oid) ILIKE '%game_id%'
  LOOP
    EXECUTE format('ALTER TABLE public.scores DROP CONSTRAINT IF EXISTS %I', r.conname);
  END LOOP;
END $$;

-- 2. Re-add clean CHECK constraint covering all 10 games
ALTER TABLE public.scores
  ADD CONSTRAINT scores_game_id_check
  CHECK (game_id IN (
    'bottle-streak',
    'razor-gap',
    'perfect-stack',
    'pulse-lock',
    'blade-orbit',
    'overcharge-gauge',
    'signal-snap',
    'color-clash',
    'twin-lane',
    'echo-grid'
  ));

-- 3. Ensure mode CHECK constraint allows normal & daily
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'scores_mode_check'
  ) THEN
    ALTER TABLE public.scores
      ADD CONSTRAINT scores_mode_check
      CHECK (mode IN ('normal', 'daily'));
  END IF;
END $$;

-- 4. Also verify if any legacy CHECK constraint on score blocks up to 250000
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conname, pg_get_constraintdef(c.oid) AS def
    FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid
    JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public'
      AND t.relname = 'scores'
      AND c.contype = 'c'
      AND c.conname NOT IN ('scores_game_id_check', 'scores_mode_check')
      AND pg_get_constraintdef(c.oid) ILIKE '%score%'
  LOOP
    RAISE NOTICE 'Existing score constraint: % -> %', r.conname, r.def;
  END LOOP;
END $$;

-- 5. Confirm active constraints on public.scores
SELECT conname, pg_get_constraintdef(oid) AS definition
FROM pg_constraint
WHERE conrelid = 'public.scores'::regclass
  AND contype = 'c'
ORDER BY conname;
