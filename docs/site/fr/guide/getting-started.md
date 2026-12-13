# Pour commencer

Bienvenue sur OmniBot ! Ce guide vous aidera à configurer le bot pour le développement et à comprendre le projet.

## Qu'est-ce qu'OmniBot ?

OmniBot est un **bot Discord modulaire** développé pour la communauté [Graven - Développement](https://discord.gg/graven). Chaque fonctionnalité est un **module** autonome qui est auto-découvert au démarrage et peut être installé ou désinstallé **par serveur Discord** via `/modules`. Les modules déclarent leurs propres commandes slash, écouteurs d'événements, gestionnaires d'interactions et un schéma de configuration typé éditable en direct avec `/config <module>`. L'interface entière est traduisible — chaque module peut inclure ses propres fichiers de locale.

Le système central relie le tout — ajouter une fonctionnalité signifie créer un module, sans jamais toucher au bootstrap.

### Technologies utilisées

| Domaine                 | Choix                                                                                    |
| ----------------------- | ---------------------------------------------------------------------------------------- |
| Langage                 | TypeScript (ESM, NodeNext), Node.js 26                                                   |
| API Discord             | discord.js v14                                                                           |
| Base de données         | PostgreSQL 17 via Prisma ORM                                                             |
| Gestionnaire de paquets | pnpm (workspaces : bot + site de doc)                                                    |
| Outillage               | mise (versions d'outils), oxlint + oxfmt (lint/format), lefthook (hooks git), commitlint |
| Tests                   | Vitest (unitaires + intégration)                                                         |
| Journalisation          | pino                                                                                     |
| Lanceur de Dev          | pitchfork (stack complète en une commande : DB + bot)                                    |

---

## Démarrage rapide

### Prérequis

- [mise](https://mise.jdx.dev/) — fixe les versions de Node.js, pnpm et pitchfork. Sans mise, installez **Node.js 26** et **pnpm** manuellement (vérifiez `.mise.toml` pour les versions exactes).
- **Docker** — pour le conteneur PostgreSQL 17.
- Un **token de bot Discord** — créez une application dans le [Discord Developer Portal](https://discord.com/developers/applications), puis allez dans la section Bot et réinitialisez le token. Activez **Message Content Intent** si votre module en a besoin, ainsi que **Server Members Intent** (requis par Server Stats, Anniversaires et Ancienneté : sans lui, ces modules sont écartés au démarrage et `/modules` les montre comme indisponibles). Le recalcul d'ancienneté (`/seniority-admin recompute`) passe par la recherche de messages de Discord, ouverte seulement aux applications qui ont activé **Message Content Intent**.

### Configuration

```bash
# 1. Cloner le dépôt
git clone https://github.com/GravenDev/OmniBot.git
cd OmniBot

# 2. Installer la chaîne d'outils (Node, pnpm, pitchfork)
mise install

# 3. Installer les dépendances et les hooks git
pnpm install

# 4. Créer le fichier d'environnement
cp .env.example .env

# 5. Remplir le fichier .env (voir section Environnement ci-dessous)
```

### Lancement

**Stack complète en une commande (recommandé) :**

```bash
pitchfork start bot    # démarre PostgreSQL, attend qu'il soit prêt, puis lance le bot
pitchfork logs bot     # consulter les logs
pitchfork stop bot db  # tout arrêter
```

Les daemons sont définis dans `pitchfork.toml` — le daemon `bot` dépend de `db` (Docker PostgreSQL).

**Lancement manuel :**

```bash
docker compose up -d    # démarrer PostgreSQL 17
pnpm prisma:migrate     # appliquer les migrations (première exécution uniquement)
pnpm dev                # lancer le bot avec tsx
```

### Environnement

Copiez `.env.example` vers `.env` et remplissez les valeurs :

| Variable        | Description                                                                                                                                                                      |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DISCORD_TOKEN` | Token du bot depuis le Discord Developer Portal                                                                                                                                  |
| `DATABASE_URL`  | Chaîne de connexion PostgreSQL (la valeur par défaut correspond à `compose.yaml`)                                                                                                |
| `POSTGRES_PORT` | Facultatif — port de la base de développement sur l'hôte (`5432` par défaut) : un autre quand un PostgreSQL l'occupe déjà, avec `DATABASE_URL` à l'avenant                       |
| `DEV_GUILD_ID`  | **Développement uniquement** — ID du serveur où les commandes slash sont enregistrées instantanément (les commandes globales mettent ~1h à se propager). Requis pour `pnpm dev`. |

---

## Structure du projet

```
src/
├── index.ts                    # Point d'entrée — séquence de démarrage
├── core/                       # Framework (toujours chargé)
│   ├── boot/                   #   Démarrage : découverte des modules/commandes/écouteurs, tâches
│   ├── dispatch/               #   Routage des interactions, garde-fous et accès
│   ├── guild-modules/          #   /modules : activation, installation, panneau
│   ├── config/                 #   /config : stockage, panneau, éditeurs de valeurs
│   ├── privacy/, pings/        #   /privacy et /pings
│   ├── onboarding/             #   Arrivée sur un serveur
│   └── monitoring/             #   Fichier de santé, heartbeat, Uptime Kuma
├── modules/                    # Modules fonctionnels (un dossier par module)
│   ├── thread-creator/         #   Module exemple : création automatique de fils
│   │   └── i18n/               #     Traductions du module (en.json, fr.json)
│   └── test-config/            #   Dev uniquement : teste tous les types de config
│       └── i18n/               #     Traductions du module (en.json, fr.json)
├── lib/                        # Helpers partagés, rangés par thème (#lib/…)
│   ├── module/                 #   defineModule(), declareCommand(), config, registry…
│   ├── discord/                #   Erreurs Discord, mentions, membres, polyfills…
│   ├── images/                 #   Fiches sur canvas, tableaux, confettis, assets/
│   ├── text/                   #   truncate, formats de nombres, i18n, raccourcis emoji
│   ├── time/                   #   Calendrier local au serveur, durées, délais
│   ├── runtime/                #   Client Prisma, logger Pino, env, files, caches
│   └── testing.ts              #   Faux objets pour les tests
├── prisma/                     # Base de données
│   ├── dbinfo.prisma           #   Configuration du générateur + datasource
│   └── migrations/             #   Fichiers de migration SQL
├── utils/                      # Utilitaires partagés
│   └── colors.ts               #   Constantes de couleurs pour les embeds
└── generated/                  # Client Prisma (auto-généré)
```

---

## Conventions de nommage

Les fichiers utilisent des suffixes pour identifier leur rôle :

| Suffixe         | Rôle                                                       |
| --------------- | ---------------------------------------------------------- |
| `*.module.ts`   | Définition du module (ex. `thread-creator.module.ts`)      |
| `*.config.ts`   | Schéma de configuration (ex. `thread-creator.config.ts`)   |
| `*.command.ts`  | Commande slash (ex. `saluer.command.ts`)                   |
| `*.listener.ts` | Écouteur d'événement (ex. `message-create.listener.ts`)    |
| `*.button.ts`   | Gestionnaire d'interaction bouton                          |
| `*.modal.ts`    | Gestionnaire de soumission de modale                       |
| `*.select.ts`   | Gestionnaire de menu de sélection                          |
| `*.service.ts`  | Service avec état ou dépendances (ex. `config.service.ts`) |
| `tasks.ts`      | Tâches planifiées, un seul fichier à la racine du module   |
| `*.prisma`      | Définition de modèle Prisma                                |
| `i18n/*.json`   | Fichiers de traduction (ex. `en.json`, `fr.json`)          |

---

## Conventions d'import

Les imports entre répertoires utilisent des **subpath imports** avec le préfixe `#`. L'extension `.js` est toujours présente (résolution NodeNext) :

```typescript
import { declareCommand } from "#lib/module/command.js";
import { ConfigType } from "#lib/module/config.js";
import { declareInteractionHandler } from "#lib/module/interaction.js";
import { declareEventListener } from "#lib/module/listener.js";
import { defineModule } from "#lib/module/module.js";
import { declareService } from "#lib/module/service.js";
import prisma from "#lib/runtime/database.js";
import logger from "#lib/runtime/logger.js";
```

Les imports vers le dossier du module et ses sous-dossiers restent relatifs ; tout le reste passe par `#…`, jamais par `../` :

```typescript
import maCommande from "./commands/ma-commande.command.js";
```

---

## Commandes courantes

```bash
pnpm dev                  # Lancer le bot avec tsx (développement)
pnpm build                # prisma:generate + tsc → dist/
pnpm test                 # Lancer toute la suite de tests (unitaire + intégration)
pnpm test:unit            # Tests unitaires uniquement
pnpm test:integration     # Tests d'intégration uniquement
pnpm format               # oxfmt + oxlint --fix

# Base de données
pnpm prisma:generate      # Générer le client Prisma
pnpm prisma:migrate       # Créer et appliquer une migration
pnpm prisma:studio        # Ouvrir Prisma Studio (interface graphique)

# Site de documentation (VitePress)
pnpm --filter omnibot-docs dev    # Démarrer le serveur de doc en dev
pnpm --filter omnibot-docs build  # Construire le site statique de doc
```

---

## Prochaines étapes

- [Architecture](./architecture) — Comprendre le fonctionnement interne du bot
- [Créer un module](./creating-a-module) — Construire votre premier module
- [Contribuer](./contributing) — Apprendre à contribuer au projet
