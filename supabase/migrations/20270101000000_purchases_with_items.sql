-- =============================================================================
-- Compras com itens.
--
-- * A requisição passa a ter peças, máquina, OS, fornecedor, valor, comprador e
--   datas. Só muda de etapa pelas funções deste arquivo, que registram quem fez.
-- * Estoque mínimo gera requisição sozinho, sem duplicar se já houver uma em
--   andamento. Receber a compra dá entrada no estoque.
-- * O técnico pede a peça pela OS e acompanha o andamento, sem ver valores.
-- * "Trocas futuras" continua no relatório, mas não cria mais requisição.
-- * Apagar a OS não apaga mais a compra.
-- * O custo do estoque deixa de ser entregue ao técnico de campo também no banco.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Requisição
-- -----------------------------------------------------------------------------
DROP TRIGGER IF EXISTS trg_sync_requisition_from_os ON public.service_reports;
DROP FUNCTION IF EXISTS public.sync_requisition_from_os();

ALTER TABLE public.requisitions DROP CONSTRAINT IF EXISTS requisitions_activity_id_key;
ALTER TABLE public.requisitions DROP CONSTRAINT IF EXISTS requisitions_activity_id_fkey;
ALTER TABLE public.requisitions ADD CONSTRAINT requisitions_activity_id_fkey
  FOREIGN KEY (activity_id) REFERENCES public.service_reports(id) ON DELETE SET NULL;
ALTER TABLE public.requisitions DROP CONSTRAINT IF EXISTS requisitions_status_check;
ALTER TABLE public.requisitions ADD CONSTRAINT requisitions_status_check
  CHECK (status IN ('Aberta', 'Aguardando Cotação', 'Em Aprovação', 'Comprado', 'Recebida', 'Cancelada', 'Fechada'));

