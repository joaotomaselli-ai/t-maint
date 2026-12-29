-- =============================================================================
-- Acessos por aba: o que o administrador marca no login passa a valer no banco.
--
-- As políticas atuais (empresa + login de cliente) continuam como estão. Aqui
-- entram políticas RESTRICTIVE, que se somam a elas: para passar, o login
-- precisa atender às duas. Remover este arquivo = remover só as "Aba: ...".
--
-- Regra única (espelhada em src/lib/features.ts, hasFeatureAccess):
--   master e administrador: tudo
--   login de cliente:       nenhuma aba
--   técnico:                atividades e relatorios sempre; clientes e tecnicos
--                           nunca; as demais só se marcadas
--   usuário:                o que estiver marcado (lista nula = todas)
-- =============================================================================

CREATE OR REPLACE FUNCTION public.has_feature(p_feature text)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM public.user_roles ur
     WHERE ur.user_id = auth.uid()
       AND CASE
             WHEN ur.role IN ('master', 'admin') THEN true
             WHEN public.current_client_id() IS NOT NULL
               OR 'client_portal' = ANY (COALESCE(ur.allowed_features, '{}')) THEN false
             WHEN ur.role = 'technician' THEN
               p_feature IN ('atividades', 'relatorios')
               OR (p_feature NOT IN ('clientes', 'tecnicos')
                   AND p_feature = ANY (COALESCE(ur.allowed_features, '{}')))
             WHEN ur.role = 'user' THEN
               ur.allowed_features IS NULL OR p_feature = ANY (ur.allowed_features)
             ELSE false
           END
  )
$$;

-- Técnico de campo: na parte financeira só enxerga o que é dele e não registra pagamento.
CREATE OR REPLACE FUNCTION public.is_field_technician()
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role = 'technician')
     AND NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = auth.uid() AND role IN ('admin', 'master'))
$$;

REVOKE ALL ON FUNCTION public.has_feature(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.is_field_technician() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_feature(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_field_technician() TO authenticated, service_role;

-- -----------------------------------------------------------------------------
-- A OS grava a requisição por gatilho. Sem isto, o técnico sem a aba
-- Requisições não conseguiria salvar uma OS com "trocas futuras".
-- -----------------------------------------------------------------------------
ALTER FUNCTION public.sync_requisition_from_os() SECURITY DEFINER;
ALTER FUNCTION public.sync_requisition_from_os() SET search_path = public;
REVOKE ALL ON FUNCTION public.sync_requisition_from_os() FROM PUBLIC, anon, authenticated;

-- -----------------------------------------------------------------------------
-- Estoque (o orçamento também lê os itens, para sugerir preço)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Aba: ler inventory_items" ON public.inventory_items;
CREATE POLICY "Aba: ler inventory_items" ON public.inventory_items AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.has_feature('estoque')) OR (SELECT public.has_feature('orcamentos')));
DROP POLICY IF EXISTS "Aba: incluir inventory_items" ON public.inventory_items;
CREATE POLICY "Aba: incluir inventory_items" ON public.inventory_items AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.has_feature('estoque')));
DROP POLICY IF EXISTS "Aba: alterar inventory_items" ON public.inventory_items;
CREATE POLICY "Aba: alterar inventory_items" ON public.inventory_items AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.has_feature('estoque')));
DROP POLICY IF EXISTS "Aba: excluir inventory_items" ON public.inventory_items;
CREATE POLICY "Aba: excluir inventory_items" ON public.inventory_items AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.has_feature('estoque')));

DROP POLICY IF EXISTS "Aba: inventory_movements" ON public.inventory_movements;
CREATE POLICY "Aba: inventory_movements" ON public.inventory_movements AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.has_feature('estoque')))
  WITH CHECK ((SELECT public.has_feature('estoque')));

-- -----------------------------------------------------------------------------
-- Requisições (cotações e arquivos de cotação já seguem a requisição) e orçamentos
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Aba: requisitions" ON public.requisitions;
CREATE POLICY "Aba: requisitions" ON public.requisitions AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.has_feature('requisicoes')))
  WITH CHECK ((SELECT public.has_feature('requisicoes')));

