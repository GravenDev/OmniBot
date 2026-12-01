# Architecture

Cette page explique le fonctionnement interne d'OmniBot. Comprendre cela vous aidera à créer de meilleurs modules et à résoudre les problèmes.

## Séquence de démarrage

Au démarrage du bot (`src/index.ts`), la séquence suivante est exécutée :

```
1. Vérification de la base de données
   └─ prisma.$queryRaw`SELECT 1`
   └─ sort avec une erreur si la DB est indisponible

2. Initialisation i18n
   └─ initI18n() — initialise le moteur i18next avec support de la locale de repli
   └─ loadModuleI18n("core") — charge les fichiers de traduction du cœur (en.json, fr.json)

3. Découverte des modules
   └─ loadModules("./modules")
   └─ parcourt chaque sous-dossier de src/modules/
   └─ importe le fichier *.module.ts
   └─ ignore les modules devOnly en production

4. Agrégation des intentions
   └─ fetchApplicationFlags() — lit les intentions privilégiées accordées à l'application
   └─ écarte (avec un avertissement) les modules qui exigent une intention privilégiée non accordée
   └─ collecte les GatewayIntentBits des modules restants
   └─ crée le client Discord avec l'union de toutes les intentions

5. Gestionnaire ClientReady (asynchrone)
   ├─ startHeartbeat() — santé toutes les 30 s vers le fichier du healthcheck
   │   Docker (en production) et vers Uptime Kuma (si UPTIME_KUMA_PUSH_URL est
   │   défini), voir src/core/monitoring/
   ├─ Pour chaque module :
   │   ├─ module.onLoad(client, registry)
   │   └─ loadModuleEvents(client, module)
   ├─ registerCoreDeclarations(coreModule.registry)
   ├─ syncCommands(client, modules)
   │   ├─ Mode dev : PUT groupé sur DEV_GUILD_ID
   │   └─ Mode prod : commandes guild versionnées + commandes globales du cœur
   └─ loadGlobalEvents(client)

6. Connexion
   ├─ clearHealthFile() — supprime un fichier de santé laissé par un plantage
   └─ client.login(token)

7. Gestionnaires d'arrêt
   └─ SIGTERM / SIGINT → arrêt du heartbeat + clearHealthFile()
      + client.destroy() + prisma.$disconnect()
```

## Organisation du cœur

Le cœur (`src/core/`) est rangé par fonctionnalité, chacune organisée comme un module (voir [Créer un module](./creating-a-module)) : les points d'entrée dans `commands/`, `interactions/` et `listeners/`, les services par lesquels le reste du code l'atteint dans `services/` en `*.service.ts`, ses modèles Prisma dans un fichier `*.prisma` à sa racine, et le reste de son code à sa racine aussi, comme le `messages.ts` qui met en page ses panneaux. Contrairement à celui d'un module, ce code n'est pas toujours pur : `config/config-edit.ts` enregistre les valeurs par le service de config, `guild-modules/module-installer.ts` installe et désinstalle un module sur un serveur. Ce que plusieurs fonctionnalités partagent reste à la racine du cœur. Deux exceptions vivent dans `boot/`, que les autres fonctionnalités lisent : `command-loader.ts` enregistre les commandes auprès de Discord au démarrage mais aussi pour un serveur en cours de route, quand `guild-modules/module-installer.ts` installe ou désinstalle un module ou que le bot rejoint un serveur ; et `intent-guard.ts` nomme les réglages du portail développeur, que le panneau de `/modules` affiche quand il manque un intent à un module.

```
src/core/
├── core.module.ts, core.config.ts   # le module du cœur et son schéma de config
├── core-declarations.ts             # ce que le cœur enregistre : commandes, boutons, écouteurs
├── runtime.ts                       # modules chargés et client, partagés à l'exécution
├── error-message.ts                 # quel message montre un appel à Discord en échec
├── core-t.ts                        # les traductions du cœur pour un serveur, réponses éphémères
├── i18n/                            # les textes du cœur (et les noms des modules)
├── boot/                            # démarrage : modules, intents, commandes, écouteurs, tâches
├── dispatch/                        # l'écouteur interactionCreate, son aiguillage, ses contrôles
├── guild-modules/                   # /modules : activation (modules.prisma), installation, panneau et boutons
├── config/                          # /config : stockage (config.prisma), panneau, éditeurs values/
├── privacy/                         # /privacy : suppression des données d'un membre
├── pings/                           # /pings : préférences de mention (mentions.prisma)
├── onboarding/                      # ce qui se passe quand le bot rejoint un serveur, le message de bienvenue
└── monitoring/                      # fichier de santé, battement, Uptime Kuma
```

