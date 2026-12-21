-- Cadastro de máquinas (issue #32)
-- Pode rodar mais de uma vez sem erro (IF NOT EXISTS / CREATE OR REPLACE / DROP ... IF EXISTS).

CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA extensions;

-- Chave de comparação de nomes: sem maiúsculas, acentos e espaços repetidos.
-- "Torno  CNC" e "torno cnc" geram a mesma chave.
CREATE OR REPLACE FUNCTION public.machine_name_key(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT btrim(regexp_replace(lower(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(p, ''))), '\s+', ' ', 'g'))
$$;

-- Código do QR: 9 bytes aleatórios (72 bits) em base64 de URL = 12 caracteres.
CREATE OR REPLACE FUNCTION public.new_machine_token()
RETURNS text
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
  SELECT translate(encode(extensions.gen_random_bytes(9), 'base64'), '+/', '-_')
$$;

-- Cliente vinculado ao login do portal (allowed_features contém "client_id:<uuid>").
-- NULL para quem não é login de cliente.
CREATE OR REPLACE FUNCTION public.current_client_id()
RETURNS uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT substring(f FROM 11)::uuid
    FROM public.user_roles ur, unnest(ur.allowed_features) AS f
   WHERE ur.user_id = auth.uid()
     AND f LIKE 'client_id:%'
   LIMIT 1
$$;

CREATE TABLE IF NOT EXISTS public.machines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  client_id uuid NOT NULL REFERENCES public.clients(id) ON DELETE CASCADE,
  tag text NOT NULL CHECK (btrim(tag) <> ''),
  manufacturer text,
  model text,
  serial_number text,
  year integer CHECK (year IS NULL OR year BETWEEN 1900 AND 2100),
  sector text,
  criticality text CHECK (criticality IS NULL OR criticality IN ('A', 'B', 'C')),
  photo_path text,
  notes text,
  status text NOT NULL DEFAULT 'ativa' CHECK (status IN ('ativa', 'desativada')),
  needs_review boolean NOT NULL DEFAULT false,
  public_token text NOT NULL DEFAULT public.new_machine_token(),
  created_by uuid DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS machines_public_token_key ON public.machines (public_token);
CREATE UNIQUE INDEX IF NOT EXISTS machines_client_tag_key ON public.machines (client_id, public.machine_name_key(tag));
CREATE INDEX IF NOT EXISTS machines_company_id_idx ON public.machines (company_id);

-- A empresa da máquina é sempre a do cliente (impede máquina de um cliente em outra empresa).
CREATE OR REPLACE FUNCTION public.machines_before_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  SELECT c.company_id INTO NEW.company_id FROM public.clients c WHERE c.id = NEW.client_id;
  IF NEW.company_id IS NULL THEN
    RAISE EXCEPTION 'Cliente não encontrado para a máquina';
  END IF;
  NEW.tag := btrim(regexp_replace(NEW.tag, '\s+', ' ', 'g'));
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_machines_before_write ON public.machines;
CREATE TRIGGER trg_machines_before_write
  BEFORE INSERT OR UPDATE ON public.machines
  FOR EACH ROW EXECUTE FUNCTION public.machines_before_write();

ALTER TABLE public.machines ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Company members view machines" ON public.machines;
CREATE POLICY "Company members view machines" ON public.machines
  FOR SELECT TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id()
        AND (public.current_client_id() IS NULL OR client_id = public.current_client_id()))
  );

DROP POLICY IF EXISTS "Company staff insert machines" ON public.machines;
CREATE POLICY "Company staff insert machines" ON public.machines
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND public.current_client_id() IS NULL)
  );

DROP POLICY IF EXISTS "Company staff update machines" ON public.machines;
CREATE POLICY "Company staff update machines" ON public.machines
  FOR UPDATE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND public.current_client_id() IS NULL)
  )
  WITH CHECK (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND public.current_client_id() IS NULL)
  );

DROP POLICY IF EXISTS "Company admins delete machines" ON public.machines;
CREATE POLICY "Company admins delete machines" ON public.machines
  FOR DELETE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR public.has_role_in_company(auth.uid(), 'admin', company_id)
  );

-- OS ligada à máquina (opcional). O texto antigo em service_reports.machine continua guardado.
ALTER TABLE public.service_reports
  ADD COLUMN IF NOT EXISTS machine_id uuid REFERENCES public.machines(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS service_reports_machine_id_idx ON public.service_reports (machine_id);

-- A máquina da OS precisa ser do mesmo cliente da OS.
CREATE OR REPLACE FUNCTION public.service_reports_check_machine()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.machine_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.machines m WHERE m.id = NEW.machine_id AND m.client_id = NEW.client_id
  ) THEN
    RAISE EXCEPTION 'A máquina selecionada não pertence ao cliente da OS';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_service_reports_check_machine ON public.service_reports;
CREATE TRIGGER trg_service_reports_check_machine
  BEFORE INSERT OR UPDATE OF machine_id, client_id ON public.service_reports
  FOR EACH ROW EXECUTE FUNCTION public.service_reports_check_machine();

-- Gera um novo código de QR (invalida a etiqueta antiga). Respeita o RLS de quem chama.
CREATE OR REPLACE FUNCTION public.regenerate_machine_token(p_machine_id uuid)
RETURNS text
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_token text;
BEGIN
  UPDATE public.machines SET public_token = public.new_machine_token()
   WHERE id = p_machine_id
   RETURNING public_token INTO v_token;
  IF v_token IS NULL THEN
    RAISE EXCEPTION 'Máquina não encontrada ou sem permissão';
  END IF;
  RETURN v_token;
