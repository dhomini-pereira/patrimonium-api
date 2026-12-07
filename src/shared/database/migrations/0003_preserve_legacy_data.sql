INSERT INTO public.family_preferences (family_id)
SELECT id FROM public.families
ON CONFLICT (family_id) DO NOTHING;

INSERT INTO public.balance_state (family_id)
SELECT id FROM public.families
ON CONFLICT (family_id) DO NOTHING;

DO $migration$
BEGIN
  IF to_regclass('public.legacy_categories') IS NOT NULL THEN
    INSERT INTO public.categories (id, family_id, name, kind, icon, sort_order, created_at)
    SELECT c.id, u.family_id, c.name, c.type, c.icon, 0, COALESCE(c.created_at, NOW())
    FROM public.legacy_categories AS c
    JOIN public.users AS u ON u.id = c.user_id
    WHERE c.type IN ('income', 'expense')
    ON CONFLICT DO NOTHING;
  END IF;
END;
$migration$;