Un module n'atteint le cœur que par les services que le cœur lui expose, nommés un à un dans `.oxlintrc.json` : `#core/config/services/config.service.js`, `#core/guild-modules/services/module.service.js` et `#core/pings/services/mention.service.js`. Le lint refuse tout autre import `#core/…` depuis un module, autres services du cœur compris : en exposer un aux modules, c'est l'ajouter à cette liste.

## Auto-découverte des modules

Les modules ne sont **pas enregistrés manuellement**. Le chargeur (`src/core/boot/module-loader.ts`) les découvre automatiquement :

1. Liste tous les sous-dossiers de `src/modules/`
2. Pour chaque dossier, trouve un fichier `*.module.ts` (ou `*.module.js`)
3. Importe dynamiquement le module
4. Valide qu'il a `type: DeclarationType.Module`
5. Retourne un objet `Module` avec son `Registry`

Cela signifie qu'ajouter un nouveau module est aussi simple que de créer un dossier avec un fichier `*.module.ts`. Aucun fichier de configuration à éditer, aucun import à ajouter.

## Registry et motif Declared

Chaque module possède sa propre instance de **Registry** (`src/lib/module/registry.ts`) qui collecte trois types d'artefacts :

- `commands: Declared<Command>[]`
- `listeners: Declared<EventListener>[]`
- `interactionHandlers: Declared<InteractionHandler>[]`

La méthode `register()` utilise une union discriminée — elle vérifie `handler.type` (de l'énumération `DeclarationType`) et pousse dans le tableau approprié.

Chaque fichier importé dynamiquement (commande, écouteur, interaction) est enveloppé avec une fonction `declare*()` qui l'étiquette avec son `DeclarationType`. Cela permet aux chargeurs d'identifier le type d'artefact sans conventions de nommage ni configuration.

```typescript
// Le motif Declared
export enum DeclarationType {
  Module = "module",
  Command = "command",
  Listener = "listener",
  Interaction = "interaction",
  Service = "service",
}
```

## Dispatch centralisé des interactions

Un seul écouteur `interactionCreate` (`src/core/dispatch/listeners/interaction-create.listener.ts`) gère toutes les interactions utilisateur. Il ne fait qu'aiguiller chaque interaction selon son type vers son gestionnaire dans `src/core/dispatch/` (`commands.ts`, `autocomplete.ts`, `components.ts`), qui enchaînent les étapes communes : `routing.ts` (trouver la cible), `gates.ts` (activation du module), `access.ts` (qui peut s'en servir), et répondent par `replyEphemeral` (`src/lib/discord/reply.ts`, réponses éphémères).

```
interactionCreate
├─ isChatInputCommand() ou isContextMenuCommand()
│   ├─ trouver la commande par nom et type dans tous les modules
│   ├─ vérifier l'état d'activation du module (BDD)
│   ├─ si requiresAdmin → vérifier la permission Administrateur
│   ├─ charger la configuration (ConfigProvider)
│   └─ execute(interaction, config)
├─ isAutocomplete()
│   ├─ trouver la commande
│   ├─ si requiresAdmin et pas administrateur → aucune suggestion
│   ├─ vérifier l'activation
│   └─ complete(interaction, config)
├─ isMessageComponent() ou isModalSubmit()
│   ├─ diviser customId sur ":" → préfixe + args
│   ├─ trouver le gestionnaire par préfixe (aucun → réponse éphémère « plus disponible »)
│   ├─ vérifier l'activation du module
│   ├─ exécuter la garde de type (check())
│   ├─ vérifier l'accès ("admin", "everyone" ou { permissions })
│   └─ execute(interaction, args, config)
```

Cette approche centralisée signifie que :

- Les **permissions** sont vérifiées à un seul endroit (`requiresAdmin` sur une commande, le champ requis `access` sur `InteractionHandler`)
- L'**activation du module** est vérifiée automatiquement
- L'**injection de configuration** se fait de manière transparente

## Propagation des commandes