ALTER TABLE public.requisitions
  ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'manual' CHECK (origin IN ('manual', 'os', 'estoque_minimo')),
  ADD COLUMN IF NOT EXISTS machine_id uuid REFERENCES public.machines(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS order_number text,
  ADD COLUMN IF NOT EXISTS requested_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS supplier text,
  ADD COLUMN IF NOT EXISTS bought_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS bought_on date,
  ADD COLUMN IF NOT EXISTS received_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS received_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancelled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_reason text,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz;
CREATE INDEX IF NOT EXISTS requisitions_activity_idx ON public.requisitions (activity_id);
CREATE INDEX IF NOT EXISTS requisitions_machine_idx ON public.requisitions (machine_id);

CREATE TABLE IF NOT EXISTS public.requisition_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  requisition_id uuid NOT NULL REFERENCES public.requisitions(id) ON DELETE CASCADE,
  position int NOT NULL DEFAULT 1,
  item_id uuid REFERENCES public.inventory_items(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (btrim(name) <> ''),
  unit text NOT NULL DEFAULT 'Un',
  quantity numeric NOT NULL CHECK (quantity > 0),
  unit_cost numeric CHECK (unit_cost >= 0),
  movement_id uuid REFERENCES public.inventory_movements(id) ON DELETE SET NULL,
  part_id uuid REFERENCES public.service_report_parts(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS requisition_items_requisition_idx ON public.requisition_items (requisition_id);
CREATE INDEX IF NOT EXISTS requisition_items_item_idx ON public.requisition_items (item_id);
CREATE INDEX IF NOT EXISTS requisition_items_company_idx ON public.requisition_items (company_id);

ALTER TABLE public.requisition_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.requisition_items FROM anon, authenticated;
GRANT SELECT ON public.requisition_items TO authenticated;
GRANT ALL ON public.requisition_items TO service_role;
DROP POLICY IF EXISTS "Quem tem Requisições lê os itens" ON public.requisition_items;
CREATE POLICY "Quem tem Requisições lê os itens" ON public.requisition_items FOR SELECT TO authenticated
  USING (company_id = (SELECT public.current_company_id()) AND (SELECT public.has_feature('requisicoes')));

-- A requisição só muda pelas funções abaixo, e nunca é apagada: é cancelada.
DROP POLICY IF EXISTS "Company members insert requisitions" ON public.requisitions;
DROP POLICY IF EXISTS "Company members update requisitions" ON public.requisitions;
DROP POLICY IF EXISTS "Company members delete requisitions" ON public.requisitions;

-- Cotação sem arquivo também vale (preço dado por telefone ou mensagem).
ALTER TABLE public.requisition_quotes ALTER COLUMN storage_path DROP NOT NULL;

ALTER TABLE public.inventory_movements DROP CONSTRAINT IF EXISTS inventory_movements_kind_check;
ALTER TABLE public.inventory_movements ADD CONSTRAINT inventory_movements_kind_check
  CHECK (kind IN ('manual', 'inicial', 'os', 'ajuste', 'estorno', 'compra'));

-- -----------------------------------------------------------------------------
-- Requisições de texto livre anteriores: arquivadas, com o texto original
-- -----------------------------------------------------------------------------
UPDATE public.requisitions r SET archived_at = now()
 WHERE r.archived_at IS NULL AND r.created_at < '2027-01-01'
   AND NOT EXISTS (SELECT 1 FROM public.requisition_items ri WHERE ri.requisition_id = r.id);

-- Alerta de estoque mínimo já no período novo: ganha o item, para poder ser comprado.
INSERT INTO public.requisition_items (company_id, requisition_id, item_id, name, unit, quantity)
SELECT r.company_id, r.id, i.id, i.name, i.unit, GREATEST(2 * COALESCE(i.min_quantity, 0) - i.current_quantity, 1)
  FROM public.requisitions r
  JOIN public.inventory_items i ON i.company_id = r.company_id
   AND position('solicitada para o item "' || i.name || '"' IN r.description) > 0
 WHERE r.archived_at IS NULL AND r.activity_id IS NULL
   AND NOT EXISTS (SELECT 1 FROM public.requisition_items ri WHERE ri.requisition_id = r.id);
UPDATE public.requisitions r SET origin = 'estoque_minimo', description = ''
 WHERE r.archived_at IS NULL AND r.origin = 'manual' AND position('ALERTA DE ESTOQUE MÍNIMO' IN r.description) > 0
   AND EXISTS (SELECT 1 FROM public.requisition_items ri WHERE ri.requisition_id = r.id);

-- -----------------------------------------------------------------------------
-- Estoque mínimo
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.check_inventory_min_quantity()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_req uuid;
BEGIN
  IF NEW.min_quantity IS NULL OR NEW.archived_at IS NOT NULL OR NEW.current_quantity > NEW.min_quantity THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.requisition_items ri
      JOIN public.requisitions r ON r.id = ri.requisition_id
     WHERE ri.item_id = NEW.id AND r.archived_at IS NULL
       AND r.status IN ('Aberta', 'Aguardando Cotação', 'Em Aprovação', 'Comprado')
  ) THEN
    RETURN NEW;
  END IF;
  INSERT INTO public.requisitions (company_id, description, status, origin)
  VALUES (NEW.company_id, '', 'Aberta', 'estoque_minimo') RETURNING id INTO v_req;
  INSERT INTO public.requisition_items (company_id, requisition_id, item_id, name, unit, quantity)
  VALUES (NEW.company_id, v_req, NEW.id, NEW.name, NEW.unit, GREATEST(2 * NEW.min_quantity - NEW.current_quantity, 1));
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.check_inventory_min_quantity() FROM PUBLIC, anon, authenticated;
-- Também vale quando o mínimo é mudado no cadastro.
DROP TRIGGER IF EXISTS trg_check_inventory_min_quantity ON public.inventory_items;
CREATE TRIGGER trg_check_inventory_min_quantity AFTER UPDATE OF current_quantity, min_quantity ON public.inventory_items
  FOR EACH ROW
  WHEN (OLD.current_quantity IS DISTINCT FROM NEW.current_quantity OR OLD.min_quantity IS DISTINCT FROM NEW.min_quantity)
  EXECUTE FUNCTION public.check_inventory_min_quantity();

-- -----------------------------------------------------------------------------
-- Funções usadas pelas telas
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.create_requisition(
  p_items jsonb, p_notes text DEFAULT NULL, p_activity_id uuid DEFAULT NULL, p_machine_id uuid DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_company uuid := public.current_company_id();
  v_req uuid;
  v_machine uuid := p_machine_id;
  v_order text;
  v_row jsonb;
  v_pos int := 0;
  v_item public.inventory_items;
  v_qty numeric;
BEGIN
  IF v_company IS NULL OR NOT (
    (p_activity_id IS NULL AND public.has_feature('requisicoes'))
    OR (p_activity_id IS NOT NULL AND public.can_edit_report_parts(p_activity_id))
  ) THEN
    RAISE EXCEPTION 'Sem permissão para pedir peças.' USING ERRCODE = '42501';
  END IF;
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 THEN
    RAISE EXCEPTION 'Informe de 1 a 50 peças.';
  END IF;
  IF p_activity_id IS NOT NULL THEN
    SELECT order_number, machine_id INTO v_order, v_machine FROM public.service_reports WHERE id = p_activity_id;
  ELSIF v_machine IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.machines WHERE id = v_machine AND company_id = v_company) THEN
    RAISE EXCEPTION 'Máquina não encontrada.';
  END IF;

  INSERT INTO public.requisitions (company_id, activity_id, machine_id, order_number, description, status, origin, requested_by)
  VALUES (v_company, p_activity_id, v_machine, v_order, COALESCE(btrim(p_notes), ''), 'Aberta',
          CASE WHEN p_activity_id IS NULL THEN 'manual' ELSE 'os' END, auth.uid())
  RETURNING id INTO v_req;

  FOR v_row IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_pos := v_pos + 1;
    v_qty := (v_row->>'quantity')::numeric;
    IF v_qty IS NULL OR v_qty <= 0 THEN
      RAISE EXCEPTION 'Informe uma quantidade maior que zero.';
    END IF;
    IF NULLIF(v_row->>'item_id', '') IS NOT NULL THEN
      SELECT * INTO v_item FROM public.inventory_items
       WHERE id = (v_row->>'item_id')::uuid AND company_id = v_company AND archived_at IS NULL;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'Material não encontrado no estoque.';
      END IF;
      INSERT INTO public.requisition_items (company_id, requisition_id, position, item_id, name, unit, quantity)
      VALUES (v_company, v_req, v_pos, v_item.id, v_item.name, v_item.unit, v_qty);
    ELSE
      IF COALESCE(btrim(v_row->>'name'), '') = '' THEN
        RAISE EXCEPTION 'Informe o nome da peça.';
      END IF;
      INSERT INTO public.requisition_items (company_id, requisition_id, position, name, unit, quantity)
      VALUES (v_company, v_req, v_pos, btrim(v_row->>'name'), COALESCE(NULLIF(btrim(v_row->>'unit'), ''), 'Un'), v_qty);
    END IF;
  END LOOP;
  RETURN v_req;
END $$;

-- Trava a requisição e confere empresa e permissão. Uso interno das funções abaixo.
CREATE OR REPLACE FUNCTION public.lock_requisition(p_id uuid)
RETURNS public.requisitions
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_req public.requisitions;
BEGIN
  SELECT * INTO v_req FROM public.requisitions
   WHERE id = p_id AND company_id = public.current_company_id() FOR UPDATE;
  IF NOT FOUND OR NOT public.has_feature('requisicoes') THEN
    RAISE EXCEPTION 'Sem permissão para alterar esta requisição.' USING ERRCODE = '42501';
  END IF;
  RETURN v_req;
END $$;

CREATE OR REPLACE FUNCTION public.set_requisition_status(p_id uuid, p_status text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_req public.requisitions := public.lock_requisition(p_id);
BEGIN
  IF p_status NOT IN ('Aberta', 'Aguardando Cotação', 'Em Aprovação')
     OR v_req.status NOT IN ('Aberta', 'Aguardando Cotação', 'Em Aprovação') THEN
    RAISE EXCEPTION 'Esta mudança de etapa não é permitida.';
  END IF;
  UPDATE public.requisitions SET status = p_status WHERE id = p_id;
END $$;

-- Registra a compra. Pode ser corrigida até o recebimento.
-- p_items: [{"id": ..., "quantity": ..., "unit_cost": ...}], com todos os itens.
CREATE OR REPLACE FUNCTION public.buy_requisition(p_id uuid, p_supplier text, p_bought_on date, p_items jsonb)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_req public.requisitions := public.lock_requisition(p_id);
  v_total int;
  v_ok int;
BEGIN
  IF v_req.status NOT IN ('Aberta', 'Aguardando Cotação', 'Em Aprovação', 'Comprado') THEN
    RAISE EXCEPTION 'Esta requisição já foi encerrada.';
  END IF;
  IF COALESCE(btrim(p_supplier), '') = '' THEN
    RAISE EXCEPTION 'Informe o fornecedor.';
  END IF;
  SELECT count(*) INTO v_total FROM public.requisition_items WHERE requisition_id = p_id;
  UPDATE public.requisition_items ri
     SET quantity = x.quantity, unit_cost = x.unit_cost
    FROM jsonb_to_recordset(p_items) AS x(id uuid, quantity numeric, unit_cost numeric)
   WHERE ri.id = x.id AND ri.requisition_id = p_id AND x.quantity > 0 AND x.unit_cost >= 0;
  GET DIAGNOSTICS v_ok = ROW_COUNT;
  IF v_total = 0 OR v_ok <> v_total THEN
    RAISE EXCEPTION 'Informe quantidade e valor de todas as peças.';
  END IF;
  UPDATE public.requisitions
     SET status = 'Comprado', supplier = btrim(p_supplier), bought_on = COALESCE(p_bought_on, current_date),
         bought_by = auth.uid(), archived_at = NULL
   WHERE id = p_id;
END $$;

-- Recebimento: material do estoque dá entrada no saldo. As outras peças podem ir
-- direto para a OS que pediu, já com custo e preço.
CREATE OR REPLACE FUNCTION public.receive_requisition(p_id uuid, p_add_to_report boolean DEFAULT false)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_req public.requisitions := public.lock_requisition(p_id);
  v_row public.requisition_items;
  v_new uuid;
  v_margin numeric;
BEGIN
  IF v_req.status <> 'Comprado' THEN
    RAISE EXCEPTION 'Registre a compra antes de receber.';
  END IF;
  -- Encerra antes da entrada: se o saldo continuar no mínimo, abre-se um novo pedido.
  UPDATE public.requisitions SET status = 'Recebida', received_at = now(), received_by = auth.uid() WHERE id = p_id;

  SELECT default_margin_pct INTO v_margin FROM public.company_part_settings WHERE company_id = v_req.company_id;
  FOR v_row IN SELECT * FROM public.requisition_items WHERE requisition_id = p_id ORDER BY position LOOP
    IF v_row.item_id IS NOT NULL THEN
      PERFORM set_config('app.stock_rpc', '1', true);
      INSERT INTO public.inventory_movements (company_id, item_id, type, quantity, unit_cost, user_id, reason, kind)
      VALUES (v_req.company_id, v_row.item_id, 'IN', v_row.quantity, v_row.unit_cost, auth.uid(), 'Compra: ' || v_req.supplier, 'compra')
      RETURNING id INTO v_new;
      PERFORM set_config('app.stock_rpc', '', true);
      UPDATE public.requisition_items SET movement_id = v_new WHERE id = v_row.id;
    ELSIF p_add_to_report AND v_req.activity_id IS NOT NULL THEN
      INSERT INTO public.service_report_parts (company_id, activity_id, source, name, unit, quantity, supplier, created_by)
      VALUES (v_req.company_id, v_req.activity_id, 'compra', v_row.name, v_row.unit, v_row.quantity, v_req.supplier, auth.uid())
      RETURNING id INTO v_new;
      INSERT INTO public.service_report_part_values (part_id, company_id, unit_cost, unit_price, updated_by)
      VALUES (v_new, v_req.company_id, NULLIF(v_row.unit_cost, 0),
              round(NULLIF(v_row.unit_cost, 0) * (1 + COALESCE(v_margin, 30) / 100), 2), auth.uid());
      UPDATE public.requisition_items SET part_id = v_new WHERE id = v_row.id;
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.cancel_requisition(p_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_req public.requisitions := public.lock_requisition(p_id);
BEGIN
  IF v_req.status NOT IN ('Aberta', 'Aguardando Cotação', 'Em Aprovação', 'Comprado') THEN
    RAISE EXCEPTION 'Esta requisição já foi encerrada.';
  END IF;
  IF COALESCE(btrim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Informe o motivo do cancelamento.';
  END IF;
  UPDATE public.requisitions
     SET status = 'Cancelada', cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = btrim(p_reason)
   WHERE id = p_id;
END $$;

-- Nome de quem fez, para mostrar no histórico.
CREATE OR REPLACE FUNCTION public.staff_name(p_user_id uuid, p_company_id uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT t.name FROM public.technicians t WHERE t.user_id = p_user_id AND t.company_id = p_company_id LIMIT 1),
    (SELECT NULLIF(btrim(ur.username), '') FROM public.user_roles ur WHERE ur.user_id = p_user_id AND ur.company_id = p_company_id LIMIT 1),
    CASE WHEN p_user_id IS NOT NULL THEN 'escritório' END
  )
$$;

-- Lista para a tela Requisições. Traz o mínimo da OS (número, cliente e máquina),
-- para que a aba funcione sem dar leitura das ordens de serviço.
CREATE OR REPLACE FUNCTION public.list_requisitions()
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', r.id, 'status', r.status, 'origin', r.origin, 'description', r.description,
    'activity_id', r.activity_id, 'order_number', COALESCE(sr.order_number, r.order_number),
    'client_name', c.name, 'machine', COALESCE(m.tag, NULLIF(btrim(sr.machine), '')),
    'supplier', r.supplier, 'bought_on', r.bought_on, 'received_at', r.received_at,
    'cancelled_at', r.cancelled_at, 'cancel_reason', r.cancel_reason,
    'archived_at', r.archived_at, 'created_at', r.created_at,
    'requested_by', public.staff_name(r.requested_by, r.company_id),
    'bought_by', public.staff_name(r.bought_by, r.company_id),
    'received_by', public.staff_name(r.received_by, r.company_id),
    'cancelled_by', public.staff_name(r.cancelled_by, r.company_id),
    'quotes', (SELECT count(*) FROM public.requisition_quotes q WHERE q.requisition_id = r.id),
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', ri.id, 'item_id', ri.item_id, 'name', ri.name, 'unit', ri.unit,
        'quantity', ri.quantity, 'unit_cost', ri.unit_cost, 'part_id', ri.part_id
      ) ORDER BY ri.position)
        FROM public.requisition_items ri WHERE ri.requisition_id = r.id
    ), '[]'::jsonb)
  ) ORDER BY r.created_at DESC), '[]'::jsonb)
    FROM public.requisitions r
    LEFT JOIN public.service_reports sr ON sr.id = r.activity_id
    LEFT JOIN public.machines m ON m.id = COALESCE(r.machine_id, sr.machine_id)
    LEFT JOIN public.clients c ON c.id = COALESCE(m.client_id, sr.client_id)
   WHERE r.company_id = public.current_company_id()
     AND public.has_feature('requisicoes')
