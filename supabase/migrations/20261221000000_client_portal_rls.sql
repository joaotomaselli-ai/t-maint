-- =============================================================================
-- Login de cliente (portal) restrito ao próprio cliente + travas entre empresas
-- Issue #34
--
-- Antes: as regras só olhavam a empresa. Um login de cliente (role 'user' com
-- 'client_id:<uuid>' em allowed_features) lia pela API as OS de todos os
-- clientes da prestadora, técnicos com valores, pagamentos, estoque, agenda…
-- e podia gravar e excluir. Alguns arquivos e cotações ficavam abertos a
-- qualquer usuário logado de qualquer empresa.
--
-- Regra geral daqui em diante:
--   * "equipe" = usuário da empresa que NÃO é login de cliente
--     (public.current_client_id() IS NULL);
--   * login de cliente lê só as próprias OS (e o que pende delas: sessões,
--     técnicos da OS, anexos, pagamentos) e o próprio cadastro; não grava nada;
--   * ao inserir, a empresa do registro tem de ser a do usuário.
--
-- Idempotente: pode rodar mais de uma vez.
-- =============================================================================

-- Mesma definição criada pela migração do cadastro de máquinas; repetida aqui
-- para esta migração não depender da ordem de merge.
CREATE OR REPLACE FUNCTION public.current_client_id()
RETURNS uuid
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $f$
  SELECT substring(f FROM 11)::uuid
    FROM public.user_roles ur, unnest(ur.allowed_features) AS f
   WHERE ur.user_id = auth.uid()
     AND f LIKE 'client_id:%'
   LIMIT 1
$f$;

-- Nomes dos técnicos da empresa, sem valores de hora/KM. Usado pelo portal do
-- cliente para mostrar quem atendeu, já que a tabela technicians fica fechada.
CREATE OR REPLACE FUNCTION public.list_company_technician_names()
RETURNS TABLE (id uuid, name text)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $f$
  SELECT t.id, t.name
    FROM public.technicians t
   WHERE t.company_id = public.current_company_id()
   ORDER BY t.name
$f$;

REVOKE ALL ON FUNCTION public.list_company_technician_names() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_company_technician_names() TO authenticated;

-- -----------------------------------------------------------------------------
-- service_reports (OS)
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Company members view reports" ON public.service_reports;
CREATE POLICY "Company members view reports" ON public.service_reports
  FOR SELECT TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (
      company_id = public.current_company_id()
      AND (
        (SELECT public.current_client_id()) IS NULL
        OR client_id = (SELECT public.current_client_id())
      )
      AND (
        NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_roles.user_id = auth.uid() AND user_roles.role = 'technician'::public.app_role)
        OR user_id = auth.uid()
        OR public.is_technician_on_activity(id)
      )
    )
  );

DROP POLICY IF EXISTS "Company members insert reports" ON public.service_reports;
CREATE POLICY "Company members insert reports" ON public.service_reports
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND (
      public.is_master(auth.uid())
      OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
    )
  );

DROP POLICY IF EXISTS "Company members update reports" ON public.service_reports;
CREATE POLICY "Company members update reports" ON public.service_reports
  FOR UPDATE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (
      company_id = public.current_company_id()
      AND (SELECT public.current_client_id()) IS NULL
      AND (
        NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_roles.user_id = auth.uid() AND user_roles.role = 'technician'::public.app_role)
        OR user_id = auth.uid()
        OR public.is_technician_on_activity(id)
      )
    )
  );

DROP POLICY IF EXISTS "Company members delete reports" ON public.service_reports;
CREATE POLICY "Company members delete reports" ON public.service_reports
  FOR DELETE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

-- -----------------------------------------------------------------------------
-- Tabelas filhas da OS: sessões, técnicos da OS, anexos.
-- A leitura continua como estava: ela confere a OS em service_reports, que já
-- passa pelo RLS acima (login de cliente só enxerga as próprias OS).
-- -----------------------------------------------------------------------------

-- service_sessions
DROP POLICY IF EXISTS "Company members insert sessions" ON public.service_sessions;
CREATE POLICY "Company members insert sessions" ON public.service_sessions
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND (
      public.is_master(auth.uid())
      OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
    )
  );

