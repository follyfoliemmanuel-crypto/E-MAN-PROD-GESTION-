-- Garde-fous dans la base elle-même : ils s'appliquent même en cas de bug ou de double clic dans l'application.

-- Une commande ne peut avoir qu'une seule facture active (brouillon ou émise).
CREATE UNIQUE INDEX IF NOT EXISTS docs_une_facture_par_commande ON docs (order_id)
  WHERE kind = 'facture' AND status IN ('brouillon', 'emis') AND order_id IS NOT NULL;
-- Un devis ne donne qu'une commande et qu'une facture active.
CREATE UNIQUE INDEX IF NOT EXISTS orders_une_par_devis ON orders (quote_id) WHERE quote_id IS NOT NULL AND status <> 'annulee';
CREATE UNIQUE INDEX IF NOT EXISTS docs_une_facture_par_devis ON docs (source_quote_id)
  WHERE kind = 'facture' AND status IN ('brouillon', 'emis') AND source_quote_id IS NOT NULL;

-- Un document émis est figé : montants, client, site, numéro et lignes ne changent plus, et il ne se supprime pas.
CREATE OR REPLACE FUNCTION protege_document() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'brouillon' THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'Un document émis ne peut pas être supprimé.' USING ERRCODE = 'EP001'; END IF;
  IF NEW.status = 'brouillon' OR (OLD.status = 'annule' AND NEW.status <> 'annule')
     OR (NEW.kind, NEW.number, NEW.site_id, NEW.client_id, NEW.issue_date, NEW.tva_rate, NEW.subtotal_ht, NEW.tva_amount, NEW.total_ttc)
        IS DISTINCT FROM (OLD.kind, OLD.number, OLD.site_id, OLD.client_id, OLD.issue_date, OLD.tva_rate, OLD.subtotal_ht, OLD.tva_amount, OLD.total_ttc) THEN
    RAISE EXCEPTION 'Un document émis ne peut plus être modifié.' USING ERRCODE = 'EP001';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER docs_protege BEFORE UPDATE OR DELETE ON docs FOR EACH ROW EXECUTE FUNCTION protege_document();

CREATE OR REPLACE FUNCTION protege_lignes() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE st text;
BEGIN
  SELECT status INTO st FROM docs WHERE id = COALESCE(NEW.doc_id, OLD.doc_id);
  IF st IS NOT NULL AND st <> 'brouillon' THEN
    RAISE EXCEPTION 'Les lignes d''un document émis ne peuvent plus être modifiées.' USING ERRCODE = 'EP001';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
CREATE OR REPLACE TRIGGER doc_lines_protege BEFORE INSERT OR UPDATE OR DELETE ON doc_lines FOR EACH ROW EXECUTE FUNCTION protege_lignes();

-- Paiements : jamais supprimés, montant jamais modifié (on annule avec un motif). Journal : écriture seule.
CREATE OR REPLACE FUNCTION protege_paiement() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR NEW.amount <> OLD.amount OR (OLD.cancelled AND NOT NEW.cancelled) THEN
    RAISE EXCEPTION 'Un paiement ne peut être ni supprimé ni modifié, seulement annulé.' USING ERRCODE = 'EP001';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER payments_protege BEFORE UPDATE OR DELETE ON payments FOR EACH ROW EXECUTE FUNCTION protege_paiement();

CREATE OR REPLACE FUNCTION journal_fige() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'Le journal ne peut pas être modifié.' USING ERRCODE = 'EP001'; END $$;
CREATE OR REPLACE TRIGGER audit_fige BEFORE UPDATE OR DELETE ON audit_log FOR EACH ROW EXECUTE FUNCTION journal_fige();

ALTER TABLE stock_items DROP CONSTRAINT IF EXISTS stock_jamais_negatif;
ALTER TABLE stock_items ADD CONSTRAINT stock_jamais_negatif CHECK (quantity >= 0);