$$;

-- Andamento dos pedidos dentro da OS: sem fornecedor e sem valor.
CREATE OR REPLACE FUNCTION public.list_report_requests(p_activity_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', r.id, 'status', r.status, 'notes', r.description, 'created_at', r.created_at,
    'requested_by', public.staff_name(r.requested_by, r.company_id), 'cancel_reason', r.cancel_reason,
    'items', (SELECT COALESCE(jsonb_agg(jsonb_build_object('name', ri.name, 'unit', ri.unit, 'quantity', ri.quantity) ORDER BY ri.position), '[]'::jsonb)
                FROM public.requisition_items ri WHERE ri.requisition_id = r.id)
  ) ORDER BY r.created_at), '[]'::jsonb)
    FROM public.requisitions r
   WHERE r.activity_id = p_activity_id AND r.archived_at IS NULL
     AND public.can_edit_report_parts(p_activity_id)
$$;

-- -----------------------------------------------------------------------------
-- Estoque: custo só para quem não é técnico de campo
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.list_inventory_items()
RETURNS SETOF public.inventory_items
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_hide boolean := public.is_field_technician();
  v_row public.inventory_items;
BEGIN
  IF NOT (public.has_feature('estoque') OR public.has_feature('orcamentos')) THEN
    RETURN;
  END IF;
  FOR v_row IN SELECT * FROM public.inventory_items WHERE company_id = public.current_company_id() ORDER BY name LOOP
    IF v_hide THEN
      v_row.average_cost := 0;
    END IF;
    RETURN NEXT v_row;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.list_inventory_movements(p_item_id uuid)