DROP POLICY IF EXISTS "Company members update sessions" ON public.service_sessions;
CREATE POLICY "Company members update sessions" ON public.service_sessions
  FOR UPDATE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (
      (SELECT public.current_client_id()) IS NULL
      AND EXISTS (SELECT 1 FROM public.service_reports r WHERE r.id = service_sessions.activity_id AND r.company_id = public.current_company_id())
      AND (
        NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_roles.user_id = auth.uid() AND user_roles.role = 'technician'::public.app_role)
        OR user_id = auth.uid()
        OR public.is_technician_on_activity(activity_id)
      )
    )
  );

DROP POLICY IF EXISTS "Company members delete sessions" ON public.service_sessions;
CREATE POLICY "Company members delete sessions" ON public.service_sessions
  FOR DELETE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

-- activity_technicians
DROP POLICY IF EXISTS "Company members insert act_techs" ON public.activity_technicians;
CREATE POLICY "Company members insert act_techs" ON public.activity_technicians
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND (
      public.is_master(auth.uid())
      OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
    )
  );

DROP POLICY IF EXISTS "Company members update act_techs" ON public.activity_technicians;
CREATE POLICY "Company members update act_techs" ON public.activity_technicians
  FOR UPDATE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (
      (SELECT public.current_client_id()) IS NULL
      AND EXISTS (SELECT 1 FROM public.service_reports r WHERE r.id = activity_technicians.activity_id AND r.company_id = public.current_company_id())
      AND (
        NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_roles.user_id = auth.uid() AND user_roles.role = 'technician'::public.app_role)
        OR user_id = auth.uid()
        OR public.is_technician_on_activity(activity_id)
      )
    )
  );

DROP POLICY IF EXISTS "Company members delete act_techs" ON public.activity_technicians;
CREATE POLICY "Company members delete act_techs" ON public.activity_technicians
  FOR DELETE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

-- activity_attachments
DROP POLICY IF EXISTS "Company members insert attachments" ON public.activity_attachments;
CREATE POLICY "Company members insert attachments" ON public.activity_attachments
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND (
      public.is_master(auth.uid())
      OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
    )
  );

DROP POLICY IF EXISTS "Company members update attachments" ON public.activity_attachments;
CREATE POLICY "Company members update attachments" ON public.activity_attachments
  FOR UPDATE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (
      (SELECT public.current_client_id()) IS NULL
      AND EXISTS (SELECT 1 FROM public.service_reports r WHERE r.id = activity_attachments.activity_id AND r.company_id = public.current_company_id())
      AND (
        NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_roles.user_id = auth.uid() AND user_roles.role = 'technician'::public.app_role)
        OR user_id = auth.uid()
        OR public.is_technician_on_activity(activity_id)
      )
    )
  );

DROP POLICY IF EXISTS "Company members delete attachments" ON public.activity_attachments;
CREATE POLICY "Company members delete attachments" ON public.activity_attachments
  FOR DELETE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

-- -----------------------------------------------------------------------------
-- client_payments: cliente lê os pagamentos das próprias OS; só a equipe grava.
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Company members view client_payments" ON public.client_payments;
CREATE POLICY "Company members view client_payments" ON public.client_payments
  FOR SELECT TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (
      company_id = public.current_company_id()
      AND (
        (SELECT public.current_client_id()) IS NULL
        OR EXISTS (SELECT 1 FROM public.service_reports r WHERE r.id = client_payments.activity_id)
      )
    )
  );

DROP POLICY IF EXISTS "Company members insert client_payments" ON public.client_payments;
CREATE POLICY "Company members insert client_payments" ON public.client_payments
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND (
      public.is_master(auth.uid())
      OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
    )
  );

DROP POLICY IF EXISTS "Company members update client_payments" ON public.client_payments;
CREATE POLICY "Company members update client_payments" ON public.client_payments
  FOR UPDATE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

DROP POLICY IF EXISTS "Company members delete client_payments" ON public.client_payments;
CREATE POLICY "Company members delete client_payments" ON public.client_payments
  FOR DELETE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