DROP POLICY IF EXISTS "Aba: commercial_quotes" ON public.commercial_quotes;
CREATE POLICY "Aba: commercial_quotes" ON public.commercial_quotes AS RESTRICTIVE FOR ALL TO authenticated
  USING ((SELECT public.has_feature('orcamentos')))
  WITH CHECK ((SELECT public.has_feature('orcamentos')));

-- -----------------------------------------------------------------------------
-- Financeiro
-- -----------------------------------------------------------------------------
-- Recebimentos: o login de cliente segue lendo só os da própria OS.
DROP POLICY IF EXISTS "Aba: client_payments" ON public.client_payments;
CREATE POLICY "Aba: client_payments" ON public.client_payments AS RESTRICTIVE FOR ALL TO authenticated
  USING (
    (SELECT public.current_client_id()) IS NOT NULL
    OR ((SELECT public.has_feature('financeiro')) AND NOT (SELECT public.is_field_technician()))
  )
  WITH CHECK ((SELECT public.has_feature('financeiro')) AND NOT (SELECT public.is_field_technician()));

DROP POLICY IF EXISTS "Aba: ler technician_payments" ON public.technician_payments;
CREATE POLICY "Aba: ler technician_payments" ON public.technician_payments AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    CASE WHEN (SELECT public.is_field_technician())
      THEN technician_id IN (SELECT t.id FROM public.technicians t WHERE t.user_id = auth.uid())
      ELSE (SELECT public.has_feature('financeiro')) OR (SELECT public.has_feature('relatorios'))
    END
  );
DROP POLICY IF EXISTS "Aba: incluir technician_payments" ON public.technician_payments;
CREATE POLICY "Aba: incluir technician_payments" ON public.technician_payments AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.has_feature('financeiro')) AND NOT (SELECT public.is_field_technician()));
DROP POLICY IF EXISTS "Aba: alterar technician_payments" ON public.technician_payments;
CREATE POLICY "Aba: alterar technician_payments" ON public.technician_payments AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.has_feature('financeiro')) AND NOT (SELECT public.is_field_technician()));
DROP POLICY IF EXISTS "Aba: excluir technician_payments" ON public.technician_payments;
CREATE POLICY "Aba: excluir technician_payments" ON public.technician_payments AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.has_feature('financeiro')) AND NOT (SELECT public.is_field_technician()));

DROP POLICY IF EXISTS "Aba: technician_monthly_closures" ON public.technician_monthly_closures;
CREATE POLICY "Aba: technician_monthly_closures" ON public.technician_monthly_closures AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    CASE WHEN (SELECT public.is_field_technician())
      THEN technician_id IN (SELECT t.id FROM public.technicians t WHERE t.user_id = auth.uid())
      ELSE (SELECT public.has_feature('financeiro'))
    END
  );
DROP POLICY IF EXISTS "Aba: preventive_payments" ON public.preventive_payments;
CREATE POLICY "Aba: preventive_payments" ON public.preventive_payments AS RESTRICTIVE FOR SELECT TO authenticated
  USING ((SELECT public.has_feature('financeiro')) AND NOT (SELECT public.is_field_technician()));

-- Fechamento mensal e preventivas: antes só o administrador gravava. Quem recebeu
-- a aba Financeiro (e não é técnico de campo) passa a poder usar a tela inteira.
DROP POLICY IF EXISTS "Financeiro grava technician closures" ON public.technician_monthly_closures;
CREATE POLICY "Financeiro grava technician closures" ON public.technician_monthly_closures FOR ALL TO authenticated
  USING (company_id = (SELECT public.current_company_id()) AND (SELECT public.has_feature('financeiro')) AND NOT (SELECT public.is_field_technician()))
  WITH CHECK (company_id = (SELECT public.current_company_id()) AND (SELECT public.has_feature('financeiro')) AND NOT (SELECT public.is_field_technician()));
DROP POLICY IF EXISTS "Financeiro grava preventive payments" ON public.preventive_payments;
CREATE POLICY "Financeiro grava preventive payments" ON public.preventive_payments FOR ALL TO authenticated
  USING (company_id = (SELECT public.current_company_id()) AND (SELECT public.has_feature('financeiro')) AND NOT (SELECT public.is_field_technician()))
  WITH CHECK (company_id = (SELECT public.current_company_id()) AND (SELECT public.has_feature('financeiro')) AND NOT (SELECT public.is_field_technician()));