RETURNS SETOF public.inventory_movements
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_hide boolean := public.is_field_technician();
  v_row public.inventory_movements;
BEGIN
  IF NOT public.has_feature('estoque') THEN
    RETURN;
  END IF;
  FOR v_row IN SELECT * FROM public.inventory_movements
    WHERE item_id = p_item_id AND company_id = public.current_company_id() ORDER BY created_at DESC LOOP
    IF v_hide THEN
      v_row.unit_cost := 0;
      v_row.total_cost := 0;
    END IF;
    RETURN NEXT v_row;
  END LOOP;
END $$;

DROP POLICY IF EXISTS "Técnico não lê custo do estoque" ON public.inventory_items;
CREATE POLICY "Técnico não lê custo do estoque" ON public.inventory_items AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT public.is_field_technician()));
DROP POLICY IF EXISTS "Técnico não lê custo das movimentações" ON public.inventory_movements;
CREATE POLICY "Técnico não lê custo das movimentações" ON public.inventory_movements AS RESTRICTIVE FOR SELECT TO authenticated
  USING (NOT (SELECT public.is_field_technician()));

-- Quem só cuida das compras também escolhe materiais do estoque.
CREATE OR REPLACE FUNCTION public.list_stock_for_os()
RETURNS TABLE (id uuid, name text, sku text, unit text, current_quantity numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT i.id, i.name, i.sku, i.unit, i.current_quantity
    FROM public.inventory_items i
   WHERE i.company_id = public.current_company_id()
     AND i.archived_at IS NULL
     AND (public.has_feature('atividades') OR public.has_feature('requisicoes'))
   ORDER BY i.name
$$;

-- -----------------------------------------------------------------------------
-- Quem só tem Requisições não lê mais as ordens de serviço
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Aba: ler service_reports" ON public.service_reports;
CREATE POLICY "Aba: ler service_reports" ON public.service_reports AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    (SELECT public.current_client_id()) IS NOT NULL
    OR (SELECT public.has_feature('atividades'))
    OR (SELECT public.has_feature('relatorios'))
    OR (SELECT public.has_feature('financeiro'))
    OR (SELECT public.has_feature('clientes'))
  );