-- -----------------------------------------------------------------------------
-- clients: cliente lê só o próprio cadastro; só a equipe grava.
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Company members view clients" ON public.clients;
CREATE POLICY "Company members view clients" ON public.clients
  FOR SELECT TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (
      company_id = public.current_company_id()
      AND ((SELECT public.current_client_id()) IS NULL OR id = (SELECT public.current_client_id()))
    )
  );

DROP POLICY IF EXISTS "Company members insert clients" ON public.clients;
CREATE POLICY "Company members insert clients" ON public.clients
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND (
      public.is_master(auth.uid())
      OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
    )
  );

DROP POLICY IF EXISTS "Company members update clients" ON public.clients;
CREATE POLICY "Company members update clients" ON public.clients
  FOR UPDATE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

DROP POLICY IF EXISTS "Company members delete clients" ON public.clients;
CREATE POLICY "Company members delete clients" ON public.clients
  FOR DELETE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

-- -----------------------------------------------------------------------------
-- Dados internos da prestadora: só a equipe (login de cliente não vê nem grava)
-- -----------------------------------------------------------------------------

-- technicians (têm valor de hora/KM; o portal usa list_company_technician_names)
DROP POLICY IF EXISTS "Company members view technicians" ON public.technicians;
CREATE POLICY "Company members view technicians" ON public.technicians
  FOR SELECT TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

DROP POLICY IF EXISTS "Company members insert technicians" ON public.technicians;
CREATE POLICY "Company members insert technicians" ON public.technicians
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND (
      public.is_master(auth.uid())
      OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
    )
  );

DROP POLICY IF EXISTS "Company members update technicians" ON public.technicians;
CREATE POLICY "Company members update technicians" ON public.technicians
  FOR UPDATE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

DROP POLICY IF EXISTS "Company members delete technicians" ON public.technicians;
CREATE POLICY "Company members delete technicians" ON public.technicians
  FOR DELETE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

-- technician_payments
DROP POLICY IF EXISTS "Company members view tech_payments" ON public.technician_payments;
CREATE POLICY "Company members view tech_payments" ON public.technician_payments
  FOR SELECT TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

DROP POLICY IF EXISTS "Company members insert tech_payments" ON public.technician_payments;
CREATE POLICY "Company members insert tech_payments" ON public.technician_payments
  FOR INSERT TO authenticated
  WITH CHECK (
    auth.uid() = user_id
    AND (
      public.is_master(auth.uid())
      OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
    )
  );

DROP POLICY IF EXISTS "Company members update tech_payments" ON public.technician_payments;
CREATE POLICY "Company members update tech_payments" ON public.technician_payments
  FOR UPDATE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

DROP POLICY IF EXISTS "Company members delete tech_payments" ON public.technician_payments;
CREATE POLICY "Company members delete tech_payments" ON public.technician_payments
  FOR DELETE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

-- allowed_emails (lista de e-mails autorizados da empresa)
DROP POLICY IF EXISTS "View allowed emails by scope" ON public.allowed_emails;
CREATE POLICY "View allowed emails by scope" ON public.allowed_emails
  FOR SELECT TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

-- admin_payments (cobrança do plano do SaaS)
DROP POLICY IF EXISTS "Admins view their company admin_payments" ON public.admin_payments;
CREATE POLICY "Admins view their company admin_payments" ON public.admin_payments
  FOR SELECT TO authenticated
  USING (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL);

