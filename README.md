# E-MAN PROD — Gestion d'imprimerie

Application de gestion **séparée** du site du siège : tableau de bord, commandes d'impression, clients,
devis & factures (PDF), paiements, stock & matières, paramètres et utilisateurs.
Le **siège (Baguida)** et l'**annexe (Agbavi Yésuvito)** sont gérés dans la même base : chaque commande,
facture, paiement et article de stock est rattaché à un site.

Technique : React + Vite (interface), fonctions Vercel `/api/*` (11 fonctions), PostgreSQL (Neon).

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

## Comptes

Site privé, sans inscription libre. La page d'accueil a deux onglets :
- **Se connecter** : pour les personnes qui ont déjà un compte.
- **Installation** : crée un compte gérant, le premier ou un suivant. Le code `SETUP_CODE` est toujours demandé en ligne. Ne le donnez qu'à un futur gérant ; changez-le dans Vercel (puis redéployez) s'il a circulé, ou supprimez-le pour fermer l'installation.

Les autres membres (accueil, atelier, facturation) sont ajoutés par un gérant dans **Paramètres › Utilisateurs & rôles**.

## Classeurs Excel

Menu **Classeurs Excel** :
- **Exporter** (gérant, facturation) : commandes, factures, paiements, stock, clients, ou classeur complet avec une feuille Résumé par site. Totaux et soldes sont de vraies formules.
- **Importer** (gérant) : clients, stock, commandes, 5 000 lignes par import. Les colonnes sont reconnues, une vérification est affichée avant d'enregistrer, et réimporter le même fichier ne crée pas de doublon. Format .xlsx (pas l'ancien .xls).
- **Calculer** : ouvre n'importe quel classeur pour ses totaux et regroupements, sans rien enregistrer.

## Rapport d'activités du vendredi 20h

Semaine du samedi au vendredi : encaissements, facturation, commandes, sites, équipe, retards, stock. Consultable dans **Rapports d'activités** (gérant), en PDF et en Excel.
- Sur un PC : créé à 20h si le serveur est ouvert, sinon au prochain démarrage.
- En ligne : tâche planifiée Vercel (`vercel.json`). Ajoutez la variable `CRON_SECRET` (16 caractères minimum, valeur longue au hasard). Avec l'offre gratuite de Vercel, l'exécution peut tomber n'importe quand entre 20h et 21h.
- **Recalculer** met à jour un rapport après une correction.

## Garde-fous dans la base

Ces règles sont appliquées par PostgreSQL lui-même, même en cas de bug ou de double clic :
une seule facture active par commande et par devis ; facture émise, lignes et paiements figés ; stock jamais négatif ; journal en écriture seule.

## Sécurité

- Mots de passe hachés (scrypt), sessions en base, cookie `HttpOnly; Secure; SameSite=Lax` — rien dans localStorage.
- Rôle et site lus **en base** à chaque requête ; jamais fournis par le navigateur.
- Protection CSRF (en-tête obligatoire + contrôle de l'origine), limite de tentatives de connexion, en-têtes de sécurité (CSP, HSTS…).
- Mot de passe provisoire : aucun accès aux données tant qu'il n'est pas remplacé (contrôlé côté serveur).
- Changer le rôle d'une personne, la désactiver ou réinitialiser son mot de passe ferme ses sessions.

## Utiliser sur un PC (sans Internet)

Double-cliquez sur `Lancer-serveur.bat` (ou `npm install` puis `npm run dev`), puis ouvrez http://localhost:3000.
Il n'y a rien à configurer : si `DATABASE_URL` n'est pas remplie, l'application démarre sa **base PostgreSQL intégrée**,
crée les tables et affiche l'écran de création du compte gérant.

- Données : dossier `data/base`. **Ne supprimez pas ce dossier.** Il n'est jamais envoyé sur GitHub.
- Sauvegardes : `data/sauvegardes`, à chaque démarrage puis toutes les 6 heures (30 gardées). Copiez-les régulièrement sur une clé USB.
- Sauvegarde à la demande (serveur arrêté) : `npm run db:sauvegarde`
- Restauration (serveur arrêté) : `npm run db:restaurer -- data/sauvegardes/gestion-….tar.gz` ; l'ancienne base est gardée à côté.
- Mot de passe du gérant perdu (serveur arrêté) : `npm run admin -- "Nom Prénom" email@exemple.tg`
- Accessible depuis ce PC uniquement. Pour partager entre le siège et l'annexe, il faut la version en ligne (Neon + Vercel).

Si `DATABASE_URL` est remplie dans `.env`, c'est la base en ligne qui est utilisée ; `npm run db:migrate` la met à jour.
Les deux bases sont indépendantes : les données de l'une ne passent pas dans l'autre.

## Tests

`npm test` : tests de bout en bout sur une base intégrée jetable.
`DATABASE_URL=postgresql://…/gestion_test npm test` : les mêmes sur un serveur PostgreSQL (base **dédiée** dont le nom contient « test », vidée au départ).
"# E-MAN-PROD-GESTION-"
