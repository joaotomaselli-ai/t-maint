-- =============================================================================
-- Peças na OS e estoque confiável.
--
-- * O saldo e o custo médio passam a ser calculados só pelo banco, a cada
--   movimentação. A tela não grava mais quantidade nem custo no item.
-- * Movimentação não é alterada nem excluída: erro se corrige com estorno.
-- * Peça lançada na OS (service_report_parts) dá baixa sozinha no estoque.
-- * Custo, preço e margem ficam em tabela separada (service_report_part_values),
--   que o técnico de campo não consegue ler.
--
-- Compatível com a versão anterior das telas: ela ainda grava saldo no item, e o
-- gatilho ignora esse valor em vez de dar erro.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Quem vê e define custo e preço
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.can_see_part_values()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT NOT public.is_field_technician()
     AND (public.has_feature('financeiro') OR public.has_feature('requisicoes'))
$$;

-- -----------------------------------------------------------------------------
-- Estoque: colunas novas
-- -----------------------------------------------------------------------------
ALTER TABLE public.inventory_items ADD COLUMN IF NOT EXISTS archived_at timestamptz;

ALTER TABLE public.inventory_movements ADD COLUMN IF NOT EXISTS kind text NOT NULL DEFAULT 'manual';
ALTER TABLE public.inventory_movements DROP CONSTRAINT IF EXISTS inventory_movements_kind_check;
ALTER TABLE public.inventory_movements ADD CONSTRAINT inventory_movements_kind_check
  CHECK (kind IN ('manual', 'inicial', 'os', 'ajuste', 'estorno'));
