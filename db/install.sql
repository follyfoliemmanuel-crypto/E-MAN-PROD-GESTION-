-- E-MAN PROD Gestion — installation complète (Neon > SQL Editor). Peut être relancé sans danger.

-- ===== 001_init.sql =====
-- E-MAN PROD Gestion : schéma initial (siège + annexe dans la même base).
-- Montants en FCFA entiers (bigint). Quantités en numeric.

CREATE TABLE IF NOT EXISTS sites (
  id          serial PRIMARY KEY,
  code        text NOT NULL UNIQUE,
  name        text NOT NULL,
  address     text NOT NULL DEFAULT '',
  phone       text NOT NULL DEFAULT '',
  active      boolean NOT NULL DEFAULT true,
  created_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO sites (code, name, address, phone) VALUES
  ('siege', 'Siège — Baguida', 'Baguida, Nouveau marché', '+228 91 38 84 05'),
  ('annexe', 'Annexe — Agbavi Yésuvito', 'Agbavi Yésuvito', '+228 78 31 81 41')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO settings (key, value) VALUES
  ('company', '{"name":"E-MAN PROD","slogan":"Centre de formation professionnelle & communication digitale","phone":"+228 91 38 84 05","email":"","address":"Baguida, Nouveau marché — Lomé","nif":"","rccm":"","website":"www.emanprod.tg"}'),
  ('billing', '{"tva_rate":18,"apply_tva":true,"currency":"FCFA","order_prefix":"CMD","invoice_prefix":"FAC","quote_prefix":"DEV","due_days":15,"quote_valid_days":30,"invoice_footer":"Merci pour votre confiance."}')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS users (
  id             serial PRIMARY KEY,
  email          text NOT NULL,
  name           text NOT NULL,
  role           text NOT NULL CHECK (role IN ('gerant','facturation','atelier','accueil')),
  site_id        integer REFERENCES sites(id),           -- NULL = tous les sites
  password_hash  text NOT NULL,
  active         boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT false,
  last_login_at  timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email_uq ON users (lower(email));

CREATE TABLE IF NOT EXISTS sessions (
  id           bigserial PRIMARY KEY,
  token_hash   text NOT NULL UNIQUE,
  user_id      integer NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  user_agent   text NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);

CREATE TABLE IF NOT EXISTS login_attempts (
  id          bigserial PRIMARY KEY,
  key         text NOT NULL,
  ok          boolean NOT NULL,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_attempts_key_idx ON login_attempts (key, at);

CREATE TABLE IF NOT EXISTS counters (
  name   text NOT NULL,
  year   integer NOT NULL,
  value  integer NOT NULL DEFAULT 0,
  PRIMARY KEY (name, year)
);

CREATE TABLE IF NOT EXISTS clients (
  id                 serial PRIMARY KEY,
  kind               text NOT NULL DEFAULT 'pro' CHECK (kind IN ('pro','particulier')),
  name               text NOT NULL,
  contact_name       text NOT NULL DEFAULT '',
  phone              text NOT NULL DEFAULT '',
  email              text NOT NULL DEFAULT '',
  address            text NOT NULL DEFAULT '',
  nif                text NOT NULL DEFAULT '',
  rccm               text NOT NULL DEFAULT '',
  payment_terms_days integer,
  site_id            integer REFERENCES sites(id),       -- site d'origine (informatif)
  archived           boolean NOT NULL DEFAULT false,
  created_by         integer REFERENCES users(id),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS clients_name_idx ON clients (lower(name));

CREATE TABLE IF NOT EXISTS client_notes (
  id          bigserial PRIMARY KEY,
  client_id   integer NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  body        text NOT NULL,
  author_id   integer REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS orders (
  id            serial PRIMARY KEY,
  number        text UNIQUE,                         -- NULL tant que brouillon
  site_id       integer NOT NULL REFERENCES sites(id),
  client_id     integer NOT NULL REFERENCES clients(id),
  order_date    date NOT NULL DEFAULT current_date,
  due_date      date,
  priority      text NOT NULL DEFAULT 'normale' CHECK (priority IN ('normale','urgente')),
  service_type  text NOT NULL,
  material      text NOT NULL DEFAULT '',
  format        text NOT NULL DEFAULT '',
  quantity      numeric(12,2) NOT NULL CHECK (quantity > 0),
  finishing     text NOT NULL DEFAULT '',
  unit_price    bigint NOT NULL CHECK (unit_price >= 0),
  tva_rate      numeric(5,2) NOT NULL DEFAULT 0,
  status        text NOT NULL DEFAULT 'en_attente' CHECK (status IN ('brouillon','en_attente','en_cours','terminee','livree','annulee')),
  workshop_notes text NOT NULL DEFAULT '',
  quote_id      integer,
  created_by    integer REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS orders_site_status_idx ON orders (site_id, status);
CREATE INDEX IF NOT EXISTS orders_client_idx ON orders (client_id);

CREATE TABLE IF NOT EXISTS order_notes (
  id          bigserial PRIMARY KEY,
  order_id    integer NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  body        text NOT NULL,
  author_id   integer REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- Devis et factures
CREATE TABLE IF NOT EXISTS docs (
  id           serial PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('devis','facture')),
  number       text UNIQUE,                          -- NULL tant que brouillon
  site_id      integer NOT NULL REFERENCES sites(id),
  client_id    integer NOT NULL REFERENCES clients(id),
  order_id     integer REFERENCES orders(id),
  issue_date   date NOT NULL DEFAULT current_date,
  due_date     date,
  status       text NOT NULL DEFAULT 'brouillon' CHECK (status IN ('brouillon','emis','accepte','refuse','annule')),
  tva_rate     numeric(5,2) NOT NULL DEFAULT 0,
  subtotal_ht  bigint NOT NULL DEFAULT 0,
  tva_amount   bigint NOT NULL DEFAULT 0,
  total_ttc    bigint NOT NULL DEFAULT 0,
  notes        text NOT NULL DEFAULT '',
  source_quote_id integer REFERENCES docs(id),
  created_by   integer REFERENCES users(id),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS docs_site_kind_idx ON docs (site_id, kind, issue_date);
CREATE INDEX IF NOT EXISTS docs_client_idx ON docs (client_id);
ALTER TABLE orders DROP CONSTRAINT IF EXISTS orders_quote_fk;
ALTER TABLE orders ADD CONSTRAINT orders_quote_fk FOREIGN KEY (quote_id) REFERENCES docs(id);

CREATE TABLE IF NOT EXISTS doc_lines (
  id           bigserial PRIMARY KEY,
  doc_id       integer NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
  position     integer NOT NULL,
  designation  text NOT NULL,
  quantity     numeric(12,2) NOT NULL CHECK (quantity > 0),
  unit_price   bigint NOT NULL CHECK (unit_price >= 0),
  total_ht     bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS doc_lines_doc_idx ON doc_lines (doc_id, position);

CREATE TABLE IF NOT EXISTS doc_notes (
  id          bigserial PRIMARY KEY,
  doc_id      integer NOT NULL REFERENCES docs(id) ON DELETE CASCADE,
  body        text NOT NULL,
  author_id   integer REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS payments (
  id          bigserial PRIMARY KEY,
  site_id     integer NOT NULL REFERENCES sites(id),
  client_id   integer NOT NULL REFERENCES clients(id),
  order_id    integer REFERENCES orders(id),
  invoice_id  integer REFERENCES docs(id),
  amount      bigint NOT NULL CHECK (amount > 0),
  method      text NOT NULL CHECK (method IN ('especes','mobile_money','virement','cheque','carte','autre')),
  paid_at     date NOT NULL DEFAULT current_date,
  reference   text NOT NULL DEFAULT '',
  note        text NOT NULL DEFAULT '',
  cancelled   boolean NOT NULL DEFAULT false,
  cancelled_by integer REFERENCES users(id),
  cancelled_at timestamptz,
  created_by  integer REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now(),
  CHECK (order_id IS NOT NULL OR invoice_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS payments_invoice_idx ON payments (invoice_id) WHERE NOT cancelled;
CREATE INDEX IF NOT EXISTS payments_order_idx ON payments (order_id) WHERE NOT cancelled;

CREATE TABLE IF NOT EXISTS stock_items (
  id               serial PRIMARY KEY,
  site_id          integer NOT NULL REFERENCES sites(id),
  ref              text NOT NULL,
  name             text NOT NULL,
  category         text NOT NULL CHECK (category IN ('papiers','baches_vinyles','encres_toners','finition','dtf_textile','autre')),
  unit             text NOT NULL DEFAULT 'unités',
  quantity         numeric(12,2) NOT NULL DEFAULT 0,
  alert_threshold  numeric(12,2) NOT NULL DEFAULT 0,
  unit_cost        bigint NOT NULL DEFAULT 0,
  last_restock_at  date,
  archived         boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, ref)
);

CREATE TABLE IF NOT EXISTS stock_moves (
  id          bigserial PRIMARY KEY,
  item_id     integer NOT NULL REFERENCES stock_items(id),
  kind        text NOT NULL CHECK (kind IN ('entree','sortie','ajustement')),
  quantity    numeric(12,2) NOT NULL,                -- signé : + entrée, - sortie
  balance     numeric(12,2) NOT NULL,                -- stock après le mouvement
  unit_cost   bigint,
  reason      text NOT NULL DEFAULT '',
  order_id    integer REFERENCES orders(id),
  created_by  integer REFERENCES users(id),
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS stock_moves_item_idx ON stock_moves (item_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_log (
  id          bigserial PRIMARY KEY,
  user_id     integer REFERENCES users(id),
  action      text NOT NULL,
  entity      text NOT NULL,
  entity_id   text,
  data        jsonb,
  at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_entity_idx ON audit_log (entity, entity_id);

CREATE TABLE IF NOT EXISTS schema_migrations (
  name        text PRIMARY KEY,
  applied_at  timestamptz NOT NULL DEFAULT now()
);

-- Soldes calculés (jamais stockés : toujours cohérents avec les paiements)
CREATE OR REPLACE VIEW invoice_balances AS
SELECT d.id, d.site_id, d.client_id, d.order_id, d.number, d.issue_date, d.due_date, d.total_ttc, d.status,
       COALESCE(p.paid, 0) AS paid,
       GREATEST(d.total_ttc - COALESCE(p.paid, 0), 0) AS due,
       CASE WHEN d.status = 'annule' THEN 'annulee'
            WHEN COALESCE(p.paid, 0) >= d.total_ttc THEN 'payee'
            WHEN d.due_date IS NOT NULL AND d.due_date < (now() AT TIME ZONE 'Africa/Lome')::date THEN 'en_retard'
            WHEN COALESCE(p.paid, 0) > 0 THEN 'partielle'
            ELSE 'impayee' END AS pay_status
  FROM docs d
  LEFT JOIN (SELECT invoice_id, sum(amount) AS paid FROM payments WHERE NOT cancelled AND invoice_id IS NOT NULL GROUP BY invoice_id) p ON p.invoice_id = d.id
 WHERE d.kind = 'facture' AND d.status IN ('emis', 'annule');

CREATE OR REPLACE VIEW order_balances AS
SELECT o.id, o.site_id, o.client_id,
       round(o.quantity * o.unit_price)::bigint AS subtotal_ht,
       round(round(o.quantity * o.unit_price) * o.tva_rate / 100)::bigint AS tva_amount,
       (round(o.quantity * o.unit_price) + round(round(o.quantity * o.unit_price) * o.tva_rate / 100))::bigint AS total_ttc,
       COALESCE(p.paid, 0) AS paid
  FROM orders o
  LEFT JOIN (SELECT order_id, sum(amount) AS paid FROM payments WHERE NOT cancelled AND order_id IS NOT NULL GROUP BY order_id) p ON p.order_id = o.id;

INSERT INTO schema_migrations (name) VALUES ('001_init.sql') ON CONFLICT DO NOTHING;

-- ===== 002_garde_fous.sql =====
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

INSERT INTO schema_migrations (name) VALUES ('002_garde_fous.sql') ON CONFLICT DO NOTHING;

-- ===== 003_rapports_performance.sql =====
-- Rapports d'activités hebdomadaires (chaque vendredi à 20h) : une photo par semaine.
CREATE TABLE IF NOT EXISTS reports (
  id            serial PRIMARY KEY,
  period_from   date NOT NULL,
  period_to     date NOT NULL UNIQUE,              -- toujours un vendredi
  data          jsonb NOT NULL,
  generated_at  timestamptz NOT NULL DEFAULT now(),
  generated_by  integer REFERENCES users(id)       -- NULL = automatique
);

-- Index pour garder les listes, les exports et les rapports rapides quand l'historique grossit.
CREATE INDEX IF NOT EXISTS orders_date_idx ON orders (order_date DESC, id DESC);
CREATE INDEX IF NOT EXISTS orders_created_idx ON orders (created_at DESC);
CREATE INDEX IF NOT EXISTS docs_order_idx ON docs (order_id) WHERE order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS payments_date_idx ON payments (paid_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS stock_moves_order_idx ON stock_moves (order_id) WHERE order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS stock_moves_date_idx ON stock_moves (created_at);
CREATE INDEX IF NOT EXISTS audit_at_idx ON audit_log (at);

-- Soldes : chaque document cherche ses paiements par index, au lieu d'additionner tous les paiements à chaque fois.
CREATE OR REPLACE VIEW invoice_balances AS
SELECT d.id, d.site_id, d.client_id, d.order_id, d.number, d.issue_date, d.due_date, d.total_ttc, d.status,
       p.paid,
       GREATEST(d.total_ttc - p.paid, 0) AS due,
       CASE WHEN d.status = 'annule' THEN 'annulee'
            WHEN p.paid >= d.total_ttc THEN 'payee'
            WHEN d.due_date IS NOT NULL AND d.due_date < (now() AT TIME ZONE 'Africa/Lome')::date THEN 'en_retard'
            WHEN p.paid > 0 THEN 'partielle'
            ELSE 'impayee' END AS pay_status
  FROM docs d
  CROSS JOIN LATERAL (SELECT COALESCE(sum(amount), 0) AS paid FROM payments WHERE invoice_id = d.id AND NOT cancelled) p
 WHERE d.kind = 'facture' AND d.status IN ('emis', 'annule');

CREATE OR REPLACE VIEW order_balances AS
SELECT o.id, o.site_id, o.client_id,
       round(o.quantity * o.unit_price)::bigint AS subtotal_ht,
       round(round(o.quantity * o.unit_price) * o.tva_rate / 100)::bigint AS tva_amount,
       (round(o.quantity * o.unit_price) + round(round(o.quantity * o.unit_price) * o.tva_rate / 100))::bigint AS total_ttc,
       p.paid
  FROM orders o
  CROSS JOIN LATERAL (SELECT COALESCE(sum(amount), 0) AS paid FROM payments WHERE order_id = o.id AND NOT cancelled) p;

INSERT INTO schema_migrations (name) VALUES ('003_rapports_performance.sql') ON CONFLICT DO NOTHING;

-- ===== 004_demandes_compte.sql =====
-- Table plus utilisée depuis la version 1.4 (site privé, sans inscription libre). Conservée pour ne rien supprimer.
-- Demandes de compte faites depuis la page de connexion. Aucun accès tant que le gérant n'a pas validé :
-- la ligne « users » n'est créée qu'à la validation, avec le rôle et le site choisis par le gérant.
CREATE TABLE IF NOT EXISTS account_requests (
  id             serial PRIMARY KEY,
  name           text NOT NULL,
  email          text NOT NULL,
  phone          text NOT NULL DEFAULT '',
  site_id        integer REFERENCES sites(id),   -- site où la personne travaille (indicatif)
  password_hash  text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS account_requests_email_uq ON account_requests (lower(email));

INSERT INTO schema_migrations (name) VALUES ('004_demandes_compte.sql') ON CONFLICT DO NOTHING;