REVOKE ALL ON FUNCTION
  public.create_requisition(jsonb, text, uuid, uuid), public.lock_requisition(uuid),
  public.set_requisition_status(uuid, text), public.buy_requisition(uuid, text, date, jsonb),
  public.receive_requisition(uuid, boolean), public.cancel_requisition(uuid, text),
  public.staff_name(uuid, uuid), public.list_requisitions(), public.list_report_requests(uuid),
  public.list_inventory_items(), public.list_inventory_movements(uuid)
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.create_requisition(jsonb, text, uuid, uuid),
  public.set_requisition_status(uuid, text), public.buy_requisition(uuid, text, date, jsonb),
  public.receive_requisition(uuid, boolean), public.cancel_requisition(uuid, text),
  public.list_requisitions(), public.list_report_requests(uuid),
  public.list_inventory_items(), public.list_inventory_movements(uuid)
TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- QR público: mostra as peças pedidas, sem observação interna, fornecedor ou valor.
-- As requisições antigas continuam com o texto que já aparecia.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.public_report_requests(p_activity_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT COALESCE(jsonb_agg(jsonb_build_object('description', x.description, 'status', x.status) ORDER BY x.created_at), '[]'::jsonb)
    FROM (
      SELECT r.created_at,
             CASE WHEN r.archived_at IS NULL THEN r.status ELSE 'Registro antigo' END AS status,
             COALESCE(
               (SELECT string_agg(trim_scale(ri.quantity)::text || ' ' || ri.unit || ' ' || ri.name, E'\n' ORDER BY ri.position)
                  FROM public.requisition_items ri WHERE ri.requisition_id = r.id),
               CASE WHEN r.archived_at IS NOT NULL THEN r.description END
             ) AS description
        FROM public.requisitions r
       WHERE r.activity_id = p_activity_id AND r.status <> 'Cancelada'
    ) x
   WHERE x.description IS NOT NULL
$$;
REVOKE ALL ON FUNCTION public.public_report_requests(uuid) FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  v_def text := replace(pg_get_functiondef('public.get_public_machine(text)'::regprocedure), chr(13), '');
  v_new text;
BEGIN
  v_new := regexp_replace(
    v_def,
    '''requisitions'', coalesce\(\(.*?\), ''\[\]''::jsonb\)(\s*\) AS x)',
    '''requisitions'', public.public_report_requests(r.id)\1'
  );
  IF v_new = v_def AND position('public_report_requests' IN v_def) = 0 THEN
    RAISE EXCEPTION 'get_public_machine mudou: revise a troca do bloco de requisições.';
  END IF;
  EXECUTE v_new;
END $$;