ALTER TABLE public.inventory_movements ADD COLUMN IF NOT EXISTS reversal_of uuid
  REFERENCES public.inventory_movements(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX IF NOT EXISTS inventory_movements_reversal_of_key ON public.inventory_movements (reversal_of);

UPDATE public.inventory_movements SET kind = 'inicial' WHERE kind = 'manual' AND reason = 'Estoque Inicial';

-- -----------------------------------------------------------------------------
-- Peças da OS
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.service_report_parts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  activity_id uuid NOT NULL REFERENCES public.service_reports(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('estoque', 'compra', 'cliente')),
  item_id uuid REFERENCES public.inventory_items(id),
  movement_id uuid REFERENCES public.inventory_movements(id) ON DELETE SET NULL,
  name text NOT NULL CHECK (btrim(name) <> ''),
  unit text NOT NULL DEFAULT 'Un',
  quantity numeric NOT NULL CHECK (quantity > 0),
  supplier text,
  notes text,
  receipt_path text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  reversed_at timestamptz,
  reversed_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  reverse_reason text,
  CHECK ((source = 'estoque') = (item_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS service_report_parts_activity_idx ON public.service_report_parts (activity_id);
CREATE INDEX IF NOT EXISTS service_report_parts_company_idx ON public.service_report_parts (company_id);
CREATE INDEX IF NOT EXISTS service_report_parts_item_idx ON public.service_report_parts (item_id);

-- unit_cost: custo para a empresa. unit_price: preço cobrado do cliente.
-- client_unit_value: quanto o cliente pagou na peça que ele mesmo comprou (opcional).
CREATE TABLE IF NOT EXISTS public.service_report_part_values (
  part_id uuid PRIMARY KEY REFERENCES public.service_report_parts(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  unit_cost numeric CHECK (unit_cost >= 0),
  unit_price numeric CHECK (unit_price >= 0),
  client_unit_value numeric CHECK (client_unit_value >= 0),
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS service_report_part_values_company_idx ON public.service_report_part_values (company_id);

CREATE TABLE IF NOT EXISTS public.company_part_settings (
  company_id uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  default_margin_pct numeric NOT NULL DEFAULT 30 CHECK (default_margin_pct >= 0 AND default_margin_pct <= 1000),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.service_report_parts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.service_report_part_values ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_part_settings ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.service_report_parts, public.service_report_part_values, public.company_part_settings FROM anon, authenticated;
GRANT SELECT ON public.service_report_parts, public.service_report_part_values TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.company_part_settings TO authenticated;
GRANT ALL ON public.service_report_parts, public.service_report_part_values, public.company_part_settings TO service_role;

-- A peça segue a leitura da OS. O login de cliente entra na etapa do portal.
DROP POLICY IF EXISTS "Equipe lê peças da OS" ON public.service_report_parts;
CREATE POLICY "Equipe lê peças da OS" ON public.service_report_parts FOR SELECT TO authenticated
  USING (
    company_id = (SELECT public.current_company_id())
    AND (SELECT public.current_client_id()) IS NULL
    AND EXISTS (SELECT 1 FROM public.service_reports r WHERE r.id = activity_id)
  );
DROP POLICY IF EXISTS "Só quem vê valores lê custo e preço" ON public.service_report_part_values;
CREATE POLICY "Só quem vê valores lê custo e preço" ON public.service_report_part_values FOR SELECT TO authenticated
  USING (company_id = (SELECT public.current_company_id()) AND (SELECT public.can_see_part_values()));

DROP POLICY IF EXISTS "Quem vê valores lê a margem" ON public.company_part_settings;
CREATE POLICY "Quem vê valores lê a margem" ON public.company_part_settings FOR SELECT TO authenticated
  USING (
    company_id = (SELECT public.current_company_id())
    AND NOT (SELECT public.is_field_technician())
    AND ((SELECT public.can_see_part_values()) OR (SELECT public.has_feature('orcamentos')))
  );

-- A nota da peça fica na pasta de quem enviou. Além dessa pessoa, só abre quem vê valores.
DROP POLICY IF EXISTS "Quem vê valores lê a nota da peça" ON storage.objects;
CREATE POLICY "Quem vê valores lê a nota da peça" ON storage.objects FOR SELECT TO authenticated
  USING (
    bucket_id = 'activity-attachments'
    AND (SELECT public.can_see_part_values())
    AND EXISTS (
      SELECT 1 FROM public.service_report_parts p
       WHERE p.receipt_path = objects.name AND p.company_id = (SELECT public.current_company_id())
    )
  );
DROP POLICY IF EXISTS "Admin inclui a margem" ON public.company_part_settings;
CREATE POLICY "Admin inclui a margem" ON public.company_part_settings FOR INSERT TO authenticated
  WITH CHECK (public.has_role_in_company(auth.uid(), 'admin'::app_role, company_id));
DROP POLICY IF EXISTS "Admin altera a margem" ON public.company_part_settings;
CREATE POLICY "Admin altera a margem" ON public.company_part_settings FOR UPDATE TO authenticated
  USING (public.has_role_in_company(auth.uid(), 'admin'::app_role, company_id))
  WITH CHECK (public.has_role_in_company(auth.uid(), 'admin'::app_role, company_id));

-- -----------------------------------------------------------------------------
-- Saldo e custo médio: só o gatilho da movimentação escreve
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.inventory_items_guard_balance()
RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  IF COALESCE(current_setting('app.stock_write', true), '') = '1' THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.current_quantity := 0;
    NEW.average_cost := 0;
  ELSE
    NEW.current_quantity := OLD.current_quantity;
    NEW.average_cost := OLD.average_cost;
    NEW.company_id := OLD.company_id;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_inventory_items_guard_balance ON public.inventory_items;
CREATE TRIGGER trg_inventory_items_guard_balance BEFORE INSERT OR UPDATE ON public.inventory_items
  FOR EACH ROW EXECUTE FUNCTION public.inventory_items_guard_balance();

CREATE OR REPLACE FUNCTION public.inventory_movements_before_insert()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.inventory_items i WHERE i.id = NEW.item_id AND i.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'Material não encontrado no estoque da empresa.';
  END IF;
  NEW.user_id := COALESCE(auth.uid(), NEW.user_id);
  NEW.unit_cost := COALESCE(NEW.unit_cost, 0);
  NEW.total_cost := NEW.quantity * NEW.unit_cost;
  IF auth.uid() IS NOT NULL THEN
    NEW.created_at := now();
  END IF;
  -- Os tipos especiais só nascem das funções deste arquivo.
  IF COALESCE(current_setting('app.stock_rpc', true), '') <> '1' THEN
    NEW.reversal_of := NULL;
    NEW.kind := CASE WHEN NEW.reason = 'Estoque Inicial' THEN 'inicial' ELSE 'manual' END;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_inventory_movements_before_insert ON public.inventory_movements;
CREATE TRIGGER trg_inventory_movements_before_insert BEFORE INSERT ON public.inventory_movements
  FOR EACH ROW EXECUTE FUNCTION public.inventory_movements_before_insert();

-- Entrada: custo médio ponderado. Saída: o custo médio não muda. Estorno de uma
-- entrada retira do custo médio o que aquela entrada tinha somado.
CREATE OR REPLACE FUNCTION public.inventory_movements_apply()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  PERFORM set_config('app.stock_write', '1', true);
  IF NEW.type = 'IN' THEN
    UPDATE public.inventory_items i
       SET average_cost = CASE
             WHEN NEW.unit_cost <= 0 THEN i.average_cost
             WHEN i.current_quantity <= 0 OR i.average_cost <= 0 THEN NEW.unit_cost
             ELSE (i.current_quantity * i.average_cost + NEW.quantity * NEW.unit_cost) / (i.current_quantity + NEW.quantity)
           END,
           current_quantity = i.current_quantity + NEW.quantity
     WHERE i.id = NEW.item_id;
  ELSE
    UPDATE public.inventory_items i
       SET average_cost = CASE
             WHEN NEW.kind = 'estorno' AND NEW.unit_cost > 0 AND i.current_quantity > NEW.quantity
               THEN GREATEST(0, (i.current_quantity * i.average_cost - NEW.quantity * NEW.unit_cost) / (i.current_quantity - NEW.quantity))
             ELSE i.average_cost
           END,
           current_quantity = i.current_quantity - NEW.quantity
     WHERE i.id = NEW.item_id;
  END IF;
  PERFORM set_config('app.stock_write', '', true);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_inventory_movements_apply ON public.inventory_movements;
CREATE TRIGGER trg_inventory_movements_apply AFTER INSERT ON public.inventory_movements
  FOR EACH ROW EXECUTE FUNCTION public.inventory_movements_apply();

-- Histórico: sem alterar nem excluir. Item com histórico é arquivado, não excluído.
DROP POLICY IF EXISTS "Company members update inventory_movements" ON public.inventory_movements;
DROP POLICY IF EXISTS "Company members delete inventory_movements" ON public.inventory_movements;

CREATE OR REPLACE FUNCTION public.inventory_item_has_history(p_item_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.inventory_movements WHERE item_id = p_item_id)
$$;

DROP POLICY IF EXISTS "Aba: excluir inventory_items" ON public.inventory_items;
CREATE POLICY "Aba: excluir inventory_items" ON public.inventory_items AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.has_feature('estoque')) AND NOT public.inventory_item_has_history(id));

-- O item agora nasce com saldo zero e recebe a entrada inicial em seguida. O alerta
-- de mínimo na criação dispararia sempre, então fica só o da queda de saldo.
DROP TRIGGER IF EXISTS trg_check_inventory_min_quantity_ins ON public.inventory_items;
ALTER FUNCTION public.check_inventory_min_quantity() SET search_path = public;

-- -----------------------------------------------------------------------------
-- Funções usadas pelas telas
-- -----------------------------------------------------------------------------

-- Materiais para escolher na OS: sem custo, para poder mostrar ao técnico.
CREATE OR REPLACE FUNCTION public.list_stock_for_os()
RETURNS TABLE (id uuid, name text, sku text, unit text, current_quantity numeric)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT i.id, i.name, i.sku, i.unit, i.current_quantity
    FROM public.inventory_items i
   WHERE i.company_id = public.current_company_id()
     AND i.archived_at IS NULL
     AND public.has_feature('atividades')
   ORDER BY i.name
$$;

-- Mesma regra de alteração da OS: o técnico só mexe nas OS em que participa.
CREATE OR REPLACE FUNCTION public.can_edit_report_parts(p_activity_id uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT public.has_feature('atividades') AND EXISTS (
    SELECT 1 FROM public.service_reports r
     WHERE r.id = p_activity_id
       AND r.company_id = public.current_company_id()
       AND (NOT public.is_field_technician() OR r.user_id = auth.uid() OR public.is_technician_on_activity(r.id))
  )
$$;

CREATE OR REPLACE FUNCTION public.add_report_part(
  p_activity_id uuid,
  p_source text,
  p_quantity numeric,
  p_item_id uuid DEFAULT NULL,
  p_name text DEFAULT NULL,
  p_unit text DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_unit_cost numeric DEFAULT NULL,
  p_client_unit_value numeric DEFAULT NULL,
  p_receipt_path text DEFAULT NULL,
  p_supplier text DEFAULT NULL
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_company uuid := public.current_company_id();
  v_item public.inventory_items;
  v_order text;
  v_part uuid;
  v_movement uuid;
  v_cost numeric;
  v_margin numeric;
BEGIN
  IF NOT public.can_edit_report_parts(p_activity_id) THEN
    RAISE EXCEPTION 'Sem permissão para lançar peças nesta OS.' USING ERRCODE = '42501';
  END IF;
  IF p_quantity IS NULL OR p_quantity <= 0 THEN
    RAISE EXCEPTION 'Informe uma quantidade maior que zero.';
  END IF;
  IF p_source NOT IN ('estoque', 'compra', 'cliente') THEN
    RAISE EXCEPTION 'Origem da peça inválida.';
  END IF;

  IF p_receipt_path IS NOT NULL AND p_receipt_path NOT LIKE auth.uid()::text || '/%' THEN
    RAISE EXCEPTION 'Anexo inválido.' USING ERRCODE = '42501';
  END IF;

  SELECT order_number INTO v_order FROM public.service_reports WHERE id = p_activity_id;

  IF p_source = 'estoque' THEN
    SELECT * INTO v_item FROM public.inventory_items
     WHERE id = p_item_id AND company_id = v_company AND archived_at IS NULL;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Material não encontrado no estoque.';
    END IF;
    v_cost := NULLIF(v_item.average_cost, 0);
    PERFORM set_config('app.stock_rpc', '1', true);
    INSERT INTO public.inventory_movements (company_id, item_id, type, quantity, unit_cost, activity_id, user_id, reason, kind)
    VALUES (v_company, v_item.id, 'OUT', p_quantity, COALESCE(v_cost, 0), p_activity_id, auth.uid(), 'OS #' || v_order, 'os')
    RETURNING id INTO v_movement;
    PERFORM set_config('app.stock_rpc', '', true);
  ELSE
    IF COALESCE(btrim(p_name), '') = '' THEN
      RAISE EXCEPTION 'Informe o nome da peça.';
    END IF;
    IF p_source = 'compra' THEN
      v_cost := NULLIF(p_unit_cost, 0);
    END IF;
  END IF;

  INSERT INTO public.service_report_parts
    (company_id, activity_id, source, item_id, movement_id, name, unit, quantity, supplier, notes, receipt_path, created_by)
  VALUES (
    v_company, p_activity_id, p_source,
    CASE WHEN p_source = 'estoque' THEN v_item.id END, v_movement,
    CASE WHEN p_source = 'estoque' THEN v_item.name ELSE btrim(p_name) END,
    CASE WHEN p_source = 'estoque' THEN v_item.unit ELSE COALESCE(NULLIF(btrim(p_unit), ''), 'Un') END,
    p_quantity, CASE WHEN p_source <> 'estoque' THEN NULLIF(btrim(p_supplier), '') END, NULLIF(btrim(p_notes), ''),
    CASE WHEN p_source = 'compra' THEN p_receipt_path END,
    auth.uid()
  ) RETURNING id INTO v_part;

  SELECT default_margin_pct INTO v_margin FROM public.company_part_settings WHERE company_id = v_company;
  INSERT INTO public.service_report_part_values (part_id, company_id, unit_cost, unit_price, client_unit_value, updated_by)
  VALUES (
    v_part, v_company, v_cost,
    round(v_cost * (1 + COALESCE(v_margin, 30) / 100), 2),
    CASE WHEN p_source = 'cliente' THEN p_client_unit_value END,
    auth.uid()
  );
  RETURN v_part;
END $$;

-- Cancela a peça: ela continua no histórico e, se veio do estoque, volta ao saldo.
CREATE OR REPLACE FUNCTION public.reverse_report_part(p_part_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_part public.service_report_parts;
  v_mov public.inventory_movements;
BEGIN
  SELECT * INTO v_part FROM public.service_report_parts WHERE id = p_part_id FOR UPDATE;
  IF NOT FOUND OR NOT public.can_edit_report_parts(v_part.activity_id) THEN
    RAISE EXCEPTION 'Sem permissão para cancelar esta peça.' USING ERRCODE = '42501';
  END IF;
  IF v_part.reversed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Esta peça já foi cancelada.';
  END IF;
  IF COALESCE(btrim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Informe o motivo do cancelamento.';
  END IF;

  UPDATE public.service_report_parts
     SET reversed_at = now(), reversed_by = auth.uid(), reverse_reason = btrim(p_reason)
   WHERE id = p_part_id;

  IF v_part.movement_id IS NOT NULL THEN
    SELECT * INTO v_mov FROM public.inventory_movements WHERE id = v_part.movement_id;
    PERFORM set_config('app.stock_rpc', '1', true);
    INSERT INTO public.inventory_movements (company_id, item_id, type, quantity, unit_cost, activity_id, user_id, reason, kind, reversal_of)
    VALUES (v_mov.company_id, v_mov.item_id, 'IN', v_mov.quantity, v_mov.unit_cost, v_mov.activity_id, auth.uid(),
            'Estorno de ' || COALESCE(v_mov.reason, 'saída') || ': ' || btrim(p_reason), 'estorno', v_mov.id);
    PERFORM set_config('app.stock_rpc', '', true);
  END IF;
END $$;

-- OS excluída com peça do estoque: a peça volta ao saldo, com registro.
CREATE OR REPLACE FUNCTION public.service_report_parts_before_delete()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_mov public.inventory_movements;
  v_owner uuid;
  v_company_exists boolean;
BEGIN
  IF OLD.movement_id IS NULL OR OLD.reversed_at IS NOT NULL THEN
    RETURN OLD;
  END IF;
  -- Exclusão da empresa inteira: não há estoque para devolver.
  SELECT owner_user_id, true INTO v_owner, v_company_exists FROM public.companies WHERE id = OLD.company_id;
  SELECT * INTO v_mov FROM public.inventory_movements WHERE id = OLD.movement_id;
  IF v_company_exists IS NULL OR v_mov.id IS NULL OR NOT EXISTS (SELECT 1 FROM public.inventory_items WHERE id = v_mov.item_id) THEN
    RETURN OLD;
  END IF;
  PERFORM set_config('app.stock_rpc', '1', true);
  INSERT INTO public.inventory_movements (company_id, item_id, type, quantity, unit_cost, user_id, reason, kind, reversal_of)
  VALUES (v_mov.company_id, v_mov.item_id, 'IN', v_mov.quantity, v_mov.unit_cost, COALESCE(auth.uid(), OLD.created_by, v_owner, v_mov.user_id),
          'Estorno de ' || COALESCE(v_mov.reason, 'saída') || ': OS excluída', 'estorno', v_mov.id);
  PERFORM set_config('app.stock_rpc', '', true);
  RETURN OLD;
END $$;

DROP TRIGGER IF EXISTS trg_service_report_parts_before_delete ON public.service_report_parts;
CREATE TRIGGER trg_service_report_parts_before_delete BEFORE DELETE ON public.service_report_parts
  FOR EACH ROW EXECUTE FUNCTION public.service_report_parts_before_delete();

CREATE OR REPLACE FUNCTION public.set_report_part_values(
  p_part_id uuid, p_unit_cost numeric, p_unit_price numeric, p_client_unit_value numeric
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_source text;
BEGIN
  SELECT source INTO v_source FROM public.service_report_parts
   WHERE id = p_part_id AND company_id = public.current_company_id();
  IF NOT FOUND OR NOT public.can_see_part_values() THEN
    RAISE EXCEPTION 'Sem permissão para definir custo e preço.' USING ERRCODE = '42501';
  END IF;
  UPDATE public.service_report_part_values
     SET unit_cost = CASE WHEN v_source = 'cliente' THEN NULL ELSE p_unit_cost END,
         unit_price = CASE WHEN v_source = 'cliente' THEN NULL ELSE p_unit_price END,
         client_unit_value = CASE WHEN v_source = 'cliente' THEN p_client_unit_value END,
         updated_by = auth.uid(), updated_at = now()
   WHERE part_id = p_part_id;
END $$;

-- Estorno de movimentação lançada na tela de estoque.
CREATE OR REPLACE FUNCTION public.reverse_inventory_movement(p_movement_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_mov public.inventory_movements;
BEGIN
  SELECT * INTO v_mov FROM public.inventory_movements
   WHERE id = p_movement_id AND company_id = public.current_company_id();
  IF NOT FOUND OR NOT public.has_feature('estoque') THEN
    RAISE EXCEPTION 'Sem permissão para estornar esta movimentação.' USING ERRCODE = '42501';
  END IF;
  IF v_mov.kind = 'estorno' THEN
    RAISE EXCEPTION 'Um estorno não pode ser estornado. Lance uma nova movimentação.';
  END IF;
  IF v_mov.kind = 'os' THEN
    RAISE EXCEPTION 'Esta saída veio de uma OS. Cancele a peça dentro da OS.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.inventory_movements WHERE reversal_of = p_movement_id) THEN
    RAISE EXCEPTION 'Esta movimentação já foi estornada.';
  END IF;
  IF COALESCE(btrim(p_reason), '') = '' THEN
    RAISE EXCEPTION 'Informe o motivo do estorno.';
  END IF;
  PERFORM set_config('app.stock_rpc', '1', true);
  INSERT INTO public.inventory_movements (company_id, item_id, type, quantity, unit_cost, activity_id, user_id, reason, kind, reversal_of)
  VALUES (v_mov.company_id, v_mov.item_id, CASE v_mov.type WHEN 'IN' THEN 'OUT' ELSE 'IN' END, v_mov.quantity, v_mov.unit_cost,
          v_mov.activity_id, auth.uid(), 'Estorno de ' || COALESCE(v_mov.reason, 'movimentação') || ': ' || btrim(p_reason), 'estorno', v_mov.id);
  PERFORM set_config('app.stock_rpc', '', true);
END $$;

-- Contagem física: informa o que há na prateleira e o banco lança a diferença.
CREATE OR REPLACE FUNCTION public.adjust_inventory_count(p_item_id uuid, p_counted numeric, p_reason text)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_item public.inventory_items;
  v_diff numeric;
BEGIN
  SELECT * INTO v_item FROM public.inventory_items
   WHERE id = p_item_id AND company_id = public.current_company_id() FOR UPDATE;
  IF NOT FOUND OR NOT public.has_feature('estoque') THEN
    RAISE EXCEPTION 'Sem permissão para ajustar este material.' USING ERRCODE = '42501';
  END IF;
  IF p_counted IS NULL OR p_counted < 0 THEN
    RAISE EXCEPTION 'Informe a quantidade contada.';
  END IF;
  v_diff := p_counted - v_item.current_quantity;
  IF v_diff = 0 THEN
    RAISE EXCEPTION 'A contagem é igual ao saldo atual. Nada a ajustar.';
  END IF;
  PERFORM set_config('app.stock_rpc', '1', true);
  INSERT INTO public.inventory_movements (company_id, item_id, type, quantity, unit_cost, user_id, reason, kind)
  VALUES (v_item.company_id, v_item.id, CASE WHEN v_diff > 0 THEN 'IN' ELSE 'OUT' END, abs(v_diff), 0, auth.uid(),
          'Ajuste de contagem' || COALESCE(': ' || NULLIF(btrim(p_reason), ''), ''), 'ajuste');
  PERFORM set_config('app.stock_rpc', '', true);
END $$;

REVOKE ALL ON FUNCTION
  public.can_see_part_values(), public.inventory_item_has_history(uuid), public.list_stock_for_os(),
  public.can_edit_report_parts(uuid),
  public.add_report_part(uuid, text, numeric, uuid, text, text, text, numeric, numeric, text, text),
  public.reverse_report_part(uuid, text), public.set_report_part_values(uuid, numeric, numeric, numeric),
  public.reverse_inventory_movement(uuid, text), public.adjust_inventory_count(uuid, numeric, text),
  public.inventory_items_guard_balance(), public.inventory_movements_before_insert(),
  public.inventory_movements_apply(), public.service_report_parts_before_delete()
FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION
  public.can_see_part_values(), public.inventory_item_has_history(uuid), public.list_stock_for_os(),
  public.can_edit_report_parts(uuid),
  public.add_report_part(uuid, text, numeric, uuid, text, text, text, numeric, numeric, text, text),
  public.reverse_report_part(uuid, text), public.set_report_part_values(uuid, numeric, numeric, numeric),
  public.reverse_inventory_movement(uuid, text), public.adjust_inventory_count(uuid, numeric, text)
TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- QR público: as peças da OS entram no histórico, sem nenhum valor. Peça
-- cancelada e saída estornada não aparecem.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.public_report_materials(p_activity_id uuid)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object('name', x.name, 'quantity', x.quantity, 'unit', x.unit, 'source', x.source) ORDER BY x.created_at), '[]'::jsonb)
    FROM (
      SELECT p.name, p.quantity, p.unit, p.source, p.created_at
        FROM public.service_report_parts p
       WHERE p.activity_id = p_activity_id AND p.reversed_at IS NULL
      UNION ALL
      SELECT i.name, mv.quantity, i.unit, 'estoque', mv.created_at
        FROM public.inventory_movements mv
        JOIN public.inventory_items i ON i.id = mv.item_id
       WHERE mv.activity_id = p_activity_id AND mv.type = 'OUT' AND mv.kind = 'manual'
         AND NOT EXISTS (SELECT 1 FROM public.inventory_movements e WHERE e.reversal_of = mv.id)
    ) x
$$;
REVOKE ALL ON FUNCTION public.public_report_materials(uuid) FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  v_def text := replace(pg_get_functiondef('public.get_public_machine(text)'::regprocedure), chr(13), '');
  v_new text;
BEGIN
  v_new := regexp_replace(
    v_def,
    '''materials'', coalesce\(\(.*?\), ''\[\]''::jsonb\),(\s*)''requisitions''',
    '''materials'', public.public_report_materials(r.id),\1''requisitions'''
  );
  IF v_new = v_def AND position('public_report_materials' IN v_def) = 0 THEN
    RAISE EXCEPTION 'get_public_machine mudou: revise a troca do bloco de materiais.';
  END IF;
  EXECUTE v_new;
END $$;