END;
$$;

-- Junta duas máquinas do mesmo cliente: as OS da origem passam para o destino e a origem é excluída.
-- Respeita o RLS de quem chama (a exclusão exige admin).
CREATE OR REPLACE FUNCTION public.merge_machines(p_source uuid, p_target uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_src public.machines;
  v_dst public.machines;
  v_moved integer;
BEGIN
  IF p_source = p_target THEN
    RAISE EXCEPTION 'Escolha duas máquinas diferentes';
  END IF;
  SELECT * INTO v_src FROM public.machines WHERE id = p_source;
  SELECT * INTO v_dst FROM public.machines WHERE id = p_target;
  IF v_src.id IS NULL OR v_dst.id IS NULL THEN
    RAISE EXCEPTION 'Máquina não encontrada ou sem permissão';
  END IF;
  IF v_src.client_id <> v_dst.client_id THEN
    RAISE EXCEPTION 'Só é possível juntar máquinas do mesmo cliente';
  END IF;

  UPDATE public.service_reports SET machine_id = p_target WHERE machine_id = p_source;
  GET DIAGNOSTICS v_moved = ROW_COUNT;

  DELETE FROM public.machines WHERE id = p_source;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Sem permissão para excluir a máquina de origem';
  END IF;
  RETURN v_moved;
END;
$$;

-- Página pública do QR: devolve só campos permitidos (sem valores, assinaturas ou contatos do cliente).
CREATE OR REPLACE FUNCTION public.get_public_machine(p_token text)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'machine', jsonb_build_object(
      'tag', m.tag,
      'manufacturer', m.manufacturer,
      'model', m.model,
      'serial_number', m.serial_number,
      'year', m.year,
      'sector', m.sector,
      'criticality', m.criticality,
      'status', m.status
    ),
    'client_name', c.name,
    -- Contato comercial do prestador (o mesmo que sai no cabeçalho das OS).
    'company', jsonb_build_object(
      'name', coalesce(nullif(btrim(p.company_name), ''), co.name),
      'phone', p.phone,
      'logo_url', p.logo_url
    ),
    'reports', coalesce((
      SELECT jsonb_agg(x ORDER BY x->>'date' DESC, x->>'order_number' DESC)
        FROM (
          SELECT jsonb_build_object(
            'order_number', r.order_number,
            'date', r.date,
            'type', r.type,
            'description', r.description,
            'summary', r.summary,
            'technician', split_part(btrim(coalesce(r.technician, '')), ' ', 1),
            'materials', coalesce((
              SELECT jsonb_agg(jsonb_build_object('name', i.name, 'quantity', mv.quantity, 'unit', i.unit) ORDER BY mv.created_at)
                FROM public.inventory_movements mv
                JOIN public.inventory_items i ON i.id = mv.item_id
               WHERE mv.activity_id = r.id AND mv.type = 'OUT'
            ), '[]'::jsonb),
            'requisitions', coalesce((
              SELECT jsonb_agg(jsonb_build_object('description', q.description, 'status', q.status) ORDER BY q.created_at)
                FROM public.requisitions q
               WHERE q.activity_id = r.id
            ), '[]'::jsonb)
          ) AS x
            FROM public.service_reports r
           WHERE r.machine_id = m.id
           ORDER BY r.date DESC
           LIMIT 200
        ) s
    ), '[]'::jsonb)
  )
  FROM public.machines m
  JOIN public.clients c ON c.id = m.client_id
  LEFT JOIN public.companies co ON co.id = m.company_id
  LEFT JOIN public.profiles p ON p.id = co.owner_user_id
  WHERE m.public_token = p_token
    AND length(p_token) >= 12
$$;

REVOKE ALL ON FUNCTION public.get_public_machine(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_public_machine(text) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.regenerate_machine_token(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.regenerate_machine_token(uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.merge_machines(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.merge_machines(uuid, uuid) TO authenticated;
REVOKE ALL ON FUNCTION public.current_client_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_client_id() TO authenticated;
-- Funções de gatilho não devem ser chamadas pela API.
REVOKE ALL ON FUNCTION public.machines_before_write() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.service_reports_check_machine() FROM PUBLIC, anon, authenticated;

-- Conversão das máquinas que hoje só existem como texto nas OS.
-- Agrupa por cliente + nome normalizado; usa a grafia da OS mais recente. Marcadas "a revisar".
INSERT INTO public.machines (company_id, client_id, tag, needs_review, created_by)
SELECT DISTINCT ON (r.client_id, public.machine_name_key(r.machine))
       c.company_id, r.client_id, btrim(regexp_replace(r.machine, '\s+', ' ', 'g')), true, NULL
  FROM public.service_reports r
  JOIN public.clients c ON c.id = r.client_id
 WHERE r.machine_id IS NULL
   AND public.machine_name_key(r.machine) <> ''
 ORDER BY r.client_id, public.machine_name_key(r.machine), r.date DESC, r.created_at DESC
ON CONFLICT (client_id, public.machine_name_key(tag)) DO NOTHING;

UPDATE public.service_reports r
   SET machine_id = m.id
  FROM public.machines m
 WHERE r.machine_id IS NULL
   AND m.client_id = r.client_id
   AND public.machine_name_key(m.tag) = public.machine_name_key(r.machine);