### Mode développement

Quand `NODE_ENV=development`, toutes les commandes (cœur + modules activés) sont enregistrées dans un **PUT unique** sur `DEV_GUILD_ID`. C'est **instantané** — aucun délai de propagation. Chaque redémarrage du bot resynchronise toutes les commandes.

### Mode production

- **Commandes du cœur** (`/modules`, `/config`) : enregistrées **globalement** (~1 heure de propagation).
- **Commandes des modules** : enregistrées **par serveur**. Pour éviter de ré-enregistrer à chaque démarrage, le système utilise le **versionnage** : il compare la version déclarée du module avec `activatedVersion` stockée en base. Les commandes ne sont ré-enregistrées que sur les serveurs où la version diffère.

## Aperçu du système de configuration

Le système de configuration comporte plusieurs couches :

1. **Déclaration du schéma** — Les modules déclarent des schémas typés dans `defineModule({ config: {...} })`
2. **Stockage** — Toutes les configurations sont stockées dans un blob JSON par serveur dans la table `GuildConfiguration`
3. **Cache** — `ConfigService` maintient un cache en mémoire (`configCache`) pour éviter les lectures base de données à chaque interaction
4. **Désérialisation** — Les IDs d'entités (utilisateur, rôle, salon) sont stockés sous forme de chaînes et résolus en objets Discord à la lecture
5. **Localisation** — Les noms et descriptions des champs sont résolus depuis les fichiers i18n du module (avec repli sur les valeurs par défaut en anglais dans le schéma TypeScript)
6. **Interface admin** — `/config <module>` affiche un panneau interactif avec des contrôles d'édition par champ

## Couche service

Contrairement aux modules, **les services ne sont pas auto-découverts**. Un service est une classe dont l'instance est déclarée avec `declareService()` et exportée par défaut (voir [Services](./services)). Vous importez cette instance directement là où vous en avez besoin :

```typescript
import threadCreatorService from "#modules/thread-creator/services/thread-creator.service.js";
```

Cela garde la couche service simple : ni conteneur, ni injection de dépendances.

## Auto-activation des écouteurs

Quand un écouteur de module est enregistré, le chargeur l'enveloppe avec une logique qui :

1. Extrait le `guildId` des arguments de l'événement
2. Recherche l'état d'activation du module dans la base de données
3. Si désactivé → retour silencieux (no-op)
4. Si activé → récupère la configuration et appelle `execute()` avec la config comme dernier argument

Pour les événements qui peuvent se produire en dehors d'un serveur (ex. messages privés), l'écouteur doit gérer les vérifications d'activation manuellement — il n'y a pas de contexte de serveur pour effectuer la recherche.

## Helpers partagés (`#lib`)

`src/lib/` rassemble les helpers que partagent les modules et le core, importés en `#lib/…`. Ils ne portent aucune fonctionnalité, d'où un rangement par thème et non par fonctionnalité :

| Dossier           | Contenu                                                                                                         |
| ----------------- | --------------------------------------------------------------------------------------------------------------- |
| `#lib/module/`    | ce qu'un module déclare : `defineModule`, `declareCommand`, types de configuration, le `Registry`               |
| `#lib/discord/`   | erreurs Discord, mentions coupées, récupération des membres d'un serveur, messages, permissions, `polyfills/`   |
| `#lib/images/`    | bases du canvas, fiches de statistiques, tableaux, cartes de fête et confettis, aperçus, polices dans `assets/` |
| `#lib/text/`      | troncature, formats de nombres, traductions, raccourcis emoji                                                   |
| `#lib/time/`      | calendrier local au serveur, durées, délais                                                                     |
| `#lib/runtime/`   | client Prisma, logger, environnement, files par clé, caches, boucles sur les serveurs                           |
| `#lib/testing.js` | faux objets pour les tests, à la racine                                                                         |

Deux règles de lint (`no-restricted-imports` dans `.oxlintrc.json`) tiennent les couches à part : `src/lib/` n'importe ni le core ni un module, et un module n'importe pas `#lib/module/registry.js` ni `#lib/module/declared.js`, la mécanique de déclaration que lit le core (ses tests le peuvent, pour simuler un registre). Chaque fichier de `src/lib/` a sa ligne dans le tableau Shared helpers d'`AGENTS.md`, vérifié par un test.
