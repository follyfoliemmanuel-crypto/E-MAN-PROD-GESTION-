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
