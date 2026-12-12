BEGIN;

-- Parse only CRM excerpts; invalid historical payloads must not break the list.
CREATE FUNCTION public.gestion_crm_json(value text) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
BEGIN
  RETURN value::jsonb;
EXCEPTION WHEN data_exception THEN
  RETURN NULL;
END;
$$;

CREATE FUNCTION public.gestion_crm_date(value text) RETURNS date
LANGUAGE plpgsql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
BEGIN
  IF value ~ '^[0-9]{2}/[0-9]{2}/[0-9]{4}$' THEN
    value := substr(value, 7, 4) || '-' || substr(value, 4, 2) || '-' || substr(value, 1, 2);
  END IF;
  IF value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    RETURN make_date(substr(value, 1, 4)::integer, substr(value, 6, 2)::integer, substr(value, 9, 2)::integer);
  END IF;
  RETURN NULL;
EXCEPTION WHEN data_exception THEN
  RETURN NULL;
END;
$$;

CREATE INDEX "InsuranceContract_productType_createdAt_id_idx" ON "InsuranceContract" ("productType", "createdAt", "id");
CREATE INDEX "Document_type_createdAt_id_idx" ON "Document" ("type", "createdAt", "id");
CREATE INDEX "Document_userId_type_idx" ON "Document" ("userId", "type");
CREATE INDEX "PendingSignature_userId_contractNumero_createdAt_idx" ON "PendingSignature" ("userId", "contractNumero", "createdAt");
CREATE INDEX "ContractLifecyclePayment_contractId_status_idx" ON "ContractLifecyclePayment" ("contractId", "status");
CREATE INDEX "Payment_userId_status_idx" ON "Payment" ("userId", "status");
CREATE INDEX "DevisDraft_produit_expiresAt_idx" ON "DevisDraft" ("produit", "expiresAt");

COMMIT;
