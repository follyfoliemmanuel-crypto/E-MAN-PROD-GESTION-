# E-MAN PROD — Gestion d'imprimerie

Application de gestion **séparée** du site du siège : tableau de bord, commandes d'impression, clients,
devis & factures (PDF), paiements, stock & matières, paramètres et utilisateurs.
Le **siège (Baguida)** et l'**annexe (Agbavi Yésuvito)** sont gérés dans la même base : chaque commande,
facture, paiement et article de stock est rattaché à un site.

Technique : React + Vite (interface), fonctions Vercel `/api/*` (8 fonctions), PostgreSQL (Neon).

## Déployer (Neon + Vercel)

1. **Base de données** — dans Neon, créez un **nouveau projet** (ne réutilisez pas la base du siège).
   Copiez la chaîne de connexion **« Pooled connection »**.
2. **Tables** — Neon › SQL Editor : collez tout le contenu de `db/install.sql` puis *Run*.
   (Le script peut être relancé sans danger.)
3. **Vercel** — importez ce dossier (dépôt GitHub dédié) comme nouveau projet. Framework : *Vite* (détecté).
   Variables d'environnement (Production) :
   - `DATABASE_URL` = la chaîne « pooled » de Neon ;
   - `SETUP_CODE` = un code long de votre choix (sert une seule fois, pour créer le compte gérant).
4. **Déployez**, ouvrez l'adresse : l'écran **Installation** demande le code, votre nom, e-mail et mot de passe.
   Une fois le gérant créé, l'installation est verrouillée (vous pouvez ensuite retirer `SETUP_CODE`).
5. **Paramètres** : complétez l'entreprise (NIF, RCCM…), la TVA et les préfixes, puis créez les comptes de l'équipe
   (Paramètres › Utilisateurs). Un mot de passe provisoire s'affiche une seule fois ; la personne le change à sa première connexion.

## Rôles

| Rôle | Accès |
|---|---|
| Gérant | Tout, y compris paramètres, utilisateurs, annulation de paiements |
| Responsable devis & facturation | Clients, commandes, devis, factures, paiements |
| Accueil / secrétariat | Clients, commandes, devis, encaissements (pas de factures) |
| Chef d'atelier | Commandes **sans les montants**, statuts de production, stock |

Un utilisateur peut être limité à **un site** (il ne voit alors que les données de ce site) ou avoir accès aux deux.

## Règles de gestion

- **Numérotation annuelle sans trou ni doublon** : `CMD-2026-0001`, `FAC-2026-0001`, `DEV-2026-0001` (préfixes modifiables).
- **Brouillons** sans numéro ; le numéro est attribué à l'émission. Une facture émise ne se modifie plus : on l'annule (si aucun paiement) et on en refait une.
- **TVA** calculée sur le total HT (18 % par défaut, désactivable).
- **Acomptes** : saisis sur la commande, ils sont déduits automatiquement de la facture à son émission.
- **Statut de paiement calculé** à partir des paiements : Impayée, Partielle, En retard (échéance dépassée), Payée.
- **Paiements jamais supprimés** : seul le gérant peut les annuler, avec un motif (historisé).
- **Stock** : entrées (coût moyen pondéré), sorties (liées ou non à une commande, jamais en dessous de zéro), ajustements d'inventaire avec motif. Alerte quand le stock atteint le seuil.
- **Rappels de paiement** : message prêt à envoyer par WhatsApp ou e-mail depuis la facture.
- **Journal** (`audit_log`) de toutes les créations, modifications et annulations.

## Sécurité

- Mots de passe hachés (scrypt), sessions en base, cookie `HttpOnly; Secure; SameSite=Lax` — rien dans localStorage.
- Rôle et site lus **en base** à chaque requête ; jamais fournis par le navigateur.
- Protection CSRF (en-tête obligatoire + contrôle de l'origine), limite de tentatives de connexion, en-têtes de sécurité (CSP, HSTS…).
- Changer le rôle d'une personne, la désactiver ou réinitialiser son mot de passe ferme ses sessions.

## Travailler en local

```bash
npm install
cp .env.example .env        # renseignez DATABASE_URL et SETUP_CODE
npm run db:migrate          # ou collez db/install.sql dans Neon
npm run build && npm run dev   # http://localhost:3000
```
Pour un compte gérant en ligne de commande : `npm run admin -- "Nom Prénom" email@exemple.tg`.

Tests de bout en bout (sur une base **dédiée** dont le nom contient « test », vidée au départ) :
`DATABASE_URL=postgresql://…/gestion_test npm test`
"# E-MAN-PROD-GESTION-" 