-- -----------------------------------------------------------------------------
-- Cadastros: a leitura fica com a equipe (nomes usados em todas as telas);
-- incluir, alterar e excluir exige a aba.
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Aba: incluir clients" ON public.clients;
CREATE POLICY "Aba: incluir clients" ON public.clients AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.has_feature('clientes')));
DROP POLICY IF EXISTS "Aba: alterar clients" ON public.clients;
CREATE POLICY "Aba: alterar clients" ON public.clients AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.has_feature('clientes')));
DROP POLICY IF EXISTS "Aba: excluir clients" ON public.clients;
CREATE POLICY "Aba: excluir clients" ON public.clients AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.has_feature('clientes')));

DROP POLICY IF EXISTS "Aba: incluir technicians" ON public.technicians;
CREATE POLICY "Aba: incluir technicians" ON public.technicians AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.has_feature('tecnicos')));
DROP POLICY IF EXISTS "Aba: alterar technicians" ON public.technicians;
CREATE POLICY "Aba: alterar technicians" ON public.technicians AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.has_feature('tecnicos')));
DROP POLICY IF EXISTS "Aba: excluir technicians" ON public.technicians;
CREATE POLICY "Aba: excluir technicians" ON public.technicians AS RESTRICTIVE FOR DELETE TO authenticated
  USING ((SELECT public.has_feature('tecnicos')));

-- Máquina também é cadastrada de dentro da OS.
DROP POLICY IF EXISTS "Aba: incluir machines" ON public.machines;
CREATE POLICY "Aba: incluir machines" ON public.machines AS RESTRICTIVE FOR INSERT TO authenticated
  WITH CHECK ((SELECT public.has_feature('clientes')) OR (SELECT public.has_feature('atividades')));
DROP POLICY IF EXISTS "Aba: alterar machines" ON public.machines;
CREATE POLICY "Aba: alterar machines" ON public.machines AS RESTRICTIVE FOR UPDATE TO authenticated
  USING ((SELECT public.has_feature('clientes')) OR (SELECT public.has_feature('atividades')));

-- -----------------------------------------------------------------------------
-- Ordens de serviço. Leitura: abas que dependem da OS (sessões, técnicos e anexos
-- já seguem a leitura da OS). Escrita: só a aba Ordens de Serviço.
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Aba: ler service_reports" ON public.service_reports;
CREATE POLICY "Aba: ler service_reports" ON public.service_reports AS RESTRICTIVE FOR SELECT TO authenticated
  USING (
    (SELECT public.current_client_id()) IS NOT NULL
    OR (SELECT public.has_feature('atividades'))
    OR (SELECT public.has_feature('relatorios'))
    OR (SELECT public.has_feature('financeiro'))
    OR (SELECT public.has_feature('clientes'))
    OR (SELECT public.has_feature('requisicoes'))
  );

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['service_reports', 'service_sessions', 'activity_technicians', 'activity_attachments'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Aba: incluir ' || t, t);
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR INSERT TO authenticated WITH CHECK ((SELECT public.has_feature(''atividades'')))', 'Aba: incluir ' || t, t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Aba: excluir ' || t, t);
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING ((SELECT public.has_feature(''atividades'')))', 'Aba: excluir ' || t, t);
  END LOOP;
  -- A tela Máquinas (aba Clientes) vincula e desvincula a OS da máquina.
  EXECUTE 'DROP POLICY IF EXISTS "Aba: alterar service_reports" ON public.service_reports';
  EXECUTE 'CREATE POLICY "Aba: alterar service_reports" ON public.service_reports AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.has_feature(''atividades'')) OR (SELECT public.has_feature(''clientes'')))';
  FOREACH t IN ARRAY ARRAY['service_sessions', 'activity_technicians', 'activity_attachments'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', 'Aba: alterar ' || t, t);
    EXECUTE format('CREATE POLICY %I ON public.%I AS RESTRICTIVE FOR UPDATE TO authenticated USING ((SELECT public.has_feature(''atividades'')))', 'Aba: alterar ' || t, t);
  END LOOP;
END $$;
