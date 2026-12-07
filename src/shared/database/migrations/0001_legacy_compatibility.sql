CREATE TABLE IF NOT EXISTS families (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(100) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DO $migration$
BEGIN
  IF to_regclass('public.users') IS NOT NULL THEN
    ALTER TABLE public.users ADD COLUMN IF NOT EXISTS family_id UUID;
    ALTER TABLE public.users ADD COLUMN IF NOT EXISTS status VARCHAR(20) NOT NULL DEFAULT 'active';
    ALTER TABLE public.users ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;

    UPDATE public.users SET family_id = gen_random_uuid() WHERE family_id IS NULL;
    UPDATE public.users SET created_at = NOW() WHERE created_at IS NULL;
    UPDATE public.users SET updated_at = NOW() WHERE updated_at IS NULL;

    INSERT INTO public.families (id, name)
    SELECT DISTINCT family_id, 'Núcleo Familiar'
    FROM public.users
    WHERE family_id IS NOT NULL
    ON CONFLICT (id) DO NOTHING;

    IF NOT EXISTS (
      SELECT 1
      FROM pg_constraint
      WHERE conrelid = 'public.users'::regclass
        AND confrelid = 'public.families'::regclass
        AND contype = 'f'
    ) THEN
      ALTER TABLE public.users
        ADD CONSTRAINT fk_users_family_id_families
        FOREIGN KEY (family_id) REFERENCES public.families(id) ON DELETE RESTRICT;
    END IF;

    ALTER TABLE public.users ALTER COLUMN family_id SET NOT NULL;
    ALTER TABLE public.users ALTER COLUMN created_at SET DEFAULT NOW();
    ALTER TABLE public.users ALTER COLUMN created_at SET NOT NULL;
    ALTER TABLE public.users ALTER COLUMN updated_at SET DEFAULT NOW();
    ALTER TABLE public.users ALTER COLUMN updated_at SET NOT NULL;
  END IF;

  IF to_regclass('public.categories') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'categories' AND column_name = 'family_id'
     ) THEN
    ALTER TABLE public.categories RENAME TO legacy_categories;
  END IF;

  IF to_regclass('public.transactions') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'transactions' AND column_name = 'family_id'
     ) THEN
    ALTER TABLE public.transactions RENAME TO legacy_transactions;
  END IF;

  IF to_regclass('public.credit_cards') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'credit_cards' AND column_name = 'family_id'
     ) THEN
    ALTER TABLE public.credit_cards RENAME TO legacy_credit_cards;
  END IF;

  IF to_regclass('public.goals') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'goals' AND column_name = 'family_id'
     ) THEN
    ALTER TABLE public.goals RENAME TO legacy_goals;
  END IF;

  IF to_regclass('public.investments') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'investments' AND column_name = 'family_id'
     ) THEN
    ALTER TABLE public.investments RENAME TO legacy_investments;
  END IF;

  IF to_regclass('public.refresh_tokens') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'refresh_tokens' AND column_name = 'token_hash'
     ) THEN
    ALTER TABLE public.refresh_tokens RENAME TO legacy_refresh_tokens;
  END IF;

  IF to_regclass('public.push_tokens') IS NOT NULL THEN
    ALTER TABLE public.push_tokens ADD COLUMN IF NOT EXISTS platform VARCHAR(20) NOT NULL DEFAULT 'unknown';
    ALTER TABLE public.push_tokens ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMPTZ;
  END IF;
END;
$migration$;
