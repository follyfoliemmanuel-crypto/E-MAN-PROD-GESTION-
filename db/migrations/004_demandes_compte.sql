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