-- commercial_quotes
DROP POLICY IF EXISTS "Company members manage commercial_quotes" ON public.commercial_quotes;
CREATE POLICY "Company members manage commercial_quotes" ON public.commercial_quotes
  FOR ALL TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  )
  WITH CHECK (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

DROP POLICY IF EXISTS "Company members view commercial_quotes" ON public.commercial_quotes;
CREATE POLICY "Company members view commercial_quotes" ON public.commercial_quotes
  FOR SELECT TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

-- inventory_items
DROP POLICY IF EXISTS "Company members manage inventory_items" ON public.inventory_items;
CREATE POLICY "Company members manage inventory_items" ON public.inventory_items
  FOR ALL TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  )
  WITH CHECK (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

DROP POLICY IF EXISTS "Company members view inventory_items" ON public.inventory_items;
CREATE POLICY "Company members view inventory_items" ON public.inventory_items
  FOR SELECT TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

-- inventory_movements
DROP POLICY IF EXISTS "Company members view inventory_movements" ON public.inventory_movements;
CREATE POLICY "Company members view inventory_movements" ON public.inventory_movements
  FOR SELECT TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

DROP POLICY IF EXISTS "Company members insert inventory_movements" ON public.inventory_movements;
CREATE POLICY "Company members insert inventory_movements" ON public.inventory_movements
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

DROP POLICY IF EXISTS "Company members update inventory_movements" ON public.inventory_movements;
CREATE POLICY "Company members update inventory_movements" ON public.inventory_movements
  FOR UPDATE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

DROP POLICY IF EXISTS "Company members delete inventory_movements" ON public.inventory_movements;
CREATE POLICY "Company members delete inventory_movements" ON public.inventory_movements
  FOR DELETE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

-- requisitions
DROP POLICY IF EXISTS "Company members view requisitions" ON public.requisitions;
CREATE POLICY "Company members view requisitions" ON public.requisitions
  FOR SELECT TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

DROP POLICY IF EXISTS "Company members insert requisitions" ON public.requisitions;
CREATE POLICY "Company members insert requisitions" ON public.requisitions
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

DROP POLICY IF EXISTS "Company members update requisitions" ON public.requisitions;
CREATE POLICY "Company members update requisitions" ON public.requisitions
  FOR UPDATE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

DROP POLICY IF EXISTS "Company members delete requisitions" ON public.requisitions;
CREATE POLICY "Company members delete requisitions" ON public.requisitions
  FOR DELETE TO authenticated
  USING (
    public.is_master(auth.uid())
    OR (company_id = public.current_company_id() AND (SELECT public.current_client_id()) IS NULL)
  );

-- requisition_quotes: antes 'true' para qualquer usuário logado de qualquer
-- empresa. Agora segue a requisição (que já passa pelo RLS acima).
DROP POLICY IF EXISTS "Permitir tudo em requisition_quotes para autenticados" ON public.requisition_quotes;
DROP POLICY IF EXISTS "Company members manage requisition_quotes" ON public.requisition_quotes;
CREATE POLICY "Company members manage requisition_quotes" ON public.requisition_quotes
  FOR ALL TO authenticated
  USING (EXISTS (SELECT 1 FROM public.requisitions r WHERE r.id = requisition_quotes.requisition_id))
  WITH CHECK (EXISTS (SELECT 1 FROM public.requisitions r WHERE r.id = requisition_quotes.requisition_id));

-- preventive_payments / technician_monthly_closures (leitura)
DROP POLICY IF EXISTS "Users can view preventive payments of their company" ON public.preventive_payments;
CREATE POLICY "Users can view preventive payments of their company" ON public.preventive_payments
  FOR SELECT TO authenticated
  USING (
    company_id IN (SELECT user_roles.company_id FROM public.user_roles WHERE user_roles.user_id = auth.uid())
    AND (SELECT public.current_client_id()) IS NULL
  );

DROP POLICY IF EXISTS "Users can view technician closures of their company" ON public.technician_monthly_closures;
CREATE POLICY "Users can view technician closures of their company" ON public.technician_monthly_closures
  FOR SELECT TO authenticated
  USING (
    company_id IN (SELECT user_roles.company_id FROM public.user_roles WHERE user_roles.user_id = auth.uid())
    AND (SELECT public.current_client_id()) IS NULL
  );

-- agenda_events (guarda também status de OS, exigências por cliente e docs de técnicos)
DROP POLICY IF EXISTS "Users can view agenda events from their company" ON public.agenda_events;
CREATE POLICY "Users can view agenda events from their company" ON public.agenda_events
  FOR SELECT TO authenticated
  USING (
    company_id IN (SELECT user_roles.company_id FROM public.user_roles WHERE user_roles.user_id = auth.uid())
    AND (SELECT public.current_client_id()) IS NULL
  );

DROP POLICY IF EXISTS "Users can insert agenda events for their company" ON public.agenda_events;
CREATE POLICY "Users can insert agenda events for their company" ON public.agenda_events
  FOR INSERT TO authenticated
  WITH CHECK (
    company_id IN (SELECT user_roles.company_id FROM public.user_roles WHERE user_roles.user_id = auth.uid())
    AND (SELECT public.current_client_id()) IS NULL
  );

DROP POLICY IF EXISTS "Users can update agenda events for their company" ON public.agenda_events;
CREATE POLICY "Users can update agenda events for their company" ON public.agenda_events
  FOR UPDATE TO authenticated
  USING (
    company_id IN (SELECT user_roles.company_id FROM public.user_roles WHERE user_roles.user_id = auth.uid())
    AND (SELECT public.current_client_id()) IS NULL
  );

DROP POLICY IF EXISTS "Users can delete agenda events for their company" ON public.agenda_events;
CREATE POLICY "Users can delete agenda events for their company" ON public.agenda_events
  FOR DELETE TO authenticated
  USING (
    company_id IN (SELECT user_roles.company_id FROM public.user_roles WHERE user_roles.user_id = auth.uid())
    AND (SELECT public.current_client_id()) IS NULL
  );

DROP POLICY IF EXISTS "Users can manage participants for events in their company" ON public.agenda_event_participants;
CREATE POLICY "Users can manage participants for events in their company" ON public.agenda_event_participants
  FOR ALL TO authenticated
  USING (
    (SELECT public.current_client_id()) IS NULL
    AND event_id IN (SELECT agenda_events.id FROM public.agenda_events WHERE agenda_events.company_id IN (SELECT user_roles.company_id FROM public.user_roles WHERE user_roles.user_id = auth.uid()))
  );

DROP POLICY IF EXISTS "Users can view participants for events in their company" ON public.agenda_event_participants;
CREATE POLICY "Users can view participants for events in their company" ON public.agenda_event_participants
  FOR SELECT TO authenticated
  USING (
    (SELECT public.current_client_id()) IS NULL
    AND event_id IN (SELECT agenda_events.id FROM public.agenda_events WHERE agenda_events.company_id IN (SELECT user_roles.company_id FROM public.user_roles WHERE user_roles.user_id = auth.uid()))
  );

DROP POLICY IF EXISTS "Users can manage completions for events in their company" ON public.agenda_task_completions;
CREATE POLICY "Users can manage completions for events in their company" ON public.agenda_task_completions
  FOR ALL TO authenticated
  USING (
    (SELECT public.current_client_id()) IS NULL
    AND event_id IN (SELECT agenda_events.id FROM public.agenda_events WHERE agenda_events.company_id IN (SELECT user_roles.company_id FROM public.user_roles WHERE user_roles.user_id = auth.uid()))
  );

DROP POLICY IF EXISTS "Users can view completions for events in their company" ON public.agenda_task_completions;
CREATE POLICY "Users can view completions for events in their company" ON public.agenda_task_completions
  FOR SELECT TO authenticated
  USING (
    (SELECT public.current_client_id()) IS NULL
    AND event_id IN (SELECT agenda_events.id FROM public.agenda_events WHERE agenda_events.company_id IN (SELECT user_roles.company_id FROM public.user_roles WHERE user_roles.user_id = auth.uid()))
  );

-- -----------------------------------------------------------------------------
-- Storage: anexos das OS (bucket activity-attachments)
-- As políticas "Users … own activity files" liberavam leitura, troca e exclusão
-- de QUALQUER arquivo do bucket para qualquer usuário logado. Saem. O acesso
-- passa a seguir o registro em activity_attachments (que passa pelo RLS da OS):
-- login de cliente só abre anexos das próprias OS.
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Users read own activity files" ON storage.objects;
DROP POLICY IF EXISTS "Users update own activity files" ON storage.objects;
DROP POLICY IF EXISTS "Users delete own activity files" ON storage.objects;

DROP POLICY IF EXISTS "Users upload own activity files" ON storage.objects;
CREATE POLICY "Users upload own activity files" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'activity-attachments'
    AND (auth.uid())::text = (storage.foldername(name))[1]
    AND (SELECT public.current_client_id()) IS NULL
  );

DROP POLICY IF EXISTS "Company members upload activity-attachments" ON storage.objects;
CREATE POLICY "Company members upload activity-attachments" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'activity-attachments'
    AND auth.uid() = owner
    AND (
      public.is_master(auth.uid())
      OR (name LIKE (public.current_company_id())::text || '/%' AND (SELECT public.current_client_id()) IS NULL)
    )
  );

DROP POLICY IF EXISTS "Company members read activity-attachments" ON storage.objects;
CREATE POLICY "Company members read activity-attachments" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'activity-attachments'
    AND (
      public.is_master(auth.uid())
      OR EXISTS (SELECT 1 FROM public.activity_attachments aa WHERE aa.storage_path = objects.name)
      OR (
        (SELECT public.current_client_id()) IS NULL
        AND (
          owner = auth.uid()
          OR name LIKE (public.current_company_id())::text || '/%'
          OR (name LIKE 'clients/%' AND EXISTS (SELECT 1 FROM public.clients c WHERE (c.id)::text = split_part(objects.name, '/', 2) AND c.company_id = public.current_company_id()))
        )
      )
    )
  );

DROP POLICY IF EXISTS "Company members update activity-attachments" ON storage.objects;
CREATE POLICY "Company members update activity-attachments" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'activity-attachments'
    AND (
      public.is_master(auth.uid())
      OR (
        (SELECT public.current_client_id()) IS NULL
        AND (
          owner = auth.uid()
          OR name LIKE (public.current_company_id())::text || '/%'
          OR EXISTS (SELECT 1 FROM public.activity_attachments aa WHERE aa.storage_path = objects.name)
        )
      )
    )
  )
  WITH CHECK (
    bucket_id = 'activity-attachments'
    AND (
      public.is_master(auth.uid())
      OR (
        (SELECT public.current_client_id()) IS NULL
        AND (
          owner = auth.uid()
          OR name LIKE (public.current_company_id())::text || '/%'
          OR EXISTS (SELECT 1 FROM public.activity_attachments aa WHERE aa.storage_path = objects.name)
        )
      )
    )
  );

DROP POLICY IF EXISTS "Company members delete activity-attachments" ON storage.objects;
CREATE POLICY "Company members delete activity-attachments" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'activity-attachments'
    AND (
      public.is_master(auth.uid())
      OR (
        (SELECT public.current_client_id()) IS NULL
        AND (
          owner = auth.uid()
          OR name LIKE (public.current_company_id())::text || '/%'
          OR EXISTS (SELECT 1 FROM public.activity_attachments aa WHERE aa.storage_path = objects.name)
          OR (name LIKE 'clients/%' AND EXISTS (SELECT 1 FROM public.clients c WHERE (c.id)::text = split_part(objects.name, '/', 2) AND c.company_id = public.current_company_id()))
        )
      )
    )
  );

-- -----------------------------------------------------------------------------
-- Storage: arquivos de cotação (bucket quotes). Antes: tudo liberado para
-- qualquer usuário logado. Agora: o arquivo fica em '<requisição>/…' e segue a
-- requisição (RLS de requisitions: só a equipe da empresa).
-- -----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Permitir tudo em quotes para autenticados" ON storage.objects;
DROP POLICY IF EXISTS "Company members manage quotes files" ON storage.objects;
CREATE POLICY "Company members manage quotes files" ON storage.objects
  FOR ALL TO authenticated
  USING (
    bucket_id = 'quotes'
    AND EXISTS (SELECT 1 FROM public.requisitions r WHERE (r.id)::text = split_part(objects.name, '/', 1))
  )
  WITH CHECK (
    bucket_id = 'quotes'
    AND EXISTS (SELECT 1 FROM public.requisitions r WHERE (r.id)::text = split_part(objects.name, '/', 1))
  );
