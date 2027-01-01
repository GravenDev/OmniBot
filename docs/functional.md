# Fonctionnement du bot

Documentation du comportement visible par les utilisateurs et administrateurs de serveur Discord.

---

## Arrivée et départ du bot

Quand le bot est invité sur un serveur, ses données sont initialisées et un message de bienvenue est posté dans le salon système (ou envoyé en MP au propriétaire si le salon système est indisponible). Le message pointe vers `/modules` et `/config`. Rien d'autre n'est activé automatiquement : seuls les administrateurs décident quels modules activer.

Quand le bot quitte un serveur, rien n'est effacé : si le bot est réinvité plus tard, la configuration et les modules activés sont restaurés automatiquement (y compris leurs commandes). Si les commandes d'un module ne peuvent pas être réinstallées à ce moment-là, le module reste activé et le bot réessaie à son prochain démarrage.

## Module Core

Toujours actif, non désinstallable. Fournit la gestion des modules pour les administrateurs.

### `/modules` — Gérer les modules du serveur

**Permission requise :** Administrateur

Affiche la liste de tous les modules disponibles avec leur statut sur le serveur (activé/désactivé), leur version activée, et leur description. Chaque module dispose d'un bouton **Activer** (vert) ou **Désactiver** (rouge) qui prend effet immédiatement. La liste affiche 5 modules par page, avec des boutons **Précédent** et **Suivant** quand il y en a plus ; après une activation ou une désactivation, elle reste sur la page du module.

Quand désactiver un module supprimerait des données qu'un administrateur ne peut pas restaurer (des données que chaque membre a saisies lui-même, ou les anciennetés recalculées une à une, qu'un membre parti ou un message supprimé empêchent de retrouver), le panneau laisse d'abord place à un avertissement qui dit ce qui serait supprimé, avec un bouton **Désactiver et supprimer** (rouge) et un bouton **Annuler**. Le module n'est désactivé qu'après la confirmation ; **Annuler** ramène la liste, module toujours activé. Si le bot ne peut pas déterminer ce qui serait supprimé, l'avertissement le dit et demande quand même confirmation. Sans rien à perdre, le bouton **Désactiver** prend effet immédiatement, comme pour les autres modules. Si ces données ne peuvent pas être supprimées, le module reste activé, données comprises, et un message visible du seul administrateur signale l'échec.

Un module qui a besoin d'un intent privilégié (Server Members, Presence ou Message Content) que Discord n'a pas accordé au bot n'est pas chargé et ne fait rien, sur aucun serveur. Il reste dans la liste, à la fin, marqué 🚫 avec un bouton **Indisponible** grisé et le nom de l'intent manquant ; s'il était activé sur le serveur, la liste précise qu'il le reste et garde sa configuration. Ses commandes slash et de menu contextuel encore présentes sur un serveur répondent, en message visible de soi seul, qu'elles sont indisponibles ; les boutons, menus et formulaires de ses anciens messages aussi ; l'autocomplétion de ses commandes reste sans réponse. Son activation et sa configuration sont conservées, même quand on modifie la configuration d'un autre module ; il reprend au premier redémarrage qui suit l'octroi de l'intent. Si le bot a été réinvité sur un serveur pendant que le module était écarté, et que le bot était en ligne à ce moment-là, les commandes du module y sont réinstallées à son retour.

### `/config` — Champs texte

Les fenêtres de saisie de Discord ne convertissent pas les codes d'emoji, contrairement à la zone de message. Un texte saisi dans `/config` (champ texte, élément d'une liste, champ d'un réglage par salon) voit donc ses codes d'emoji connus (`:tada:`, `:birthday:`) remplacés par l'emoji à l'enregistrement. Le reste est gardé tel qu'écrit : le code (`` `:tada:` ``), un lien, un code échappé (`\:tada:`) ou en majuscules, un code collé à un mot (`10:30:00`, `IT:FR:DE`), un nom inconnu, et un emoji du serveur sous son nom (même s'il porte celui d'un emoji standard) ou sa forme complète (`<:nom:id>`). Les textes enregistrés avant ce changement ne sont pas convertis : il suffit de les enregistrer à nouveau.

### `/config` — Réinitialiser des champs

En bas du panneau `/config` d'un module, un bouton **Réinitialiser…** ouvre un sélecteur (éphémère, visible de l'administrateur seul) listant les champs actuellement personnalisés, plus une entrée **Tous les champs**. Les champs choisis sont remis à leur valeur par défaut.

Le bouton est désactivé tant qu'aucun champ n'a été personnalisé (rien à réinitialiser). Réinitialiser un champ retire simplement la valeur enregistrée : il repasse sur le défaut (qui suit alors de nouveau la langue du serveur, cf. plus bas) et son marqueur _(par défaut)_ réapparaît. Les réglages par salon (ci-dessous) n'ont pas de valeur par défaut : ils ne figurent pas dans le sélecteur et ne sont jamais réinitialisés, même par **Tous les champs**.

### `/config` — Réglages par salon

Certains modules portent un réglage par salon (Réactions automatiques, Messages collants). Le panneau `/config` affiche alors les salons configurés (les cinq premiers, puis le nombre restant), et le bouton d'édition ouvre un éditeur éphémère qui liste chaque salon avec sa valeur, sept salons par page, avec trois actions :

- **Ajouter** ouvre un formulaire avec un sélecteur de salon (limité aux types de salons acceptés par le module) et les champs du réglage. Un salon déjà configuré est refusé, pour ne pas écraser son réglage sans le voir : il se change avec **Modifier**.
- **Modifier** ouvre le même formulaire, prérempli, sans le sélecteur de salon.
- **Supprimer** retire le réglage du salon.

Le résultat de chaque action (succès ou raison du refus) s'affiche en tête de l'éditeur, et le panneau public est rafraîchi. Chaque module applique ses propres vérifications (voir sa section). L'éditeur est refusé pour un module désactivé. À l'ouverture, les réglages de salons supprimés depuis sont retirés.

### `/pings` — Ne plus être mentionné

**Permission requise :** aucune

`/pings enabled:False` inscrit le membre sur la liste des personnes que le bot ne mentionne plus dans ses annonces sur ce serveur ; `/pings enabled:True` l'en retire. La liste est propre à chaque serveur et commune à tous les modules. Le nom du membre reste affiché dans les annonces, mais il n'en reçoit plus de notification. La réponse n'est visible que de lui.

### `/privacy delete` — Supprimer ses données

**Permission requise :** aucune

Le bot répond, en message visible du membre seul, par la liste de ce qui sera supprimé et un bouton **Supprimer mes données**. Le bouton efface, sur ce serveur seulement et que les modules y soient activés ou non :

- ses compteurs de Server Stats ;
- au jeu des 4h, son score, son historique de points, ses points du jour, et le dernier message du salon de jeu s'il en est l'auteur ;
- son compte, ses tirages, son rappel et ses cartes du jour RNGdle ;
- le lien vers son joueur Clash of Code : le joueur et ses résultats, venus de CodinGame, restent au classement ;
- son anniversaire ;
- son ancienneté recalculée (`/seniority-admin recompute`) ;
- sa préférence `/pings` ;
- les parties d'échecs dont il a lancé le suivi.

Les signalements ne sont pas touchés : ils restent aux modérateurs jusqu'à leur purge. Si une suppression échoue, les autres ont quand même lieu et le message invite à réessayer.

### Erreurs

Quand une commande ou un bouton échoue, la réponse d'erreur n'est visible que du membre concerné et lui indique quoi faire : relancer la commande, et prévenir un administrateur si le problème persiste. Un bouton, un menu ou un formulaire devenu invalide (module retiré ou qui n'est plus chargé, option de configuration disparue depuis l'affichage du message) invite à relancer la commande pour obtenir un message à jour. Si l'échec vient d'une permission ou d'un accès manquant au bot sur Discord, le message le dit explicitement : un administrateur doit vérifier les permissions du bot sur le serveur et dans le salon.

Une commande réservée aux administrateurs refuse les autres membres par un message visible d'eux seuls, et ne leur propose aucune suggestion d'autocomplétion.

### Noms et avatars dans les images

Les images générées par les modules (classements, profils, statistiques) affichent chaque joueur sous son surnom sur le serveur, avec son avatar de serveur s'il en a un. Si le joueur a quitté le serveur, son nom d'affichage et son avatar Discord globaux sont utilisés à la place. Un nom trop long est écrit plus petit ; sur les fiches (profil, statistiques du serveur), s'il ne tient toujours pas, il est raccourci et terminé par « … ».

---

## Module Jeu des 4h

Repris du bot DJ4H. Dans le salon de jeu, le dernier message posté « tient » : si personne d'autre n'écrit pendant le délai configuré (4 h par défaut), son auteur marque un point au message suivant. En parallèle, chaque jour, le message resté le plus longtemps sans réponse rapporte un **point du jour**, compté à part.

### Comportement automatique

À chaque message posté dans le salon configuré :

1. Si c'est le premier message suivi, il devient le dernier message, sans point.
2. S'il vient de l'auteur du dernier message, il est ignoré : le dernier message ne change pas, et un joueur ne peut donc pas relancer son propre délai.
3. Si le délai s'est écoulé depuis le dernier message, **l'auteur du dernier message** marque un point ; le bot l'annonce dans le salon (voir ci-dessous).
4. Dans tous les autres cas, le nouveau message devient le dernier message.

L'annonce d'un point indique combien de temps le message est resté sans réponse (« 4 h 12 min », deux unités au plus), le nouveau total du gagnant et son rang au classement du serveur (« 3ᵉ sur 17 »), avec l'avatar de serveur du gagnant en vignette et, en pied, l'heure d'envoi du message gagnant (affichée dans le fuseau de chaque lecteur). Personne n'est notifié. Si le rang ou l'avatar ne peuvent pas être obtenus, l'annonce part sans eux.

Chaque point gagné est aussi inscrit dans l'historique du serveur, avec la durée pendant laquelle le message a tenu et l'heure du message qui l'a fait gagner. Cet historique alimente la carte de `/jd4h score` ; il n'existe que pour les points gagnés depuis sa mise en place.

Les messages de bots, les messages système (arrivée d'un membre, épinglage, boost…), les messages hors du salon (y compris dans ses fils) et les messages privés sont ignorés. Un message plus ancien que le dernier message enregistré (reçu dans le désordre) est ignoré lui aussi. Après un changement de salon de jeu, le dernier message de l'ancien salon ne compte plus : la partie repart du premier message posté dans le nouveau. Il en va de même quand le module est réactivé après avoir été désactivé.

Un message supprimé ne compte plus : si c'était le dernier message, c'est le message de joueur précédent encore présent dans le salon qui redevient le dernier message, avec son heure d'envoi réelle (si son auteur a posté plusieurs messages d'affilée, le premier de la série, comme pendant la partie). Si le salon n'en contient plus, la partie repart du prochain message. Un message revenu en place ne peut pas marquer deux fois pour le même temps : son délai des 4h ne compte qu'à partir du moment où il a commencé à compter : le dernier point marqué sur le serveur, à défaut le premier message de la partie, ou le démarrage du bot pour un message repris sans rien d'enregistré. La durée annoncée part de là, et l'annonce l'indique en pied (« Compté depuis » et cette heure) au lieu de l'heure du message. Supprimer la réponse qui a fait marquer un message ne lui redonne donc pas un point aussitôt. Le point du jour, lui, compte toujours depuis son heure d'envoi.

Au démarrage, le bot relit le vrai dernier message de joueur de chaque salon de jeu (le premier de la dernière série d'un même joueur, puisque reposter ne remplace pas son propre message) pour rattraper les messages postés ou supprimés pendant qu'il était arrêté. Quand il n'avait rien enregistré pour ce salon (premier démarrage, changement de salon de jeu), le message relu devient le dernier message, mais son délai des 4h ne compte qu'à partir du démarrage, comme pour un premier message. Les points marqués pendant l'arrêt sont rattrapés : une réponse arrivée après le délai fait gagner le point à l'auteur du message qu'elle remplace, comme en direct, et le bot annonce chacun de ces points dans le salon, dans l'ordre, une fois la relecture faite et avant les messages postés ensuite. Un message posté juste après le démarrage, avant que la relecture ait lu le salon, en fait partie : un point qu'il fait marquer est annoncé comme rattrapé. Si le bot s'arrête entre l'attribution de ces points et leur annonce, les points restent acquis, sans être annoncés. L'annonce est la même qu'en direct, avec la mention « Rattrapé au retour du bot » et sans le rang, qui, calculé après tous les points rattrapés, ne correspondrait plus au total affiché (ce que la relecture lit est détaillé sous « Point du jour »). Les messages d'un même serveur sont traités un par un : deux messages simultanés ne peuvent pas marquer deux fois sur le même prédécesseur. Le jeu continue quand le bot est retiré d'un serveur : réinvité sur un serveur où le module est activé, le bot rattrape son absence de la même façon, avant de traiter les messages postés après son retour, puis clôt et annonce les journées écoulées entre-temps. Il en va de même quand un serveur revient après une panne de Discord ou une reconnexion du bot qui l'a privé de ses messages : ceux postés entre-temps sont rattrapés. Rattraper deux fois la même absence ne marque ni n'annonce rien de plus.

### Point du jour

Les journées suivent l'heure de Paris (minuit à minuit). Chaque fois qu'un message cesse d'être le dernier (un autre joueur répond), le temps pendant lequel il a tenu est attribué à son auteur, découpé par journée : un message posté à 22 h et remplacé à 3 h compte 2 h pour la première journée et 3 h pour la suivante. Le délai configuré ne joue aucun rôle : une tenue de 40 minutes peut remporter la journée, et une tenue qui rapporte un point des 4h compte aussi. Le meilleur temps de chaque journée est retenu ; à égalité, le premier à l'avoir atteint le garde. Un temps déjà attribué reste acquis, même si son message est supprimé ensuite.

À minuit (heure de Paris), le bot clôt la journée écoulée sur chaque serveur : le message encore en place compte jusqu'à minuit, puis l'auteur du meilleur temps de la journée gagne son point du jour. Le bot l'annonce dans le salon de jeu, sans notifier personne : la journée, le temps tenu, son total de points du jour et son rang à ce classement à la fin de cette journée, avec son avatar en vignette. Si l'avatar ne peut pas être obtenu, l'annonce part sans lui. Une journée où aucun message n'a été en place n'attribue rien ; un message resté en place toute la journée, même sans aucune réponse, la remporte avec la journée entière (24 h, 23 h ou 25 h les jours de changement d'heure). Une journée n'est jamais close deux fois. Une annonce qui ne peut pas être envoyée (salon supprimé, permission retirée) est perdue, mais la journée est close quand même et les annonces suivantes partent.

La clôture est aussi tentée au démarrage, après la relecture des salons, et au retour du bot sur un serveur, après la relecture du sien : les journées écoulées pendant un arrêt sont closes et annoncées, une par une. La relecture rejoue les messages du salon postés pendant l'arrêt comme s'ils avaient été vus en direct, en remontant jusqu'au message qui était en place, mais pas avant le début de la plus ancienne journée non close, puisque rien ne peut être crédité avant : le message qui était en place est crédité jusqu'à la première réponse d'un autre joueur, puis chaque réponse jusqu'à la suivante. Si personne n'a répondu, ou si seul son auteur a reposté, il reste en place et est crédité jusqu'à minuit, comme s'il avait été vu tenir. S'il a été supprimé pendant l'arrêt, le message précédent reprend sa place, comme pour une suppression en direct, et la relecture repart de lui : il est crédité jusqu'à la réponse suivante, puis chaque réponse jusqu'à la suivante. S'il ne reste aucun message de joueur, plus aucun n'est en place. Si le message supprimé était le plus ancien message de joueur du salon, la relecture repart de la première réponse, et le temps qui les sépare n'est crédité à personne. La relecture s'arrête au plus à 5 000 messages : au-delà, la période qu'elle n'a pas pu atteindre n'est créditée à personne, seules les réponses relues le sont, et la partie reprend sur le dernier message en place. Sur un salon très actif, après plusieurs jours d'arrêt, elle peut prendre un moment au démarrage. Les salons sont relus en même temps ; les messages postés ou supprimés dans un salon pendant sa relecture attendent qu'elle soit finie, annonces des points rattrapés comprises, puis sont traités avec leur heure d'envoi réelle : aucun ne peut marquer contre le message d'avant l'arrêt. Quand le délai n'est pas défini, la relecture n'a pas lieu, comme le jeu en direct. Si la relecture d'un salon échoue, le message qui était en place à l'arrêt est crédité de toute la durée de l'arrêt.

Sur un serveur, le décompte commence le jour du premier message traité ou du premier démarrage après la mise en place du point du jour. Quand le module est réactivé après avoir été désactivé, les journées qui n'avaient pas été closes sont oubliées et le décompte repart du jour de la réactivation ; les points du jour déjà gagnés sont conservés et restent visibles. Si cette remise à zéro échoue, le module n'est pas activé et un message visible du seul administrateur signale l'échec.

### `/jd4h score [member]`

Affiche la carte du membre indiqué, ou la sienne par défaut : une image avec son avatar et son surnom sur le serveur (à défaut, ceux de son compte Discord) et son rang parmi les joueurs du serveur qui ont au moins un point (médaille pour le podium, sinon « #3 / 17 »). Le rang suit l'ordre de `/jd4h leaderboard` : score décroissant, puis identifiant Discord pour départager les égalités.

La carte montre :

- **Points** : le score total ;
- **Ce mois-ci** : les points gagnés depuis le 1ᵉʳ du mois (UTC) ;
- **Meilleur temps tenu** : la plus longue durée pendant laquelle un de ses messages gagnants est resté sans réponse ;
- **Série en cours** : le nombre de points d'affilée qu'il a remportés sur le serveur, sans qu'un autre joueur marque entre deux (0 si le dernier point du serveur est à quelqu'un d'autre), avec son record en dessous ;
- **Dernier point** : la date de son dernier point (UTC) ;
- **Points du jour** : le nombre de journées qu'il a remportées, avec son rang à ce classement en dessous (« #2 sur 9 »).

Ces valeurs viennent de l'historique : un joueur dont tous les points sont antérieurs à l'historique (ou ont été fixés par un administrateur) voit « — » à leur place. Un membre sans score ni point du jour reçoit un simple message texte ; un membre qui n'a que des points du jour voit 0 point. L'image est réutilisée pendant 15 secondes par serveur, langue et membre, et régénérée dès qu'un score change.

### `/jd4h leaderboard [type]`

Génère une image du classement du serveur, 10 joueurs par page : l'icône du serveur, le titre « Jeu des 4h » et le classement affiché en sous-titre, puis un tableau (rang, médailles pour le podium, avatar, surnom sur le serveur, points). Par défaut, c'est le classement des points des 4h (« Classement des points ») ; `type: Points du jour` classe les joueurs par nombre de journées remportées (journées closes seulement, « Points du jour »), avec un rappel de la règle au-dessus de l'image. Dans les deux cas, les égalités sont départagées par identifiant Discord. Les membres à 0 point et ceux dont le compte Discord est introuvable n'y figurent pas. Le membre qui lance la commande voit sa place : sa ligne est surlignée si elle est sur la page affichée, sinon elle est ajoutée sous le tableau, avec son rang ; il n'a pas de ligne s'il n'est pas classé. Au-delà de 10 joueurs, des boutons **Précédent** / **Page x/y** / **Suivant** parcourent le classement. Sur la réponse publique, un bouton ouvre une copie visible du seul membre qui a cliqué, avec sa propre place ; les boutons de cette copie la font défiler sur place. Une page qui n'existe plus (classement raccourci entre-temps) affiche la plus proche. L'image est réutilisée pendant 15 secondes par serveur, langue, classement, page et membre, et régénérée dès qu'un score change ou qu'une journée est close.

### `/jd4h-admin set <member> <score>` et `/jd4h-admin unset <member>`

**Permission requise :** Administrateur

Fixe le score d'un membre, à 1 au moins, ou le supprime avec `unset`. Supprimer un score efface aussi l'historique des points du membre et ses points du jour, y compris son meilleur temps de la journée en cours (la journée concernée revient à la meilleure tenue enregistrée ensuite, s'il y en a une : seul le meilleur temps de la journée est gardé, si bien que les tenues des autres joueurs plus tôt dans la journée sont perdues et ne peuvent pas reprendre le point ; le message qu'il a encore en place peut de nouveau être crédité). La réponse ne parle de suppression que si un score ou un point du jour visible a été effacé, et les séries des autres joueurs sont alors calculées comme si ces points n'avaient pas existé ; le fixer à une autre valeur conserve l'historique. Réponses éphémères.

### Configuration — `/config four-hour-game`

| Champ     | Type  | Description                                                                               |
| --------- | ----- | ----------------------------------------------------------------------------------------- |
| `channel` | Salon | Salon du jeu. Tant qu'il n'est pas défini, le module ne fait rien.                        |
| `delay`   | Durée | Délai pour marquer un point, saisi comme `30s`, `5m`, `4h`, `1h30m`, `3d`. Défaut : `4h`. |

---

## Module RNGdle

Repris du bot DJ4H. Suit les tirages quotidiens des membres sur [rngdle.com](https://www.rngdle.com) : chaque membre lie son pseudo RNGdle (ou un administrateur le fait pour lui), puis le bot télécharge ses tirages et en tire des classements, des profils et des statistiques. Toutes les données sont propres à chaque serveur : un même joueur peut être lié sur plusieurs serveurs sans que ses tirages se mélangent.

### Paliers

Chaque tirage est classé selon le percentile de son score parmi tous les tirages de rngdle.com : TRASH (moins de 1 %), COMMON (moins de 50 %), UNCOMMON (moins de 75 %), RARE (moins de 90 %), EPIC (moins de 95 %), ANOMALY (moins de 99 %) et MYTHIC. La table des percentiles est extraite du site au démarrage du bot puis chaque semaine ; si elle change, tous les tirages sont retéléchargés. Une table extraite qui ne ressemble pas à une table de percentiles est ignorée.

### Synchronisation

Les tirages sont téléchargés à 06:00 et 18:00 UTC (juste avant le rappel quotidien), avant le classement quotidien, et au plus toutes les 5 minutes par serveur quand un joueur lance une commande `/rngdle`. Si rngdle.com est lent, la commande n'attend pas plus de 10 secondes et affiche les données déjà enregistrées. Un compte qui a déjà un tirage enregistré pour le jour en cours n'est pas re-téléchargé. Un pseudo qui n'existe plus sur rngdle.com est signalé dans les journaux et ignoré. Si la synchronisation d'un serveur échoue, les autres serveurs sont synchronisés quand même, et le classement quotidien comme le rappel sont publiés à partir des tirages déjà enregistrés. Un serveur que le bot a quitté n'est plus synchronisé, sauf quand la table des scores change ; à son retour, les tirages manqués entre-temps sont téléchargés.

### `/rngdle leaderboard`

Image du classement des tirages du jour (UTC), avec l'icône du serveur et la date en en-tête. Trois encadrés résument la journée : le score moyen et le nombre de joueurs, chacun comparé à la veille (flèche verte ou rouge, écart et valeur de la veille, absents si personne n'a tiré la veille), et le pire tirage avec son auteur et son placement, affiché quand au moins deux joueurs ont tiré et qu'il ne se confond pas avec le meilleur. Le tableau donne pour chaque tirage le rang, l'avatar, le surnom sur le serveur (ou le pseudo RNGdle si le membre est introuvable), le numéro tiré dans un encadré à la couleur de son palier, le score, l'écart avec le meilleur score du joueur la veille (« nouveau » s'il n'avait pas tiré, « = » à égalité) et le placement en percentile. Limité aux 25 premiers. Trois boutons sont proposés sous l'image : « Mon profil », « Mon historique » et « Classement général ».

### `/rngdle profile [member] [username]`

Image du profil d'un joueur : meilleur et pire tirage avec leur date, score moyen avec le nombre de tirages, score total, série en cours avec son record, record de badges, rang au classement général du serveur (par indice, voir `/rngdle leaderboard-all`) et répartition par palier. La série compte les jours UTC consécutifs avec au moins un tirage ; elle reste en cours tant que le joueur a tiré hier ou aujourd'hui, et retombe à zéro après un jour sans tirage. Sans option, affiche son propre profil. L'option `username` propose les pseudos liés sur le serveur ; les deux options ne se combinent pas. Un membre qui n'a pas encore lié de compte est invité à le faire avec `/rngdle link`. Quatre boutons sont proposés sous l'image : « Mon historique », « Ma tendance », « Ma frise » et « Classement général ».

### `/rngdle history [member] [username] [count]`

Image des derniers tirages d'un joueur, du plus récent au plus ancien : date (« Aujourd'hui » pour le jour UTC en cours), numéro tiré dans un encadré à la couleur de son palier, score et placement en percentile. Le meilleur tirage de la liste est mis en avant à la couleur de son palier. Trois encadrés résument ces tirages : score moyen (coloré selon son palier), placement moyen avec le nombre de tirages dans la moitié haute, et série en cours avec son record (calculée sur tout l'historique, comme pour le profil). L'option `count` choisit le nombre de tirages par page, de 5 à 15 (10 par défaut). Quand le joueur a plus de tirages, des boutons Précédent et Suivant remontent vers les plus anciens, page par page ; le sous-titre indique alors les tirages affichés, par exemple « tirages 16 à 30 sur 136 », et les trois encadrés résument la page affichée. Les boutons gardent le jour de la commande : utilisés les jours suivants, ils parcourent les mêmes pages, sans les tirages faits depuis. Cliquer sur les boutons d'un message public ouvre une copie visible de soi seul, qu'on peut ensuite parcourir. Les options `member` et `username` fonctionnent comme pour `/rngdle profile`. Quatre boutons sont proposés sous l'image : « Mon profil », « Ma tendance », « Ma frise » et « Classement général ».

### `/rngdle trend [member] [username] [days]`

Image de la forme récente d'un joueur sur les 30, 90 (par défaut) ou 365 derniers jours UTC, aujourd'hui compris. Quatre encadrés résument la période : meilleur et pire tirage avec leur date, score moyen (coloré selon son palier) et placement moyen avec le nombre de tirages dans la moitié haute. Le score moyen est comparé à celui de la période de même durée qui précède (flèche verte ou rouge et écart en pourcentage), quand le joueur y a au moins 5 tirages ; sinon, l'encadré donne le nombre de tirages. À droite, la répartition par palier de la période, comme sur le profil. En bas, un graphique donne le placement de chaque tirage, une barre par jour à la couleur de son palier (les jours sans tirage restent vides), avec la ligne des 50 % et une moyenne glissante sur les 7 derniers tirages (30 sur un an). Les options `member` et `username` fonctionnent comme pour `/rngdle profile`. Sans tirage sur la période, un message le dit. Trois boutons sont proposés sous l'image : « Mon profil », « Mon historique » et « Ma frise ».

### `/rngdle timeline [member] [username]`

Image de la frise chronologique d'un joueur, du mois de son premier tirage à la fin du mois en cours. Trois encadrés comptent ses tirages MYTHIC, ANOMALY et TRASH, chacun avec le nombre attendu au vu de son nombre de tirages. Sur la frise, chacun de ces tirages est marqué d'une épingle à la couleur de son palier : au-dessus de la ligne pour les mythiques et les anomalies, en dessous pour les trash. Les épingles trop proches s'empilent, sur trois rangs au plus. Chaque mythique est légendé par son score et sa date. La ligne est colorée du premier tirage à aujourd'hui, marqué d'un point. Les options `member` et `username` fonctionnent comme pour `/rngdle profile`. Trois boutons sont proposés sous l'image : « Mon profil », « Mon historique » et « Ma tendance ».

### `/rngdle link <username>`

Lie son propre compte Discord à un pseudo RNGdle, avec les mêmes vérifications que `/rngdle-admin register` : le pseudo doit exister sur rngdle.com et ne pas être déjà lié à un autre membre du serveur ; tous les tirages sont importés. Un membre déjà lié à un autre pseudo doit d'abord se délier avec `/rngdle unlink` : le bot ne remplace pas un pseudo sans demander. Relancer la commande avec le même pseudo importe seulement les nouveaux tirages. Réponses visibles du membre seul.

### `/rngdle unlink`

Délie son propre compte et supprime ses tirages sur ce serveur, après confirmation par un bouton rouge « Délier » (ou « Annuler »). Le message et ses boutons ne sont visibles que du membre, et seul lui peut les utiliser.

### `/rngdle server-stats`

Image des statistiques du serveur : meilleur et pire tirage de tous les temps (avec le surnom de leur auteur, ou son pseudo RNGdle s'il est introuvable sur Discord), nombre de tirages, score moyen, score total et répartition par palier avec les trois joueurs les plus représentés dans chacun. Trois boutons sont proposés sous l'image : « Mon profil », « Mon historique » et « Classement général ».

### Boutons de navigation

Les boutons « Mon profil », « Mon historique », « Ma tendance », « Ma frise » et « Classement général » répondent par un message visible de soi seul : le profil, les 10 derniers tirages, la tendance sur 90 jours ou la frise de la personne qui clique (ou, si elle n'a pas de compte RNGdle lié, un message qui l'invite à le faire avec `/rngdle link`), ou la première page du classement général depuis toujours.

### `/rngdle leaderboard-all [period] [page]`

Image du classement général, avec l'icône du serveur et la période en en-tête, 10 joueurs par page, avec des boutons Précédent et Suivant. Trois encadrés résument la période : nombre de joueurs, nombre de tirages et score moyen par tirage. Le tableau de gauche classe les joueurs par indice, score total ÷ (nombre de tirages + 20), et affiche aussi leur nombre de tirages et leur total : avec peu de tirages, l'indice suit le total, ce qui empêche un nouveau venu chanceux de prendre la tête ; avec beaucoup de tirages, il tend vers la moyenne, ce qui départage les joueurs réguliers ; le passage de l'un à l'autre est progressif. Une ligne sous l'image rappelle la formule. Le tableau de droite classe les joueurs par leur meilleur tirage (le plus ancien d'abord à égalité), avec le numéro dans un encadré à la couleur de son palier et le score ; les deux tableaux suivent la même pagination. L'option `period` restreint le classement aux tirages de la période : « Depuis toujours » (par défaut), « Ce mois-ci » (mois calendaire UTC) ou « Cette semaine » (semaine du lundi au dimanche, UTC). Le message rappelle la période au-dessus de l'image, par exemple « Classement de la semaine — du lun. 5 oct. au dim. 11 oct. », et les boutons conservent la période choisie. Si le membre qui consulte n'est pas sur la page, sa ligne est ajoutée en bas du tableau de gauche. Cliquer sur les boutons d'un message public ouvre une copie visible de soi seul, qu'on peut ensuite parcourir.

### `/rngdle versus <player1> [player2]`

Image comparant deux joueurs côte à côte, avec leur avatar et leur surnom sur le serveur (ou leur pseudo RNGdle s'ils sont introuvables sur Discord) : score total, nombre de tirages, score moyen et meilleur tirage (colorés selon leur palier), record de badges, et face-à-face sur les jours UTC où les deux ont tiré (victoires de chacun, égalités, nombre de jours en commun). Sur chaque ligne, le meilleur des deux est mis en valeur par une flèche, une teinte et un liseré à la couleur de RNGdle ; à égalité, aucun ne l'est. Sans `player2`, compare `player1` avec soi-même. Choisir deux fois le même joueur, ou un joueur sans compte RNGdle lié, donne un message visible de soi seul ; si c'est soi-même qui n'a pas de compte lié, le message invite à le faire avec `/rngdle link`.

### `/rngdle remind <enabled>`

Inscrit ou désinscrit le membre au rappel quotidien. Réponse visible de lui seul. Il faut un compte RNGdle lié pour s'inscrire ; sinon, le bot invite le membre à lier le sien avec `/rngdle link`. Si le membre a désactivé ses mentions avec `/pings`, la réponse le prévient qu'il ne sera pas notifié.

### Cartes des tirages

Le bot dessine une carte par tirage : numéro, score, palier et percentile, puis la liste complète des badges avec leurs EP, leur rareté et la part des numéros qui les obtiennent. Les badges englobés par un badge plus fort ne rapportent rien : ils sont grisés et marqués « inclus ». Au-delà de 24 badges, les suivants sont résumés en une ligne. La liste des badges vient du calculateur [rng.cubityfir.st](https://rng.cubityfir.st), qui recalcule les badges de n'importe quel numéro ; s'il ne répond pas en 5 secondes, la carte reprend les badges du résultat collé, sans leurs EP, leur probabilité ni la mention « inclus », ou n'affiche pas de badges. Sur une carte vérifiée, le score, le palier et le classement viennent toujours de rngdle.com : un texte retouché ne peut changer que la liste des badges, et seulement quand le calculateur ne répond pas. Pour un membre lié, la carte ajoute selon le cas : record personnel (au-dessus de tous ses tirages précédents), son rang du jour parmi les membres liés qui ont déjà tiré, et l'écart avec sa moyenne (à partir de 5 tirages précédents).

- **Résultat collé** : quand un membre colle dans le salon RNGdle le résultat partagé par rngdle.com (« RNGdle 🎲 … » jusqu'à la ligne des EP), le bot y répond avec la carte, sans le mentionner et en @silent : le message collé a déjà notifié le salon. Cela marche aussi pour les membres non liés. Les résultats collés ailleurs sont ignorés : le bot ne lit le contenu des messages que dans ce salon. Pour un membre lié, le bot cherche ce numéro parmi ses tirages enregistrés d'aujourd'hui et d'hier, et télécharge ses nouveaux tirages sur rngdle.com s'il ne le trouve pas. La carte reprend alors le score et le jour du tirage enregistré, même si le résultat est collé après minuit. Pour un membre non lié, le score collé doit correspondre au total d'EP que le calculateur donne pour ce numéro. Seul le premier résultat vérifié du jour compte : une fois qu'un membre non lié a eu sa carte, une fois que le tirage du jour d'un membre lié est enregistré (rngdle.com n'en enregistre qu'un par jour), ou si la vérification échoue (numéro inconnu, score qui ne correspond pas, site qui ne répond pas), le bot dessine la carte à partir du seul texte collé, sans aucune requête, et ne l'enregistre nulle part. Exceptions : un membre lié qui recolle le résultat d'un tirage déjà enregistré, avec le même score, retrouve la carte de ses vraies données ; un membre qui a eu sa carte avant de lier son compte voit quand même son tirage vérifié sur rngdle.com. Toute carte qui ne vient pas d'un tirage enregistré d'un membre lié porte la mention « Non connecté » à côté de la date, y compris celle d'un membre non lié vérifiée par le calculateur. Sur 10 minutes, un membre lié peut déclencher jusqu'à 3 vérifications sur rngdle.com, sans délai entre elles : un tirage fait sans être connecté au site, éventuellement un autre, puis son tirage enregistré, qui est alors vérifié. Recoller un tirage que rngdle.com n'a pas trouvé ne relance pas de vérification. Si rngdle.com ne répond pas, il n'est plus interrogé avant la fin des 10 minutes. Le calculateur, pour un membre non lié, vérifie au plus un résultat toutes les 10 minutes. Ces limites sont comptées par membre et par source : un membre qui lie son compte juste après une vérification par le calculateur est vérifié sur rngdle.com tout de suite.
- **Une carte vérifiée par jour** : un membre a au plus une carte vérifiée par jour UTC et par serveur, sauf celui qui lie son compte après une carte vérifiée par le calculateur : son tirage enregistré sur rngdle.com a aussi la sienne. Si l'envoi échoue, il peut recoller son résultat.

### Classement quotidien

Chaque jour à 01:00 UTC, le bot publie le classement de la veille dans le salon configuré. Le texte au-dessus de l'image félicite le ou les meilleurs joueurs, puis donne le nombre de participants de la veille, le tirage le plus rare s'il est au moins RARE (avec son percentile), le pire tirage quand au moins deux joueurs ont tiré et qu'il ne se confond pas avec le meilleur, et les séries qui atteignent ce jour-là 7, 30, 50, 100, 200 ou 365 jours, puis chaque centaine. Seuls les meilleurs joueurs reçoivent une notification (sauf ceux qui ont désactivé leurs mentions avec `/pings`) ; les autres joueurs cités apparaissent sans être notifiés. Si les séries ne tiennent pas dans un message Discord, les dernières sont résumées en une ligne. Les boutons « Mon profil », « Mon historique » et « Classement général » sont proposés sous l'image. Si Discord refuse l'image (permission de joindre des fichiers manquante, par exemple), le texte et les boutons partent seuls.

### Rappel quotidien

Chaque jour à 18:00 UTC, juste après la synchronisation, le bot poste dans le salon RNGdle un message qui mentionne les inscrits au rappel encore liés et qui n'ont pas tiré depuis minuit UTC, avec l'heure de fin du tirage du jour et un lien vers rngdle.com. Les membres qui ont désactivé leurs mentions avec `/pings` y figurent sans être notifiés. Si personne n'est à rappeler, ou si le salon n'est pas configuré, rien n'est posté. Délier un membre annule son inscription.

### `/rngdle-admin`

**Permission requise :** Administrateur. Réponses visibles de l'administrateur seul.

| Sous-commande                  | Effet                                                                                                                                                                                                            |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `register <member> <username>` | Lie un membre à un pseudo RNGdle, après avoir vérifié qu'il existe, et importe tous ses tirages. Un pseudo ne peut être lié qu'à un seul membre par serveur. Changer de pseudo supprime les tirages de l'ancien. |
| `delete <member>`              | Délie le membre, supprime ses tirages sur ce serveur et annule son inscription au rappel.                                                                                                                        |
| `show`                         | Liste les comptes liés sur le serveur.                                                                                                                                                                           |
| `refresh [full]`               | Télécharge tout de suite les nouveaux tirages du serveur ; avec `full`, retélécharge tout l'historique (au plus une fois tous les quarts d'heure).                                                               |
| `clear`                        | Supprime les tirages enregistrés sur ce serveur ; ils sont retéléchargés à la synchronisation suivante.                                                                                                          |

### Configuration — `/config rngdle`

| Champ                | Type    | Description                                                                                                                       |
| -------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `leaderboardChannel` | Salon   | Salon RNGdle : classement et rappel quotidiens, résultats collés par les membres. Tant qu'il n'est pas défini, rien n'est publié. |
| `shareCards`         | Booléen | Répond par une carte aux résultats collés dans le salon RNGdle (activé par défaut).                                               |

Le module lit le contenu des messages : l'intent privilégié _Message Content_ doit être activé sur le bot.

---

## Module Clash of Code

Repris du bot CoC (jamais déployé). Suit les parties de [Clash of Code](https://www.codingame.com/multiplayer/clashofcode) dont un membre poste le lien, publie leur résultat et tient un classement des victoires. Toutes les données sont propres à chaque serveur : une même partie ou un même joueur peut exister sur plusieurs serveurs sans que leurs résultats se mélangent.

Les données viennent d'une API publique mais non documentée de CodinGame : si CodinGame la change, le suivi s'arrête.

### Comportement automatique

Quand un membre poste un lien de partie (`https://www.codingame.com/clashofcode/clash/<id>`, y compris la page de résultat `…/clash/report/<id>`), le bot ajoute la réaction ⏳ au message et interroge CodinGame jusqu'à la fin de la partie : toutes les minutes tant qu'elle n'a pas commencé, toutes les 15 secondes ensuite. À la fin, il retire la réaction et répond au message avec l'image du résultat (rang, joueur, score, temps, et nombre de caractères en mode Shortest) et le nom du ou des gagnants. La réponse part en @silent : l'auteur du lien est mentionné, sans notification, et personne d'autre. Si l'image ne peut pas être dessinée, ou que Discord la refuse (permission de joindre des fichiers manquante, par exemple), la réponse part en texte seul, avec le mode, le nombre de joueurs et les gagnants.

- Au plus 3 parties sont suivies par message ; les liens dans du code ou sous spoiler sont ignorés, de même que les messages des bots.
- Seule une partie suivie avant sa fin compte : un lien vers une partie déjà terminée au moment où il est posté est ignoré, sans réaction, pour que personne ne puisse ajouter au classement n'importe quelle partie publique. Une partie passée s'ajoute avec `/coc-admin import`. Si CodinGame est injoignable au moment du lien, la partie est suivie quand même.
- Une partie déjà enregistrée ou déjà suivie sur le serveur n'est pas suivie une deuxième fois.
- Une partie terminée sans avoir commencé, inconnue de CodinGame, encore en cours après 2 heures ou injoignable 10 fois de suite est abandonnée : la réaction est retirée et rien n'est publié. Reposter son lien relance le suivi si la partie n'est pas encore terminée.
- Une partie en cours de suivi est reprise après un redémarrage du bot ; à ce moment-là, celles d'un serveur que le bot a quitté attendent son retour.
- Si le module est désactivé pendant une partie, son résultat n'est pas publié.

### `/coc leaderboard [mode] [page]`

Classement des joueurs par nombre de victoires (1re place d'une partie), puis par nombre de parties (moins il y en a, mieux c'est) ; deux joueurs à égalité sur les deux partagent le rang. `mode` ne compte que les parties d'un mode (Fastest, Shortest, Reverse). Dix joueurs par page ; les boutons de page ouvrent une copie visible de vous seul. Un membre lié qui n'apparaît pas sur la page voit sa propre ligne en bas de l'image.

### `/coc profile [member] [player]`

Carte de profil : parties, victoires, taux de victoire, rang moyen, score moyen, temps moyen et rang au classement des victoires. Sans option, affiche votre compte lié. `player` cherche un joueur par son pseudo CodinGame parmi ceux déjà vus sur le serveur (autocomplétion) ; on ne peut pas donner `member` et `player` à la fois.

### `/coc link <player>` et `/coc unlink`

Lie votre compte Discord à un joueur CodinGame déjà vu dans une partie du serveur, pour que `/coc profile` vous trouve sans option et que le classement vous montre votre ligne. Un joueur ne peut être lié qu'à un seul membre, et un membre à un seul joueur : lier un autre joueur remplace le précédent. CodinGame ne permet pas de vérifier qu'un compte vous appartient : un administrateur peut délier un compte réclamé à tort. Délier ne supprime aucune partie. Réponses visibles de vous seul.

### `/coc-admin`

**Permission requise :** Administrateur.

| Sous-commande              | Effet                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `import <game>`            | Importe une partie terminée, à partir de son lien ou de son identifiant, et publie son résultat : avec `import-channel`, c'est le seul moyen d'ajouter une partie dont le lien n'a pas été posté avant sa fin. Une partie déjà enregistrée sur le serveur est refusée.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `import-channel <channel>` | Importe toutes les parties terminées dont le lien a été posté dans un salon (ou un fil), sans rien y publier : le bot les trouve avec la recherche de messages de Discord, ignore les liens des bots et ceux qui ne sont pas des parties (`/ide`, profils…), et répond à l'administrateur seul, avec l'avancement puis un bilan (importées, déjà enregistrées, pas terminées, inconnues de CodinGame, en échec). Un seul import de salon à la fois par serveur. Si CodinGame limite le débit, l'import fait une pause aussi longue que demandé, puis reprend ; s'il demande d'attendre plus de 5 minutes, l'import s'arrête. Il s'arrête aussi au bout de 13 minutes, recherche comprise, avant que la réponse ne puisse plus être modifiée. Dans tous les cas, le bilan indique ce qui reste, et relancer la commande sur le même salon reprend là où elle s'était arrêtée : la recherche repart du dernier message lu, et les parties déjà vérifiées sont passées, quel qu'ait été leur résultat. Cet état est perdu au redémarrage du bot, et la relance suivante repart du début. Les salons soumis à une limite d'âge sont aussi parcourus. |
| `unlink <member>`          | Délie le compte CodinGame d'un membre. Réponse visible de l'administrateur seul.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

### Configuration — `/config clash-of-code`

| Champ      | Type            | Description                                                                                               |
| ---------- | --------------- | --------------------------------------------------------------------------------------------------------- |
| `channels` | Liste de salons | Salons (et leurs fils) où les liens de partie sont suivis. Vide par défaut : tous les salons sont suivis. |

Le module lit le contenu des messages : l'intent privilégié _Message Content_ doit être activé sur le bot.

## Module Échecs

Affiche les parties de [Lichess](https://lichess.org) et de [Chess.com](https://www.chess.com) sur un échiquier en image, les analyse avec Stockfish (badges de notation coup par coup, rapport de précision) et suit en direct les parties en cours. Le module n'a pas de configuration.

Au démarrage, le bot crée les emojis d'application des badges qui lui manquent, à partir des images du module. S'il ne peut ni les trouver ni les créer, les badges s'affichent en texte (`!!`, `?!`, `??`…) et le bot réessaie toutes les heures ; le journal nomme les emojis absents.

Les variantes (Atomic, Three-check, Roi de la colline…) s'affichent sur l'échiquier avec leurs propres règles, mais ni l'analyse ni le rapport ne leur sont ouverts : Stockfish les noterait avec les règles classiques. Chess960 et les parties à position de départ personnalisée sont des échecs classiques et s'analysent normalement. Le suivi en direct ne prend que les échecs classiques.

### `/chess games [platform] [username] [member]`

Liste, visible de vous seul, les parties d'un joueur des 30 derniers jours (50 au plus, 5 par page) ; sur Chess.com, ses parties par correspondance en cours viennent en tête. Sans `username`, le bot utilise le ou les comptes liés du membre (ou les vôtres si `member` est omis) ; si `username` est indiqué, `platform` est obligatoire. Quand les deux comptes liés sont lus et que les parties d'un des sites ne peuvent pas être lues (site en panne, compte renommé, limite de requêtes), la liste montre celles de l'autre et nomme celui qui manque. Le bouton **Voir** d'une partie la publie dans le salon, sur un échiquier où le joueur demandé est en bas ; une partie en cours affiche à la place **Regarder**, qui lance son suivi en direct (voir `/chess watch`).

### `/chess game [url]`

Ouvre une seule partie, à partir de son lien Lichess ou Chess.com (`url`), ou d'un PGN collé dans un formulaire (jusqu'à 5 champs de 4000 caractères) lorsque `url` est omis. Le résultat est publié dans le salon. Un PGN collé est analysé sur l'instance et n'est ni envoyé à un service externe ni enregistré.

### `/chess account`

Affiche un panneau éphémère permettant de renseigner ou délier ses pseudos Lichess et Chess.com (via une fenêtre de saisie). Seul le pseudo enregistré est conservé sur l'ensemble des serveurs jusqu'à déliaison ou suppression via `/privacy delete`.

### Échiquier, analyse, rapport et animation

Sous l'échiquier publié, les flèches parcourent la partie coup par coup, ⟲ retourne le plateau, **🎯 Aller au coup…** saute directement à un coup précis et **🎬 Animer** génère un WebP animé de la partie (avec sélection d'une **✂️ Plage** de coups et retournement en mode animé). Une animation montre 120 positions au plus : au-delà, elle en saute à intervalles réguliers et son sous-titre dit combien elle en montre. Les boutons **Partie**, **Analyser** et **Rapport** passent d'une vue à l'autre ; l'analyse affiche, pour chaque coup, son badge (brillant, meilleur, imprécision, gaffe…) et l'évaluation de la position, le rapport la précision du camp et le nombre de coups par badge, avec un bouton pour lire l'autre camp.

- Seul le membre qui a lancé la commande peut utiliser ces boutons ; ils expirent une heure après la dernière action.
- Chaque échiquier publié garde sa partie : en choisir une autre dans la liste en publie un nouveau.
- L'analyse d'une partie prend jusqu'à 3 minutes. L'instance en mène au plus 2 à la fois, les suivantes attendent leur tour ; au-delà de 4 analyses en attente, la demande est refusée et le membre est invité à réessayer quelques minutes plus tard. Un membre dont une analyse est en cours doit attendre qu'elle se termine pour en lancer une autre.

### `/chess watch [url] [platform] [username] [member]`

Publie dans le salon la partie en cours d'un lien (`url`) ou d'un joueur (via `platform` + `username`, ou le compte lié de `member`/vous-même), et la met à jour à chaque coup joué, jusqu'à afficher le résultat et un bouton **Ouvrir dans le viewer**. Sur Chess.com, seules les parties par correspondance se trouvent par pseudo ; une partie en direct se suit par son lien.

- Sur Lichess, pour une partie bullet, blitz, courte ou rapide, le bot écoute le flux de la partie, qui annonce chaque coup joué : il relit alors la partie aussitôt ; ces relectures déclenchées par un coup sont espacées de 2 secondes par salon, pour que les coups d'un bullet, ou de plusieurs parties suivies dans un même salon, ne dépassent pas la limite de modifications de Discord ; le dernier coup est toujours affiché. Contre la triche, Lichess ne livre une partie en cours qu'avec 3 coups de retard, au flux comme à l'export : le message suit donc la partie à 3 coups près jusqu'à sa fin. Tant que le flux est ouvert, le bot relit aussi la partie toutes les 30 secondes, au cas où le flux se tairait. Lichess n'accepte que 8 flux à la fois par adresse : le bot en ouvre 6 au plus, et relève les autres parties comme sur Chess.com. Une partie classique ou par correspondance, relevée toutes les 30 secondes, n'en ouvre pas : elle garderait une des 6 places pendant des heures, voire des jours. Un flux coupé est rouvert après 5 secondes, puis de plus en plus tard s'il retombe sans avoir annoncé de coup (5 minutes au plus) ; entre-temps, la partie est relevée à la cadence ci-dessous.
- Sans flux, le bot relève la partie toutes les 5 secondes en bullet et en blitz, toutes les 10 secondes en partie courte ou rapide, toutes les 30 secondes au-delà ; sur Chess.com, toujours relevé ainsi, au plus toutes les 15 secondes. Une seule requête à la fois part vers chaque site (un flux ne la retient que le temps de s'ouvrir) ; si un site demande de ralentir, le bot attend le temps qu'il indique (une minute par défaut).
- Les flèches du message public ouvrent une copie visible de vous seul, que vous parcourez sans déplacer le plateau des autres.
- **Arrêter le suivi** fige le message ; seuls le membre qui a lancé le suivi et les membres qui peuvent gérer les messages y ont accès.
- Un membre suit au plus 3 parties à la fois, un serveur 10.
- Le bot doit pouvoir voir le salon, en lire les anciens messages et y joindre des fichiers, pour redessiner son message après l'expiration de la commande : sinon il refuse le suivi en nommant la permission manquante.
- Le suivi s'arrête aussi quand son salon est supprimé, quand le membre qui l'a lancé supprime ses données (`/privacy delete`) et quand le module est désactivé. Le bot s'aperçoit qu'un message a été supprimé, qu'il a perdu l'accès au salon ou que le fil a été archivé au coup suivant, et arrête alors le suivi ; d'ici là, le suivi compte dans les limites. Il abandonne aussi une partie que le site ne montre plus, ou un message qu'il ne parvient plus à modifier, après environ deux heures d'échecs. Un suivi reprend après un redémarrage du bot.

---

## Module Signalements

Permet aux membres de signaler un message aux modérateurs, qui reçoivent une alerte avec les actions possibles. Rien n'est signalé tant que le salon des alertes n'est pas configuré.

### Signaler un message

- **Par réaction** : réagir avec l'emoji configuré (🚩 par défaut). Le bot retire la réaction aussitôt, pour que personne ne voie qui a signalé ; elle reste visible le temps que le bot la retire. Celui qui signale ne reçoit aucune confirmation. Tant que le bot ne peut pas voir le salon des alertes ou y écrire, il ne retire pas la réaction et rien n'est signalé.
- **Par le menu contextuel** : clic droit sur le message, _Applications_ → _Signaler le message_. Une fenêtre propose un motif facultatif, puis une confirmation visible de soi seul s'affiche.

Ne peuvent pas être signalés : ses propres messages, les messages de bots et du système, et ceux du salon des alertes et de ses fils. Un même membre ne compte qu'une fois par message.

### L'alerte

Un message signalé donne **une seule alerte**, quel que soit le nombre de signalements. Le premier signalement publie l'alerte en mentionnant le rôle modérateur ; les suivants la mettent à jour (« Signalé par 3 membres ») sans mentionner à nouveau.

L'alerte montre l'auteur, le salon avec un lien vers le message, sa date, une **copie du message** (texte et liens des pièces jointes), les membres qui ont signalé avec leurs motifs, le nombre de signalements précédents de l'auteur et combien ont été sanctionnés (les signalements jugés abusifs ne comptent pas). Si l'auteur modifie son message, la nouvelle version s'ajoute sous la copie ; s'il le supprime, l'alerte l'indique et garde la copie. Si le bot n'a pas pu retirer une réaction, l'alerte le signale.

Un nouveau signalement sur une alerte close la rouvre et mentionne le rôle modérateur en réponse à l'alerte. Si l'alerte d'un signalement en attente a été supprimée, une nouvelle est publiée ; celle d'un signalement clos n'est republiée qu'à sa réouverture.

### Actions

| Bouton               | Effet                                                                                                                                        | Permission requise     |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Supprimer le message | Supprime le message signalé ; l'alerte reste ouverte. Disponible aussi une fois l'alerte close.                                              | Gérer les messages     |
| Avertir              | Envoie en MP à l'auteur le message saisi, avec le lien du message. Clôt l'alerte.                                                            | Exclure temporairement |
| Exclure…             | Exclusion temporaire de la durée saisie (`1h` par défaut, 28 jours maximum). Clôt l'alerte.                                                  | Exclure temporairement |
| Expulser             | Expulse l'auteur. Clôt l'alerte.                                                                                                             | Expulser des membres   |
| Bannir               | Bannit l'auteur, avec suppression facultative de ses messages récents (7 jours maximum). Clôt l'alerte.                                      | Bannir des membres     |
| Softban              | Bannit l'auteur puis lève aussitôt le bannissement, pour supprimer ses messages récents (1 jour par défaut, 7 jours maximum). Clôt l'alerte. | Bannir des membres     |
| Classer sans suite   | Clôt l'alerte sans action.                                                                                                                   | Gérer les messages     |
| Signalement abusif   | Clôt l'alerte ; le signalement ne compte pas dans l'historique de l'auteur.                                                                  | Gérer les messages     |
| Rouvrir              | Rouvre une alerte close.                                                                                                                     | Gérer les messages     |

Les sanctions ont un motif facultatif (obligatoire pour l'avertissement), repris dans le journal d'audit du serveur. Elles sont refusées avec une explication si l'auteur est le propriétaire du serveur, si le modérateur n'a pas un rôle plus haut que l'auteur, ou si le bot ne peut pas l'atteindre. Un auteur qui a quitté le serveur ne peut plus qu'être banni ou softbanni ; le softban est refusé s'il est déjà banni, pour ne pas lever son bannissement. Une action qui échoue est inscrite au journal de l'alerte avec la mention « échec » et l'alerte reste ouverte. Deux modérateurs qui agissent en même temps ne peuvent pas sanctionner deux fois : le second est prévenu que l'alerte est déjà close.

Les permissions sont vérifiées dans le salon des alertes ; pour « Supprimer le message », le modérateur doit aussi avoir Gérer les messages dans le salon du message signalé.

Le bot a besoin des permissions Gérer les messages (dans les salons surveillés), Exclure temporairement, Expulser et Bannir des membres, et de voir le salon des alertes et d'y écrire. Tant qu'il ne le peut pas, rien n'est signalé.

### Conservation

Chaque jour à 04:00 UTC, les signalements clos depuis plus longtemps que la durée de conservation sont supprimés, et leur alerte est remplacée par une mention « purgé ». Un signalement dont le dernier signalement date de plus de 30 jours est supprimé de la même façon, qu'il soit clos ou encore ouvert : un message signalé de nouveau repart pour 30 jours. La purge passe sur tous les serveurs qui ont des signalements, y compris ceux où le module est désactivé ou que le bot a quittés, et même quand le module est écarté faute d'intent.

### Configuration — `/config reports`

| Champ           | Type  | Description                                                                                                                                                            |
| --------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `alertChannel`  | Salon | Salon où arrivent les alertes. Tant qu'il n'est pas défini, rien n'est signalé.                                                                                        |
| `emoji`         | Emoji | Emoji de signalement, standard ou personnalisé (🚩 par défaut). Saisi tel quel, par son nom Discord (`:triangular_flag_on_post:`) ou par le nom d'un emoji du serveur. |
| `moderatorRole` | Rôle  | Rôle mentionné à chaque nouvelle alerte. Sans rôle, personne n'est mentionné.                                                                                          |
| `retention`     | Durée | Durée de conservation d'un signalement clos (30 jours, le maximum, par défaut).                                                                                        |

Le module lit le contenu des messages : l'intent privilégié _Message Content_ doit être activé sur le bot.

---

## Module Réactions automatiques

Ajoute automatiquement une réaction à chaque nouveau message des salons configurés, avec une seule réaction par salon.

### Comportement automatique

- Le bot réagit à tous les nouveaux messages du salon, y compris ceux des autres bots et des webhooks ; il ignore ses propres messages et les messages système (épinglage, arrivée d'un membre…).
- Les fils de discussion ne sont pas concernés : un message posté dans un fil n'est pas dans le salon parent.
- Si un emoji personnalisé n'existe plus, la réaction automatique du salon est retirée. Un emoji Unicode refusé par Discord n'est pas retiré : le salon est mis en pause.
- Si le bot n'a pas accès au salon, ou s'il lui manque la permission de voir les anciens messages ou d'ajouter des réactions, il cesse d'essayer dans ce salon pendant 10 minutes, puis réessaie.
- Un membre qui a bloqué le bot ne reçoit simplement pas la réaction.
- Quand le module est actif, la suppression d'un salon retire sa réaction automatique ; sinon l'entrée est retirée à la prochaine ouverture de l'éditeur `/config autoreact`.

### Configuration — `/config autoreact`

| Champ       | Type               | Description                                              |
| ----------- | ------------------ | -------------------------------------------------------- |
| `reactions` | Réglages par salon | Pour chaque salon textuel ou d'annonces, l'emoji ajouté. |

L'emoji peut être un emoji Unicode, son nom Discord (`smile`, `:thumbsup:`, `:flag_fr:`, avec les variantes de teinte comme `:thumbsup_tone2:`), un emoji personnalisé (`<:nom:id>`) ou le simple nom d'un emoji du serveur ; un emoji du serveur qui porte le même nom qu'un emoji Unicode l'emporte, y compris à la casse près (`fire` désigne l'emoji du serveur `Fire` s'il est le seul de ce nom). Un emoji personnalisé doit appartenir au serveur, ou à un autre serveur du bot tel que connu à son démarrage : un emoji ajouté depuis sur un autre serveur est refusé jusqu'au prochain redémarrage. Le réglage est aussi refusé si le bot ne peut pas réagir dans le salon (voir le salon, voir les anciens messages, ajouter des réactions). Les réglages sont conservés quand le module est désactivé via `/modules`.

---

## Module Messages collants

Garde un message en bas des salons configurés : après chaque nouveau message, le bot republie le message collant puis supprime l'ancien. Un seul message collant par salon.

### Comportement automatique

- Tous les nouveaux messages du salon déclenchent la republication : ceux des membres, des autres bots, des webhooks, les messages système et les autres messages du bot lui-même (réponses de commandes, publications d'autres modules). Seul le message collant que le bot vient de publier est ignoré. Un autre bot de messages collants actif dans le même salon (PinPal, par exemple) doit donc être retiré avant, sinon les deux se republient l'un après l'autre sans fin.
- Lors d'une rafale de messages, les republications sont regroupées : au plus une republication en cours et une en attente par salon (plus celle d'un enregistrement depuis `/config`), et le message collant finit toujours en dernier.
- Le nouveau message collant est publié avant la suppression de l'ancien : si la publication échoue, l'ancien reste en place. Si le nouveau message ne peut pas être enregistré en base, le bot le supprime aussitôt et garde l'ancien, pour ne jamais laisser deux messages collants à l'écran. Si l'ancien a déjà été supprimé à la main, le bot passe outre.
- Le message collant ne mentionne personne, même s'il contient `@everyone` ou une mention de rôle, et il est publié en @silent : republié après chaque message, il ne déclenche aucune notification, même pour les membres qui suivent tous les messages du salon.
- Si le bot n'a pas accès au salon ou pas la permission d'y écrire, il cesse d'essayer dans ce salon pendant 10 minutes, puis réessaie. Enregistrer de nouveau le message de ce salon depuis `/config` relance une tentative tout de suite.
- Le dernier message collant publié est mémorisé en base : après un redémarrage du bot, il est bien supprimé à la republication suivante.
- Les fils de discussion ne sont pas concernés. La suppression d'un salon retire son message collant ; si le module était désactivé à ce moment-là, l'entrée est retirée à la prochaine ouverture de l'éditeur `/config sticky`.

### Configuration — `/config sticky`

| Champ      | Type               | Description                                                                                 |
| ---------- | ------------------ | ------------------------------------------------------------------------------------------- |
| `stickies` | Réglages par salon | Pour chaque salon textuel ou d'annonces, le message gardé en bas (2000 caractères au plus). |

L'éditeur affiche le début de chaque message en texte brut : ni mise en forme Markdown, ni liens masqués, ni mentions, emojis personnalisés ou horodatages interprétés. Le formulaire accepte la mise en forme Markdown et les sauts de ligne ; **Modifier** le préremplit avec le message actuel.

À l'enregistrement, le message est enregistré puis publié tout de suite en bas du salon, à la place du précédent ; une suppression lancée au même moment ne peut pas s'intercaler entre les deux. Le bot refuse un salon où il ne peut pas voir ou écrire ; si la publication échoue malgré tout, le message reste enregistré et sera publié après le prochain message du salon (au plus tôt 10 minutes plus tard si l'échec vient d'une permission manquante).

**Supprimer** retire le message collant du salon et supprime sa dernière publication. Si cette publication ne peut pas être supprimée (le bot n'a plus accès au salon, par exemple), l'éditeur le signale pour qu'on la supprime à la main. Les réglages sont conservés quand le module est désactivé via `/modules`.

---

## Module Starboard

Reposte dans un salon dédié les messages qui reçoivent assez de réactions, et tient leur compteur à jour.

### Comportement automatique

- Un message est reposté quand assez de membres différents ont réagi avec l'un des emojis configurés. Les super réactions comptent comme les autres, et un membre qui réagit avec plusieurs de ces emojis ne compte qu'une fois ; les bots ne comptent jamais, l'auteur du message seulement si l'auto-star est activé.
- Le repost reprend l'auteur, le salon, la date, le texte (1500 caractères au plus), les images et vidéos, les stickers, les embeds (titre, description, image), la liste des autres fichiers, le message auquel il répond, et le contenu d'un message transféré. Il a la même mise en page que les citations du module Message Quote, avec un liseré jaune : l'auteur, le salon et la date en petit au-dessus du texte, l'avatar de l'auteur à côté, les médias en galerie, puis, sous un trait, le compteur et, à côté, un bouton « Aller au message ». Le message auquel il répond est cité en petit sous l'auteur (« ↪ @auteur : début du message », 150 caractères au plus), à côté de l'avatar, et le texte du repost passe alors en dessous, sur toute la largeur. Personne n'est mentionné : ni l'auteur affiché, ni les mentions du texte. Un aperçu de lien caché sous un spoiler (son lien ou son image) reste flouté, sans son titre ni sa description ; dès que le texte contient un spoiler, un aperçu dont le lien n'y figure pas en clair (lien raccourci ou redirigé, embed d'un bot) l'est aussi, et un fichier sous spoiler est listé sous spoiler. Un message de webhook est signé du nom du webhook.
- Le compteur du repost suit chaque réaction ajoutée ou retirée, la suppression d'un emoji ou de toutes les réactions, et la modification du message d'origine. Les réactions sur le repost lui-même ne comptent pas. Une rafale de réactions ne déclenche qu'un recomptage à la fois par message.
- Quand les réactions repassent sous le seuil, le repost est conservé avec son compteur, ou supprimé si `belowThreshold` vaut `remove` ; dans ce cas, il peut revenir si le seuil est de nouveau atteint.
- Si le message d'origine est supprimé, son repost l'est aussi. Si un modérateur supprime le repost, le message n'est plus jamais reposté.
- Ne sont jamais repostés : les messages du salon starboard et de ses fils, les messages système, ceux du bot lui-même (dont les reposts d'un ancien salon starboard), ceux des bots et des webhooks (sauf si `ignoreBots` est désactivé), ceux des salons exclus ou hors des salons surveillés, ceux d'un salon NSFW vers un starboard qui ne l'est pas, et ceux des fils privés.
- Les salons réservés à un rôle sont repostés comme les autres, même si le salon starboard est visible par des membres qui ne peuvent pas les lire : pour qu'un salon du staff n'y apparaisse jamais, l'ajouter aux salons ou catégories exclus. Un forum, un salon de médias ou une scène ne se sélectionne pas dans les salons exclus : excluez sa catégorie. Exclure un salon n'efface pas les reposts déjà publiés, qui restent à supprimer à la main.
- Un message mis en page avec des composants (Components V2, comme ceux d'autres apps) est reposté avec le texte et les images de ses composants, en gardant leurs spoilers ; un message transféré aussi.
- Si le bot ne peut pas voir le salon starboard ou y écrire, rien n'est reposté. Changer de salon starboard laisse les anciens reposts en place ; leur compteur continue d'être mis à jour.
- Quand un message atteint le seuil mais n'est pas reposté parce qu'il vient d'un salon NSFW ou d'un fil privé, la raison est journalisée une fois par message ; une permission manquante dans le salon starboard l'est en avertissement. Les salons exclus ou non surveillés ne sont journalisés qu'en niveau `debug`.
- Si le salon d'origine devient NSFW, le repost est supprimé à la réaction ou à la modification suivante, même si le salon a aussi été exclu entre-temps.
- La suppression d'un salon, d'un forum ou d'un fil supprime les reposts de ses messages, fils compris ; celle du salon starboard oublie ses reposts.
- Ces suppressions ne sont vues que quand le module est activé et le bot en ligne : un message ou un salon supprimé pendant que le module est désactivé, ou que le bot est hors ligne, laisse son repost en place ; un administrateur peut le supprimer à la main.

### Configuration — `/config starboard`

| Champ                | Type                | Description                                                              |
| -------------------- | ------------------- | ------------------------------------------------------------------------ |
| `channel`            | Salon               | Salon des reposts. Tant qu'il n'est pas défini, rien n'est reposté.      |
| `emojis`             | Liste d'emojis      | Réactions comptées, standards ou personnalisées (⭐ par défaut).         |
| `threshold`          | Nombre              | Nombre de membres différents requis (3 par défaut, 1 au minimum).        |
| `selfStar`           | Booléen             | Compte la réaction de l'auteur du message (désactivé par défaut).        |
| `ignoreBots`         | Booléen             | Ignore les messages des bots et des webhooks (activé par défaut).        |
| `allowedChannels`    | Liste de salons     | Seuls ces salons et leurs fils sont surveillés. Vide : tous les salons.  |
| `excludedChannels`   | Liste de salons     | Salons dont les messages ne sont jamais repostés.                        |
| `excludedCategories` | Liste de catégories | Catégories dont les messages des salons ne sont jamais repostés.         |
| `belowThreshold`     | Choix               | `keep` garde le repost sous le seuil (par défaut), `remove` le supprime. |

Le module lit le contenu des messages : l'intent privilégié _Message Content_ doit être activé sur le bot.

---

## Module Salons vocaux temporaires

Remplace un bot comme TempVoice : rejoindre un salon vocal « hub » crée un salon vocal temporaire, y déplace le membre et lui en donne la propriété. Le salon est supprimé dès qu'il n'y reste plus aucun membre (les bots ne comptent pas).

### Comportement automatique

- Le salon est créé dans la catégorie du hub, synchronisé avec ses permissions, avec le débit binaire et la région du hub. Son nom vient du hub (`{user}` est remplacé par le pseudo du membre) et sa limite de membres aussi, sauf si le membre a des réglages mémorisés (voir plus bas).
- Le propriétaire reçoit l'accès au salon (le voir et s'y connecter), sans jamais obtenir plus que ce qu'il a déjà sur le hub : un rôle qui l'empêche de parler ou de se connecter continue de s'appliquer. Le bot s'y donne les permissions dont il a besoin pour le gérer.
- Un membre qui possède déjà un salon temporaire et rejoint un hub est ramené dans son salon au lieu d'en recevoir un deuxième. Après une création, le même membre doit attendre 10 secondes avant d'en créer un autre : le bot le lui dit dans le chat du hub (message effacé au bout de 10 secondes).
- Si le bot n'a pas les permissions nécessaires dans la catégorie du hub (voir le salon, se connecter, gérer les salons, gérer les permissions, déplacer des membres, envoyer des messages), ou si la création échoue, rien n'est créé et le membre en est averti dans le chat du hub.
- Un panneau de contrôle est publié dans le chat textuel du salon vocal. Il affiche le nom du salon, son mode d'accès, sa limite, le nombre d'invités et de bloqués et le propriétaire, et se met à jour à chaque changement ainsi que quand le propriétaire quitte le salon ou y revient.
- Toutes les 10 minutes, et au démarrage du bot, les salons temporaires vides depuis plus d'une minute sont supprimés et ceux supprimés à la main sont oubliés : un salon vidé pendant que le bot était hors ligne disparaît donc à son retour, et les membres restés dans un hub entre-temps reçoivent leur salon. Supprimer un hub à la main le retire de la configuration.
- Quand le module est désactivé, les salons temporaires existants restent en place et leur panneau ne répond plus, mais ils sont toujours supprimés une fois vides (dans les 10 minutes).

### Panneau de contrôle

Seuls le propriétaire et les membres qui peuvent gérer le salon (modérateurs) peuvent utiliser le panneau ; **Récupérer le salon** est ouvert à tous les membres présents dans le salon. Les réponses sont visibles de soi seul. Sur un panneau publié avant cette version, un clic sur un bouton qui n'existe plus publie un nouveau panneau à sa place ; le bouton d'un panneau qui n'est plus le dernier publié renvoie vers celui-ci. Quand le propriétaire est absent au redémarrage du bot, le panneau affiche le bouton **Récupérer le salon** à la tâche de nettoyage suivante.

Le menu **Qui peut rejoindre ?** règle le mode d'accès :

| Mode               | Effet                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Ouvert**         | Les permissions de la catégorie s'appliquent : tout le monde voit le salon et peut le rejoindre.                                                                                                                                                                                                                                                                                                                                             |
| **Sur invitation** | Retire la permission de se connecter à `@everyone` et à chaque rôle réglé sur la catégorie. Le salon reste visible ; le propriétaire et les invités peuvent toujours entrer. Les rôles de modération (administrateur, gérer les salons ou déplacer des membres, sur le serveur ou dans la catégorie) ne sont jamais touchés. Si Discord refuse la modification d'un rôle, le bot répond par une erreur et le salon garde son mode précédent. |
| **Privé**          | Retire en plus la permission de voir le salon : seuls le propriétaire, les invités et les modérateurs le voient.                                                                                                                                                                                                                                                                                                                             |

| Bouton                 | Effet                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Nom et limite**      | Ouvre un formulaire prérempli avec le nom actuel (100 caractères au plus) et la limite de membres (0 pour aucune, 99 au plus). Seul ce qui a changé est appliqué. Discord n'autorise que 2 renommages par salon toutes les 10 minutes : au-delà, le bot indique quand réessayer. Si Discord retient malgré tout le renommage, le bot l'annonce et le nom change dès que Discord le permet. |
| **Membres**            | Affiche les présents, les invités et les bloqués, avec quatre menus : **Inviter**, **Bloquer**, **Déconnecter** (proposé s'il y a quelqu'un d'autre dans le salon) et **Retirer d'une liste** (proposé si un membre est invité ou bloqué).                                                                                                                                                 |
| **Transférer**         | Donne le salon à un membre présent dans le salon qui n'en possède pas déjà un.                                                                                                                                                                                                                                                                                                             |
| **Supprimer**          | Demande confirmation, en indiquant combien de membres seront déconnectés, puis supprime le salon.                                                                                                                                                                                                                                                                                          |
| **Récupérer le salon** | N'apparaît que quand le propriétaire a quitté le salon : un membre présent en prend la propriété, s'il n'en possède pas déjà un autre. Les listes d'invités et de bloqués du salon sont conservées.                                                                                                                                                                                        |

| Menu de **Membres**     | Effet                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Inviter**             | Jusqu'à 10 membres à la fois, qui peuvent voir et rejoindre le salon même sur invitation ou privé, dans la limite de ce qu'ils peuvent déjà faire sur le hub. La réponse propose **Prévenir par message privé** (pendant 15 minutes), qui envoie à chacun un MP avec le lien du salon ; un membre déjà prévenu pour ce salon depuis moins de 10 minutes n'en reçoit pas de nouveau, et le bot signale ceux qui n'acceptent pas les MP. |
| **Bloquer**             | Le membre ne peut plus voir ni rejoindre le salon, et il est déconnecté s'il y est. Les modérateurs (déplacer des membres, gérer le salon ou administrateur) ne peuvent pas être bloqués.                                                                                                                                                                                                                                              |
| **Déconnecter**         | Fait sortir des membres présents dans le salon, sans les bloquer. Mêmes exceptions que pour le blocage.                                                                                                                                                                                                                                                                                                                                |
| **Retirer d'une liste** | Retire des membres des invités ou des bloqués : leur accès suit de nouveau le mode du salon.                                                                                                                                                                                                                                                                                                                                           |

Les listes d'invités et de bloqués sont limitées à 25 membres au total par salon. Les permissions ajoutées à la main sur un salon temporaire pour d'autres membres ou rôles sont laissées telles quelles.

### Réglages mémorisés

Quand le propriétaire change le nom, la limite ou le mode d'accès de son salon, ou modifie ses listes d'invités et de bloqués, ces réglages sont mémorisés pour lui sur le serveur et appliqués à son prochain salon. Les changements faits par un modérateur ne sont pas mémorisés, et un membre qui récupère ou reçoit un salon ne mémorise que les changements qu'il fait lui-même, pas les listes héritées. Si Discord refuse d'appliquer un mode mémorisé, le salon est créé ouvert. Les réglages d'un membre qui n'a pas créé de salon depuis un an sont supprimés.

### Configuration — `/config temp-voice`

| Champ  | Type               | Description                                                                                                                                                         |
| ------ | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `hubs` | Réglages par salon | Pour chaque salon vocal hub, le nom des salons créés (`{user}` pour le pseudo du membre, 100 caractères au plus) et leur limite de membres (0 à 99, 0 pour aucune). |

Le bot refuse un hub où il lui manque une des permissions nécessaires, ou qui est lui-même un salon temporaire. Retirer un hub ne supprime pas les salons qu'il a déjà créés.

---

## Module Anniversaires

Souhaite les anniversaires des membres qui en ont enregistré un, et confronte le paradoxe des anniversaires aux inscriptions du serveur.

### Données conservées

Seuls le jour et le mois de l'anniversaire sont conservés, avec l'identifiant Discord du membre et son choix d'être annoncé ou non : jamais l'année, qui révélerait l'âge. Seul le membre peut enregistrer son anniversaire ; un administrateur peut le supprimer, pas le saisir. Les anniversaires d'un serveur ne valent que pour lui.

Un anniversaire est supprimé définitivement quand son membre le retire (`/birthday remove` ou `/privacy delete`), quand il quitte le serveur, ou quand le module est désactivé sur le serveur (avec l'état des annonces et des paliers). Désactiver le module depuis `/modules` demande donc une confirmation, qui indique combien d'anniversaires seront supprimés. Un départ que le bot n'a pas vu (pendant un arrêt, ou parce que Discord ne lui accorde pas l'intent **Server Members** et que le module est alors écarté au démarrage) est rattrapé par une vérification quotidienne, chaque nuit et au redémarrage du bot, qui vérifie auprès de Discord que chaque membre ayant enregistré un anniversaire est encore sur le serveur ; elle tourne même quand le module est écarté, et supprime aussi les anniversaires d'un serveur où le module est désactivé. Le bot lit pour cela la liste des membres du serveur, et demande à Discord, membre par membre, pour chaque absent de cette liste avant de supprimer son anniversaire, ou pour tous quand la liste est incomplète ou que l'intent manque. Un membre pour qui Discord ne répond pas garde son anniversaire jusqu'à la vérification suivante. Si le bot quitte le serveur, les anniversaires y restent enregistrés, comme la configuration, jusqu'à son retour ; ceux des membres partis entre-temps sont alors supprimés à la vérification suivante.

Le module a besoin de l'intent privilégié **Server Members** (Developer Portal, Bot > Privileged Gateway Intents) pour voir les départs aussitôt, pour lister les membres à l'annonce quotidienne, et pour connaître les membres d'un rôle dans `/birthday stats`. Il déclare aussi l'intent _Guild Voice States_, non privilégié (rien à activer), pour connaître les personnes d'un salon vocal dans `/birthday stats`.

### Annonce quotidienne

Chaque jour, à l'heure et dans le fuseau configurés, le bot souhaite dans le salon des annonces **les anniversaires du jour** des membres qui ont accepté d'être annoncés, par un message en trois temps : un titre (« 🎂 **Joyeux anniversaire !** »), une **carte en image** en pleine largeur, puis la mention des membres fêtés, qui les notifie (une image ne notifie personne). Le cadre de la carte ne change pas, pour qu'on sache toujours qu'elle vient du module : « Anniversaire », « Joyeux anniversaire ! », le pseudo et l'avatar du membre, la date. Quand le serveur a configuré des messages, l'un d'eux, tiré au hasard, est cité entre guillemets sous le titre, `{user}` remplacé par le pseudo, en texte brut (mentions remplacées par le nom du membre, du rôle ou du salon, emojis personnalisés par leur `:nom:`, horodatages par la date, mise en forme Markdown retirée) ; au-delà de deux lignes (une centaine de caractères), il est coupé par des points de suspension. Les messages intégrés ne sont pas dessinés : le titre le dit déjà. Quand plusieurs membres fêtent le même jour, une seule carte les réunit (« Double anniversaire ! », « Triple anniversaire ! », puis « N anniversaires aujourd'hui »), avec au plus trois avatars puis « +N », sans message du serveur. Les mentions sous la carte nomment tous les membres fêtés, en plusieurs messages s'il le faut (100 mentions au plus par message, dans la limite de texte de Discord, titre et texte de la carte compris), et seul le premier porte le titre et l'image. Le texte alternatif de l'image reprend les pseudos, la date et le message du serveur. La carte est **animée** (WebP rejoué en boucle : un lancer d'environ 3 s, environ 2 s de confettis posés, puis un fondu avant le lancer suivant ; ou un seul lancer si `loopCard` est désactivé) : des confettis en 3D jaillissent des portraits vers l'écran, virevoltent, puis se posent autour du texte et des avatars sans les couvrir. Quand les animations sont coupées (réglage « Réduire les animations », lecture automatique désactivée), Discord montre la carte finale, confettis posés. Si l'animation échoue, la carte fixe, aux confettis imprimés, part à la place. Si la carte ne peut pas être dessinée, ou que Discord la refuse (permission de joindre des fichiers manquante, par exemple), le bot publie à la place le message texte : le message configuré tiré au hasard (ou un message intégré), ou celui qui réunit les membres ; quand ce dernier ne tient pas dans un message, « 🎂 Joyeux anniversaire @A, @B et @C ! », en autant de messages qu'il faut (2000 caractères et 100 mentions au plus par message), sans titre ni image. Le 29 février est fêté le 28 les années non bissextiles. Si un rôle d'anniversaire est configuré, il est donné aux membres annoncés et retiré à tous les autres membres qui l'ont, même sans salon des annonces ; un refus de Discord pour un membre (rôle placé au-dessus de celui du bot, par exemple) n'empêche pas les autres. Un membre dont l'anniversaire est supprimé (`/birthday remove`, `/privacy delete` ou `/birthday-admin remove`), ou qui choisit de ne plus être annoncé, perd le rôle aussitôt.

L'annonce de chaque journée est publiée une seule fois. Si le bot est arrêté à l'heure prévue, elle part à son redémarrage s'il a lieu le même jour ; une journée entièrement manquée n'est pas rattrapée. Si Discord ne fournit pas la liste des membres, rien n'est publié et le bot réessaie l'heure suivante. Changer de fuseau ne fait jamais republier une journée déjà annoncée. Les membres mentionnés sont notifiés, sauf ceux qui ont désactivé leurs mentions avec `/pings`.

### Calendrier du mois

Le 1er de chaque mois, avec l'annonce de la journée et juste après elle, le bot publie dans le salon des annonces le **calendrier du mois** en image : la grille des jours (semaines commençant le lundi en français, le dimanche en anglais), titrée « Les anniversaires de novembre », avec sur chaque jour l'avatar des membres qui le fêtent. Un seul membre : son pseudo sous l'avatar ; plusieurs : trois avatars au plus (au-delà de trois membres, deux avatars puis « +N ») et « N anniversaires ». N'y figurent que les membres qui ont accepté d'être annoncés et sont encore sur le serveur : les autres n'apparaissent nulle part, ni dans les avatars, ni dans les nombres, ni dans le texte alternatif. Le 29 février figure le 28 les années non bissextiles. Le court message qui accompagne l'image ne mentionne personne : c'est un calendrier, pas un souhait. Le texte alternatif de l'image liste chaque jour avec les pseudos. Un mois sans aucun anniversaire à montrer ne publie rien : un calendrier vide n'apprend rien et ferait un message de plus chaque mois sur un petit serveur. Le calendrier suit la garantie de l'annonce quotidienne (une seule fois par journée, pas de rattrapage d'un 1er manqué). S'il ne peut pas être dessiné ou que Discord le refuse, il est abandonné pour le mois, sans rien changer aux souhaits du jour. Il se désactive avec `monthlyCalendar`.

### Paliers du paradoxe des anniversaires

Avec n inscriptions, la probabilité qu'au moins deux partagent une date vaut 1 − ∏(365 − k)/365 pour k de 0 à n − 1 : elle dépasse 50 % à 23 inscriptions et 99 % à 57. Quand un enregistrement fait franchir un palier, le bot l'annonce une seule fois par serveur, dans un embed qui donne aussi la probabilité d'une date partagée et le prochain palier :

- au 23ᵉ anniversaire enregistré ;
- à la première date partagée, avec le nombre d'inscriptions à ce moment-là, comparé à l'espérance théorique (environ 24,6) ;
- au 57ᵉ anniversaire enregistré.

Ces annonces ne citent que des chiffres : ni membre, ni date. Tous les anniversaires comptent, y compris ceux qui ne sont pas annoncés. Un palier franchi alors que ses annonces sont désactivées, qu'aucun salon des annonces n'est défini ou que la publication échoue est retenu sans être annoncé. Les pourcentages ont une décimale, tronquée et jamais arrondie au-dessus : 98,88 % s'affiche 98,8 %, jamais 99 %.

### `/birthday set <day> <month> [announce]`

Enregistre ou modifie l'anniversaire du membre. Une date qui n'existe pas (30 février…) est refusée ; le 29 février est accepté. Avec `announce: False`, l'anniversaire n'est jamais annoncé, ni nommé, ni affiché : il compte seulement dans les statistiques. Ce compte peut laisser deviner qu'une date est prise (en voyant le nombre de dates partagées changer), jamais par qui. La réponse, visible du membre seul, est la fiche d'anniversaire décrite sous `/birthday show`, titrée « Anniversaire enregistré ».

### `/birthday show` et `/birthday remove`

Affiche ce que le module conserve sur le membre, ou le supprime. Réponses visibles du membre seul. `/birthday show` répond par une fiche encadrée à la couleur du module : la date, le salon où elle est annoncée (« Sera annoncé dès qu'un salon d'annonces sera défini » quand aucun ne l'est, ou « Non annoncé », compté seulement dans `/birthday stats`), les jumeaux d'anniversaire, puis en petit ce qui est conservé et comment le supprimer. À côté de la date, sur la fiche de `/birthday set` comme de `/birthday show`, un bouton **Ne plus annoncer mon anniversaire** (ou **Annoncer mon anniversaire**) change ce choix sans retaper la date, et met la fiche à jour ; il agit toujours sur l'anniversaire de qui clique, et retire aussitôt le rôle d'anniversaire quand l'anniversaire n'est plus annoncé.

### Jumeaux d'anniversaire

La réponse de `/birthday set` et de `/birthday show` indique aussi avec qui le membre partage sa date sur le serveur : « Vous partagez votre date avec @A et @B. », ou rien quand personne ne la partage. Ne sont nommés que les membres qui ont accepté d'être annoncés et qui sont encore sur le serveur ; un membre caché n'est jamais nommé ni compté. Un membre caché voit lui aussi ses jumeaux annoncés, déjà visibles dans `/birthday upcoming`. La date est celle enregistrée : le 29 février n'a pour jumeaux que d'autres 29 février, comme dans `/birthday stats`, même s'il est fêté le 28 les années non bissextiles. Au-delà de dix jumeaux, les suivants sont comptés (« et 3 autres membres »). Personne n'est notifié. Si Discord ne dit pas qui est encore sur le serveur, la ligne est omise.

### `/birthday upcoming`

Liste les anniversaires des 30 prochains jours, aujourd'hui compris, dans le fuseau du serveur, pour les seuls membres qui ont accepté d'être annoncés. La liste est encadrée à la couleur du module, comme la réponse quand aucun anniversaire n'approche. Personne n'est notifié. Si la liste dépasse les 4 000 caractères qu'un tel message peut contenir, les anniversaires les plus lointains sont omis, et une dernière ligne indique combien.

### `/birthday stats [role | channel]`

Le paradoxe des anniversaires appliqué au serveur, en **image** : l'icône du serveur, le nombre d'anniversaires enregistrés, la probabilité théorique d'une date partagée, le nombre de dates réellement partagées, le nombre d'inscriptions au moment de la première date partagée (face aux 24,6 qu'attend la théorie en moyenne), le nombre d'inscriptions qui manquent pour atteindre une chance sur deux (ou « Seuil dépassé »), la courbe de la probabilité selon le nombre d'inscriptions (de 0 à 70, au-delà si le serveur en compte plus), avec ses seuils de 50 % et 99 % et un point « vous êtes ici », et la répartition des anniversaires **par mois**. Jamais par jour : le compte d'un jour pourrait trahir la date d'un membre qui a choisi de ne pas être annoncé. Le message garde un résumé en texte, pour les lecteurs d'écran et la recherche, avec la note sur les naissances inégalement réparties dans l'année ; l'image a un texte alternatif qui reprend les chiffres et les mois. Une date partagée n'est nommée, dans le texte, que si tous les membres qui la partagent ont accepté d'être annoncés ; les autres sont seulement comptées, et l'image n'en nomme aucune. Personne n'est cité ni notifié. Si l'image ne peut pas être dessinée, le bot répond par le texte seul.

Avec `role` (un rôle) ou `channel` (un salon vocal ou de conférence), le calcul porte sur les seuls anniversaires des membres de ce rôle, ou des personnes connectées à ce salon au moment de la commande : une soirée en vocal, une équipe. La réponse le précise (« 14 anniversaires enregistrés sur 31 membres du rôle » ; les bots ne sont pas comptés) et donne la probabilité théorique et les dates partagées du groupe, avec les mêmes règles que pour le serveur entier, ainsi que le nombre d'inscriptions qui manquent au groupe pour dépasser une chance sur deux ; la première date partagée, suivie pour le serveur seulement, n'y figure pas, ni dans le texte ni sur la carte. Avec moins de deux anniversaires dans le groupe, la réponse le dit au lieu de donner des chiffres. Les deux options ensemble sont refusées, en message visible de soi seul. Sur un grand serveur, lister les membres du rôle peut prendre quelques secondes.

### `/birthday-admin remove <member>`

**Permission requise :** Administrateur

Supprime l'anniversaire d'un membre. Il n'existe volontairement aucune commande pour enregistrer celui de quelqu'un d'autre. Réponse éphémère.

### Configuration — `/config birthday`

| Champ               | Type             | Description                                                                                                                                                                                                                                                   |
| ------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `channel`           | Salon            | Salon des annonces. Tant qu'il n'est pas défini, rien n'est annoncé.                                                                                                                                                                                          |
| `role`              | Rôle             | Rôle donné pour la journée aux membres annoncés. Sans rôle, rien n'est attribué.                                                                                                                                                                              |
| `timeZone`          | Choix            | Fuseau horaire des journées du serveur (Europe/Paris par défaut).                                                                                                                                                                                             |
| `hour`              | Nombre           | Heure des annonces, de 0 à 23 (9 par défaut).                                                                                                                                                                                                                 |
| `messages`          | Liste de chaînes | Messages d'anniversaire tirés au hasard, cités sur la carte quand un seul membre est fêté ; `{user}` est remplacé par le membre. Vide : la carte n'en cite aucun. Le message choisi sert aussi à l'annonce en texte seul, qui prend sinon un message intégré. |
| `paradoxMilestones` | Booléen          | Annoncer les paliers du paradoxe des anniversaires (activé par défaut).                                                                                                                                                                                       |
| `monthlyCalendar`   | Booléen          | Publier le calendrier des anniversaires du mois, le 1er de chaque mois (activé par défaut).                                                                                                                                                                   |
| `loopCard`          | Booléen          | Rejouer la carte animée en boucle, environ 2 s sur les confettis posés puis un fondu entre deux lancers (activé par défaut ; désactivé : jouée une fois).                                                                                                     |

---

## Module Ancienneté

Fête l'ancienneté des membres sur le serveur et l'anniversaire du serveur. Le module enregistre le dernier jour annoncé de chaque serveur et les anciennetés recalculées par un administrateur (`/seniority-admin recompute`), avec le jour où le bot a constaté le départ du membre ; la date d'arrivée d'un membre et la date de création du serveur viennent de Discord. Il a besoin de l'intent privilégié **Server Members** pour lister les membres et leur date d'arrivée. La recherche de messages du recalcul n'abonne le bot à aucun intent de plus, mais Discord ne l'ouvre qu'aux applications qui ont l'accès **Message Content** ; Discord y renvoie les plus anciens messages du membre, contenu compris, mais seule la date du plus ancien sert : leur contenu n'est ni utilisé ni enregistré.

### Annonces quotidiennes

Chaque jour, à l'heure et dans le fuseau configurés, le bot publie dans le salon des annonces (l'anniversaire du serveur dans son propre salon, si `serverChannel` est défini) :

1. **L'ancienneté** : les membres dont l'ancienneté (leur arrivée sur le serveur, ou la date recalculée par un administrateur) part d'un jour comme aujourd'hui il y a une année pleine ou plus, du plus ancien au plus récent. Une carte de fête, animée comme celle des anniversaires (en boucle, ou une seule fois si le `loopCard` de `/config seniority` est désactivé), montre les avatars des trois premiers puis « +N » pour les autres ; jusqu'à trois fêtés, elle donne leur pseudo et leur nombre d'années, au-delà le nombre de membres par ancienneté (« 5 ans : 3 · 4 ans : 8 »), pour les trois anciennetés les plus longues, les autres membres étant comptés ensemble (« autres : 12 »). Le message suit le même schéma que celui des anniversaires : le titre (« 🎉 **Ancienneté sur le serveur** »), la carte en pleine largeur, puis tous les membres fêtés, une ligne par ancienneté (« **5 ans** · @A @B »), de la plus longue à la plus courte, en plusieurs messages s'il le faut (100 mentions au plus par message, dans la limite de texte de Discord, titre et texte de la carte compris ; une ligne coupée entre deux messages reprend son ancienneté), et seul le premier porte le titre et l'image. Les membres sont mentionnés en @silent : la mention reste visible, sans notification push, puisque personne ne s'est inscrit pour cette fête. Sans image, le titre et les lignes partent seuls. Le texte alternatif de l'image nomme tout le monde avec son ancienneté, dans la limite de 1024 caractères. Les bots n'y figurent pas. Discord remet la date d'arrivée à zéro quand un membre quitte puis revient : un administrateur peut la corriger avec `/seniority-admin recompute` (voir plus bas). Une arrivée un 29 février est fêtée le 28 les années non bissextiles.
2. **L'anniversaire du serveur**, le jour anniversaire de sa création : une carte de fête animée (en boucle, ou une seule fois si le `loopCard` de `/config seniority` est désactivé) avec l'icône du serveur, sa date de création, son nombre de membres et la plus ancienne présence parmi les membres (bots exclus, ancienneté recalculée comprise), en pleine largeur sous une ligne de texte sans mention.

Si une image ne peut pas être dessinée, ou si Discord la refuse (permission d'envoyer des fichiers retirée), l'annonce part en texte seul, avec les mêmes informations. Chaque image a un texte alternatif.

Chacune des deux annonces peut être désactivée. Les annonces de chaque journée sont publiées une seule fois. Si le bot est arrêté à l'heure prévue, elles partent à son redémarrage s'il a lieu le même jour ; une journée entièrement manquée n'est pas rattrapée. Si Discord ne fournit pas la liste des membres, rien n'est publié et le bot réessaie l'heure suivante. Changer de fuseau ne fait jamais republier une journée déjà annoncée. Une annonce qui échoue (salon supprimé, permission retirée) n'empêche pas l'autre. Les fêtés de l'ancienneté sont mentionnés sans notification push ; ceux qui ont désactivé leurs mentions avec `/pings` ne sont pas mentionnés du tout.

### `/seniority-admin recompute <member>`

**Permission requise :** Administrateur

Fait partir l'ancienneté d'un membre de son premier message sur le serveur quand il précède son arrivée actuelle : c'est le cas d'un membre parti puis revenu, dont Discord a remis la date d'arrivée à zéro. Le bot cherche ce premier message avec la recherche de messages de Discord, dans les salons qu'il peut lire ; un message supprimé ne compte plus. La date retenue est la plus ancienne entre l'arrivée actuelle, ce premier message et un recalcul précédent : un message supprimé depuis ne fait pas reculer l'ancienneté. Elle n'est enregistrée que si elle précède l'arrivée actuelle, et sert alors aux fêtes d'ancienneté et à la plus ancienne présence de la carte du serveur.

La réponse, visible du seul administrateur, donne la date retenue et l'arrivée actuelle ; si Discord refuse la recherche (accès Message Content non activé pour l'application, aucun salon lisible), elle le dit plutôt que d'inviter à réessayer. Le jour fêté devient celui du premier message : l'année du recalcul, un membre peut donc être fêté deux fois, ou pas du tout, selon que ce jour tombe après ou avant celui de son arrivée. Seul un membre présent peut être recalculé, jamais un bot. Si Discord indexe encore les messages du serveur, la commande attend jusqu'à une minute (plus si Discord limite le débit des recherches) puis demande de réessayer plus tard ; de même quand Discord indexe encore l'historique ancien et qu'aucun message plus ancien n'est trouvé. Le recalcul se fait membre par membre, à la demande : il n'existe pas de recalcul de tout le serveur.

Une ancienneté recalculée est conservée un an après le départ du membre, pour rester juste s'il revient dans l'année, puis supprimée ; un retour constaté par le bot annule le décompte. Le bot vérifie chaque jour, d'après la liste des membres du serveur (en demandant à Discord, membre par membre, pour chaque absent de cette liste, ou pour tous quand elle est incomplète ou indisponible), qui a quitté le serveur ou y est revenu : le départ est daté à un jour près, ou au redémarrage du bot s'il a eu lieu pendant une panne. Si le bot quitte le serveur, les anciennetés recalculées et leurs dates de départ restent enregistrées jusqu'à son retour, comme la configuration. Une ancienneté recalculée est aussi supprimée par `/privacy delete`, ce qui n'empêche pas un administrateur de la recalculer ensuite, et quand le module est désactivé : `/modules` demande alors confirmation en indiquant combien d'anciennetés recalculées seraient perdues.

### Configuration — `/config seniority`

| Champ                 | Type    | Description                                                                                                                                                                                     |
| --------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `channel`             | Salon   | Salon des annonces : l'ancienneté des membres, et l'anniversaire du serveur s'il n'a pas son propre salon. Tant qu'il n'est pas défini, l'ancienneté n'est pas annoncée.                        |
| `serverChannel`       | Salon   | Salon de l'anniversaire du serveur. Non défini, ou supprimé depuis : le salon des annonces.                                                                                                     |
| `timeZone`            | Choix   | Fuseau horaire des journées du serveur (Europe/Paris par défaut).                                                                                                                               |
| `hour`                | Nombre  | Heure des annonces, de 0 à 23 (9 par défaut).                                                                                                                                                   |
| `memberAnniversaries` | Booléen | Annoncer l'ancienneté des membres (activé par défaut).                                                                                                                                          |
| `serverAnniversary`   | Booléen | Annoncer l'anniversaire du serveur (activé par défaut).                                                                                                                                         |
| `loopCard`            | Booléen | Rejouer les cartes d'ancienneté et d'anniversaire du serveur en boucle, environ 2 s sur les confettis posés puis un fondu entre deux lancers (activé par défaut ; désactivé : jouées une fois). |

---

## Module Thread Creator

Crée automatiquement un fil de discussion sous chaque nouveau message dans un salon configuré.

### Comportement automatique

Dès qu'un message est posté dans le salon configuré :

1. Le bot crée un fil dont le nom est généré depuis le template configuré
2. Si un message de bienvenue est configuré, le bot le poste dans le fil

**Variables disponibles dans le template de nom :**

| Variable           | Valeur                                           |
| ------------------ | ------------------------------------------------ |
| `{messageAuthor}`  | Nom d'affichage ou pseudo de l'auteur            |
| `{messageContent}` | 50 premiers caractères du message                |
| `{timestamp}`      | Heure au format `JJ/MM HH:MM` (locale française) |

**Template par défaut :** `Discussion - {messageAuthor}`  
**Message de bienvenue par défaut :** `💬 Utilisez ce fil pour discuter de ce sujet !`

> [!NOTE]
> Les valeurs par défaut suivent la langue du serveur (`/config core`) : tant
> qu'un administrateur n'a pas saisi sa propre valeur, le message de bienvenue
> par défaut s'affiche dans la langue configurée et change si on bascule la
> langue. Dès qu'une valeur est définie manuellement, elle est figée et
> n'est plus affectée par la langue. Dans `/config`, une valeur encore par
> défaut est signalée par le marqueur _(par défaut)_, ce qui permet de voir
> d'un coup d'œil ce qui a réellement été configuré.

**Limites :**

- Noms de fils tronqués à 100 caractères (limite Discord)
- Rate limit : 5 fils max par fenêtre de 10 secondes par serveur — les créations excédentaires sont **mises en file d'attente** (FIFO, par serveur) et traitées dès que la fenêtre se libère, au lieu d'être ignorées. File en mémoire : perdue au redémarrage.
- Messages de bots ignorés
- Ne fonctionne pas dans les fils, salons vocaux, forum ou annonces

**Erreurs gérées silencieusement :**

- Message supprimé avant création du fil
- Salon supprimé alors que des messages attendaient leur fil
- Fil déjà ouvert sur le message (par un membre ou un autre bot)
- Limite de fils actifs atteinte
- Permissions insuffisantes

Si le bot peut créer des fils mais pas y écrire, le fil est créé sans son
message de bienvenue : un avertissement par heure et par salon dans les logs.

### Configuration — `/config thread-creator`

Depuis la v2.0.0, le module utilise le système de configuration générique. Il n'a
plus de commande dédiée : la configuration se fait via `/config thread-creator`
(réservé aux administrateurs) et l'activation/désactivation via `/modules`.

| Champ                | Type           | Description                                                                                  |
| -------------------- | -------------- | -------------------------------------------------------------------------------------------- |
| `channels`           | Salons (liste) | Salons à surveiller (un ou plusieurs, multi-select). Liste vide = rien n'est surveillé.      |
| `welcomeMessage`     | Texte          | Message posté automatiquement dans chaque fil créé.                                          |
| `threadNameTemplate` | Texte          | Template du nom des fils — variables : `{messageAuthor}`, `{messageContent}`, `{timestamp}`. |

Il n'y a plus de flag `actif` : désactiver le module via `/modules` arrête la
surveillance sans effacer la configuration.

Le module déclare l'intent privilégié _Message Content_, qui doit être activé sur le bot : le contenu ne sert que si le modèle de nom contient `{messageContent}`.

---

## Module Message Log

Consigne les messages supprimés et modifiés dans un salon réservé au staff.

### Messages supprimés

Pour chaque message supprimé, le bot poste dans le salon des logs l'auteur, le salon, la date d'envoi, le texte et le nom des pièces jointes (en citation, pour qu'un membre ne puisse pas imiter une ligne du log), avec en pied l'ID de l'auteur et l'ID du message. Les mentions ne notifient personne.

- **Seuls les messages en cache sont consignés** : ceux reçus depuis le démarrage du bot et encore en mémoire (environ 200 par salon). Pour un message plus ancien, Discord ne transmet ni l'auteur ni le contenu : rien n'est consigné.
- **Texte trop long** : quand le log dépasse la taille d'un embed, le texte complet est joint en fichier.
- **Pièces jointes** : seul leur nom est consigné, leur lien ne fonctionne plus après la suppression.
- **Auteur de la suppression** : affiché seulement quand le journal d'audit le confirme, c'est-à-dire quand un modérateur supprime le message d'un autre membre. Le bot attend 1,5 seconde que l'entrée apparaisse, et il lui faut la permission _Voir les logs du serveur_. Discord regroupe les suppressions successives d'un même modérateur dans une seule entrée : le bot ne nomme le modérateur que si l'entrée est nouvelle (créée au plus 10 secondes avant la réception de la suppression, ou 2 secondes après) ou si son compteur a augmenté depuis sa dernière lecture, à raison d'une suppression par unité. Une entrée ancienne vue pour la première fois (après un redémarrage) sert seulement de référence, et le bot oublie une entrée 5 minutes après la dernière suppression qui lui a été attribuée. Quand plusieurs modérateurs suppriment des messages du même auteur, les suppressions sont attribuées dans l'ordre où elles ont eu lieu. En cas de doute, aucun nom n'est affiché, en particulier quand un membre supprime son propre message. Limite connue : si un modérateur supprime un message que le bot ne consigne pas (hors cache) puis, dans les 5 minutes, l'auteur supprime lui-même un autre message du même salon, ce modérateur peut être nommé à tort ; de même quand l'entrée du journal d'audit tarde à être écrite. De même, quand l'auteur supprime lui-même un message juste avant ou au milieu d'une rafale de suppressions du modérateur, le journal d'audit ne permet pas de les distinguer : le nom du modérateur peut se retrouver sur la suppression de l'auteur et manquer sur l'une des siennes. Lors d'une rafale de suppressions, l'attente de 1,5 seconde n'est faite qu'une fois.

Une suppression en masse produit un log par salon concerné avec le nombre de messages et, en fichier joint, le contenu de ceux qui étaient en cache et écrits par des membres.

### Messages modifiés

Si l'option est active, chaque modification du texte d'un message en cache est consignée avec le contenu avant et après et un lien vers le message. Quand l'un des deux textes dépasse 1 024 caractères (un emoji compte pour deux), les deux versions complètes sont jointes en fichier. Les mises à jour qui ne changent pas le texte (chargement d'un aperçu de lien, épinglage) sont ignorées.

### Ce qui n'est pas consigné

Les messages des bots, des webhooks et les messages système, ceux des salons et catégories exclus et ceux du salon des logs lui-même. Le bot ne stocke rien : le contenu n'est conservé que dans son cache en mémoire, puis dans le salon des logs.

### Configuration — `/config message-log`

| Champ                | Type               | Description                                                       |
| -------------------- | ------------------ | ----------------------------------------------------------------- |
| `logChannel`         | Salon              | Salon des logs. Tant qu'il n'est pas défini, rien n'est consigné. |
| `excludedChannels`   | Salons (liste)     | Salons dont les messages ne sont pas consignés.                   |
| `excludedCategories` | Catégories (liste) | Catégories dont les messages des salons ne sont pas consignés.    |
| `logEdits`           | Booléen            | Consigne aussi les messages modifiés. Activé par défaut.          |

Un forum ou un fil précis ne se sélectionne pas dans les salons exclus : excluez sa catégorie. Dans le salon des logs, le bot a besoin de _Voir le salon_, d'_Envoyer des messages_, d'_Intégrer des liens_ et de _Joindre des fichiers_. Sans les trois premières, rien n'est consigné ; sans la dernière, les logs partent sans fichier joint. Le salon des logs doit être réservé au staff : le contenu des messages y est publié quel que soit le salon d'origine, fils privés compris. Pour ne pas consigner un salon sensible, excluez-le. Le module lit le contenu des messages : l'intent privilégié _Message Content_ doit être activé sur le bot.

---

## Module Honeypot

Piège les bots de spam et les comptes piratés, qui postent dans tous les salons sans les lire.

### Comportement automatique

Quand un membre écrit dans un salon piège, le bot le softban : il le bannit en supprimant ses messages de toute la durée de purge, sur tout le serveur, puis lève aussitôt le bannissement. Le membre peut revenir avec une invitation. La raison inscrite au journal d'audit est « Honeypot : message dans #salon ».

- **Membres épargnés** : le propriétaire du serveur, les membres qui ont la permission _Gérer les messages_ dans le salon piège (y compris par une permission de catégorie ou de salon, et les administrateurs) et ceux qui ont l'un des rôles exemptés. Les messages des bots, des webhooks et les messages système sont ignorés.
- **Une seule sanction par rafale** : les messages suivants du même membre dans les 60 secondes ne déclenchent pas de nouvelle sanction ni de nouveau log. Si le bot n'a pas pu vérifier le membre (erreur de l'API Discord), rien n'est appliqué et le message suivant relance le piège.
- **Bannissement impossible** (rôle du membre au-dessus de celui du bot, ou permission _Bannir des membres_ manquante) : le bot supprime seulement le message piège et le signale dans le log, puis supprime aussi les messages suivants de la rafale. Si même la suppression échoue, le log demande de supprimer le message à la main.
- **Débannissement impossible** : le membre reste banni et le log demande de le débannir à la main.
- **Auteur déjà banni** (il a quitté le serveur et un modérateur l'a banni entre-temps) : le bot ne fait rien, pour ne pas lever ce bannissement.

Les fils d'un salon piège sont piégés eux aussi ; la raison du journal d'audit nomme alors le salon piège, pas le fil. Seuls les salons textuels, d'annonces et vocaux se choisissent comme salons pièges.

### Log

Si un salon des logs est défini, chaque déclenchement y est consigné : l'auteur, le salon piège, le message en citation (texte et nom des pièces jointes) et le résultat de la sanction, avec l'ID de l'auteur en pied. Un message trop long est coupé pour tenir dans le log. Les mentions ne notifient personne. Le bot y a besoin de _Voir le salon_, d'_Envoyer des messages_ et d'_Intégrer des liens_ ; sans elles, la sanction s'applique sans log. Le salon des logs doit être réservé au staff : le message piégé y est cité quel que soit le salon d'origine, fils privés compris.

### Compteur

Si un salon du compteur est défini, le bot y publie un message « 🍯 Le pot de miel » qui compte les membres pris au piège (« 🐝 12 petites abeilles sont tombées dans le piège. ») et indique quand le dernier s'est fait prendre. Le message est modifié à chaque prise, sans notifier personne ; il apparaît à la première prise qui suit le choix du salon. Chaque déclenchement compte, même quand la sanction échoue, mais pas les membres épargnés ni les messages suivants d'une rafale. Le compte est tenu par serveur, même sans salon du compteur, et part de zéro à l'activation de cette fonction. Plusieurs prises rapprochées (un raid) sont regroupées en une seule modification, et la mise à jour du compteur ne retarde jamais la sanction. Si le message est supprimé, le bot en publie un nouveau à la prise suivante ; si le salon change, est retiré de la configuration, ou si le nouveau salon est inutilisable, l'ancien message est supprimé à la prise suivante. Si le bot perd ses permissions dans le salon du compteur sans que le salon change, le message reste en place, figé, et reprend son compte à la première prise qui suit leur retour. Si la base de données est indisponible, les prises non enregistrées sont ajoutées à la suivante. Le bot y a besoin de _Voir le salon_, d'_Envoyer des messages_ et d'_Intégrer des liens_. Le compteur peut être affiché dans le salon piège lui-même, où il sert aussi d'avertissement.

### Configuration — `/config honeypot`

| Champ            | Type           | Description                                                                            |
| ---------------- | -------------- | -------------------------------------------------------------------------------------- |
| `trapChannels`   | Salons (liste) | Salons pièges. Tant qu'aucun n'est défini, le module ne fait rien.                     |
| `logChannel`     | Salon          | Salon où chaque déclenchement est consigné.                                            |
| `counterChannel` | Salon          | Salon où le bot tient le compteur des membres pris au piège.                           |
| `exemptRoles`    | Rôles (liste)  | Rôles jamais sanctionnés.                                                              |
| `purgeWindow`    | Durée          | Ancienneté des messages supprimés par le softban. 1 h par défaut, plafonnée à 7 jours. |

Le bot a besoin de la permission _Bannir des membres_, et de _Gérer les messages_ dans les salons pièges pour supprimer le message quand il ne peut pas bannir. Signalez clairement le salon piège (nom, sujet, message épinglé) pour que les vrais membres n'y écrivent pas. Le module lit le contenu des messages des salons pièges pour le log : l'intent privilégié _Message Content_ doit être activé sur le bot.

---

## Module Message Quote

Cite les messages Discord dont le lien est posté sur le serveur.

### Comportement automatique

Quand un membre poste un lien vers un message (`https://discord.com/channels/…`, y compris `ptb.` et `canary.`), le bot répond avec une citation, mise en page comme les reposts du starboard :

- en petit, l'auteur, le salon d'origine et la date du message (« il y a 2 heures »), puis le texte, avec l'avatar de l'auteur à côté ;
- si le message cité répond à un autre, celui-ci est cité en petit sous l'auteur (« ↪ @auteur : début du message », 150 caractères au plus), à côté de l'avatar, et le texte passe alors en dessous, sur toute la largeur ;
- les embeds (titre et description, cités), les stickers animés et les autres fichiers en liens (3 au plus) ;
- les images, vidéos et stickers en galerie (10 au plus), y compris l'image des embeds ;
- sous un trait, « 💬 Cité par @membre » et, à côté, un bouton « Aller au message » qui ouvre l'original ; sur la dernière citation, ce bouton passe sous la ligne, suivi du bouton « 🗑️ Supprimer ».

Le liseré de la citation prend la couleur de rôle de l'auteur, à défaut un lavande clair. Un message mis en page avec des composants (Components V2) est cité avec le texte et les médias de ses composants. Ni l'auteur affiché, ni le membre qui cite, ni les mentions présentes dans le message cité ne notifient personne, et la citation part en @silent : le message qui contient le lien a déjà notifié le salon. Un message de webhook est signé du nom du webhook.

Un message transféré est cité avec son contenu transféré, signalé par « ↪ Message transféré ». Un message sans texte montre ses embeds, ses fichiers ou ses médias ; s'il n'a rien de tout cela, le bot indique qu'il n'a pas de texte.

**Ce qui n'est pas cité :**

- Les liens vers un autre serveur
- Les messages d'un salon que le membre qui poste le lien ne peut pas lire (voir le salon et lire l'historique ; pour un fil privé, en être membre ou pouvoir gérer les fils). Dès que le membre peut lire le message, il est cité, quel que soit le salon où le lien est posté : c'est au membre de juger ce qu'il partage.
- Les citations publiées par le bot lui-même (ses autres messages, comme les annonces, restent citables)
- Les messages d'un salon NSFW, sauf si le lien est posté dans un salon NSFW
- Les liens entre chevrons (`<https://…>`), dans du code ou sous spoiler
- Les messages des salons et catégories exclus, et les liens postés dans un salon exclu
- Les liens postés par des bots

Au plus 3 messages sont cités par message, les doublons sont ignorés ; chacun a son cadre et son bouton « Aller au message », le bouton « Supprimer » n'apparaît que sous le dernier. Les citations se partagent les 4000 caractères d'un message : un texte trop long est coupé, sans jamais laisser un spoiler à moitié ouvert. Si le message contenant le lien a été supprimé entre-temps, la citation est publiée sans y répondre. Si le message auquel répond le message cité a été supprimé ou si le bot ne peut pas le lire, la citation est publiée sans lui. Si aucun lien n'est citable, le bot ne répond pas. Une image ou une vidéo sous spoiler reste floutée dans la galerie, et un aperçu de lien dont le lien (ou l'image) est sous spoiler reste flouté, sans son titre ni sa description ; dès que le texte cité contient un spoiler, un aperçu dont le lien n'y figure pas en clair (lien raccourci ou redirigé, embed d'un bot) l'est aussi. Un fichier sous spoiler est listé sous spoiler. Si Discord refuse l'un des médias, la citation est publiée sans galerie, ses images et vidéos listées en liens et ses stickers nommés. Le bot a besoin, dans le salon du lien, de _Voir le salon_, d'_Envoyer des messages_ (_dans les fils_ pour un fil) et de _Voir les anciens messages_ ; sans elles, il ne répond pas.

### Bouton « Supprimer »

Supprime la citation. Il est réservé au membre qui a posté le lien, aux auteurs des messages cités et aux membres qui peuvent gérer les messages du salon ; les autres reçoivent une réponse visible d'eux seuls.

### Configuration — `/config message-quote`

| Champ                | Type               | Description                                                                              |
| -------------------- | ------------------ | ---------------------------------------------------------------------------------------- |
| `excludedChannels`   | Salons (liste)     | Salons dont les messages ne sont jamais cités, et où les liens postés ne sont pas cités. |
| `excludedCategories` | Catégories (liste) | Catégories dont les salons sont traités comme des salons exclus.                         |

Le module lit le contenu des messages : l'intent privilégié _Message Content_ doit être activé sur le bot.

---

## Module LaTeX

Affiche des formules mathématiques LaTeX, ou des textes qui en contiennent, sous forme d'image : noir sur blanc par défaut, ou blanc sur gris foncé avec le thème `dark`.

Le rendu passe par MathJax : les commandes de base de LaTeX et les extensions `amsmath`/`amssymb` (environnements `align`, `pmatrix`, `cases`…, `\mathbb`, `\mathfrak`…), `mathtools`, `boldsymbol`, `braket`, `cancel`, `color` et `mhchem` (`\ce{…}`) sont disponibles, ainsi que `\newcommand` et `\def`. Des macros courantes sont prédéfinies :

- ensembles de nombres : `\NN`, `\ZZ`, `\QQ`, `\RR`, `\CC`, `\KK`, `\PP`, `\EE`, `\RRp` (ℝ₊) ;
- ensembles : `\union`, `\sect`, `\bigunion`, `\bigsect`, `\without` (∖), `\symdiff` (△), `\comp{A}` (complémentaire), `\powerset` (𝒫) ; `\emptyset` s'affiche ∅ comme `\varnothing` ;
- délimiteurs qui s'adaptent avec `*` (`\abs*{\frac{a}{b}}`) ou une taille (`\abs[\big]{x}`) : `\abs`, `\norm`, `\floor`, `\ceil`, `\inner`, et `\set{x \in \RR \given x > 0}`, dont la barre `\given` suit la taille des accolades (hors d'un `\set`, `\given` vaut `\mid`, comme dans `P(A \given B)` ; ce `\set` remplace celui de `braket`, dont `\Set` reste disponible) ;
- divers : `\card{A}`, `\range{1}{n}` ({1,…,n}), `\indic_A` (indicatrice), `\eps` (ε), `\dd` (le d de `\int f(x) \dd x`).

Un `\newcommand` du message peut les redéfinir. Les documents LaTeX complets, `\usepackage` et TikZ ne le sont pas. Le texte est composé sur une largeur de 32 em, mot par mot, et les lignes coupées sont justifiées comme en LaTeX ; une formule centrée trop longue passe à la ligne à cette largeur. Une image qui dépasse encore 2 400 pixels de large ou 4 000 de haut est réduite. Un rendu trop lourd (plus de 1 000 substitutions de macros ou une expansion de plus de 2 048 caractères dans une formule, plus de 5 secondes de calcul, ou un dessin démesuré) est refusé avec une erreur, pour ne pas bloquer le bot.

### `/latex <formula>`

Répond publiquement avec l'image d'une formule, en mode « display » (comme entre `$$ … $$`). La formule s'écrit sans délimiteurs `$`, en 1 000 caractères au plus ; elle sert aussi de texte alternatif à l'image. Une formule invalide (commande inconnue, accolade manquante, macro qui s'appelle sans fin…) donne une réponse visible de soi seul, avec le message d'erreur de MathJax. Les macros définies par `\newcommand` ou `\def` ne valent que pour l'image où elles sont écrites.

### Textes dans le chat

Avec la détection automatique (activée par défaut), un message qui contient du LaTeX est rendu en image, en entier. Il en contient s'il a :

- un `\begin{…}` de l'un des environnements pris en charge ci-dessous ;
- une formule entre `\[ … \]` ou `\( … \)` qui contient un chiffre, l'un de `\ ^ _ { } = + - * / < >`, ou tient en une ou deux lettres ;
- une formule entre `$$ … $$` qui tient en un mot ou contient l'un de `\ ^ _ { } =` ;
- une formule `$ … $` dont le `$` ouvrant est suivi d'un caractère, le `$` fermant précédé d'un caractère et suivi d'autre chose qu'une lettre, un chiffre ou un `$`, et dont le contenu a une lettre ou l'un de `\ ^ _ { } =`. S'il n'a aucun de `\ ^ _ { } =` mais des espaces, il ne doit ni commencer et finir par un chiffre (`$5 et 10$`), ni contenir de mot d'au moins trois lettres (`$5 for a sandwich … 7$`).

Les prix (`5$ ou 10$`, `entre $5 et $10`, `$15$`, `$5 et 10$`, `earn $$$`), les variables de shell (`$SRC/$DST`, `$HOME:$PATH`, `$FOO$BAR`), les crochets échappés du Markdown (`\[lien\]`) et le LaTeX dans du code (`` `…` ``, ` ```…``` `) ne déclenchent donc rien, pas plus qu'un message qui contient un spoiler (`||…||`, hors formule), pour ne pas le dévoiler. Désactiver la détection ne laisse que la commande `/latex` ; une réponse déjà postée est retirée à la prochaine modification de son message.

Le texte est rendu avec ses formules entre `$ … $` au fil du texte, et entre `$$ … $$`, `\[ … \]` ou dans un environnement `equation`, `align`, `gather`, `multline`, `flalign`, `alignat` ou `eqnarray` (étoilé ou non) centrées sur leur propre ligne. Par exemple : `Montrer que toute fonction polynomiale bornée sur $\mathbb{R}$ est constante.` Le texte passe à la ligne tout seul ; chaque retour à la ligne du message, ou `\\`, commence une nouvelle ligne, et une ligne vide sépare deux paragraphes. Les listes `itemize` et `enumerate` sont mises en page avec leurs puces ou leurs numéros (`1.`, `(a)`, `i.`, `A.` selon la profondeur), imbriquées si besoin, et `\item[…]` choisit son propre repère. Les `%`, `&`, `#`, `_` et les `$` qui n'ouvrent ni ne ferment de formule (`5$`) s'affichent tels quels ; les commandes de texte LaTeX (`\textbf{…}`, `\emph{…}`, accents `\'e`…) sont interprétées, et un mot du texte que TeX ne sait pas lire (`x^2` ou `\alpha` hors des `$`, accolade orpheline…) s'affiche tel qu'il est écrit. Les mentions s'affichent avec le nom de la personne, du rôle ou du salon, et les emojis personnalisés avec leur nom (`:pi:`). Le code d'un message qui contient aussi du LaTeX s'affiche tel qu'il est écrit, sans ses backticks. Les autres environnements de texte (`center`, `tabular`…) ne sont pas pris en charge. Le texte fait au plus 4 000 caractères et sert de texte alternatif à l'image. Les messages des bots sont ignorés.

Le bot répond au message sans notifier son auteur, en @silent (le message a déjà notifié le salon), et seulement dans les salons où il peut envoyer des messages, joindre des fichiers et lire l'historique. Si le texte ne peut pas être rendu, la réponse donne le message d'erreur de MathJax (coupé à 300 caractères) et invite l'auteur à modifier son message. Quand le message est modifié, la réponse est mise à jour ; s'il n'est plus à rendre (LaTeX retiré), elle est supprimée, et s'il le devient, le bot répond. Supprimer le message, seul ou dans une suppression groupée, supprime aussi la réponse. Le bot retient ses réponses en mémoire : après un redémarrage, il retrouve sa réponse à un message modifié qui contient toujours du LaTeX parmi les 20 messages suivants, mais il ne supprime plus la réponse d'un message supprimé ou dont le LaTeX est retiré. Pour un message qui n'est plus en mémoire, seule une modification de moins d'une minute est prise en compte : épingler un ancien message ou retirer ses aperçus de liens ne le fait pas rendre. Si le bot perd le droit de joindre des fichiers, sa réponse reste telle quelle.

### Configuration — `/config latex`

| Champ        | Type    | Description                                                                                 |
| ------------ | ------- | ------------------------------------------------------------------------------------------- |
| `autoDetect` | Booléen | Rend en image les messages qui contiennent du LaTeX. Activé par défaut.                     |
| `theme`      | Choix   | `light` (noir sur blanc, par défaut) ou `dark` (blanc sur gris foncé), pour `/latex` aussi. |

Le module lit le contenu des messages : l'intent privilégié _Message Content_ doit être activé sur le bot.

---

## Module Server Stats

Compte l'activité quotidienne du serveur, publie un bilan chaque nuit et l'affiche à la demande.

### Comptage

Dès que le module est activé, le bot compte, par jour (heure de Paris) :

- les messages, par salon et par membre ; les messages d'un fil comptent pour son salon parent ;
- les réactions ajoutées, par emoji ;
- les arrivées et les départs de membres.

Les bots, les messages système, les salons et catégories exclus et, par défaut, les salons que `@everyone` ne voit pas (dont les fils privés) ne sont pas comptés. Seuls des compteurs sont enregistrés, jamais le contenu des messages ni qui arrive ou part ; ils sont supprimés au bout d'un an, même quand le module est désactivé ou écarté faute d'intent. Les événements survenus pendant que le bot est arrêté ne sont pas comptés.

### Bilan quotidien

Chaque jour à minuit (heure de Paris), le bot publie dans le salon configuré le bilan de la veille, sous forme d'image accompagnée d'une ligne avec la date : nombre de membres (bots compris), nouveaux membres (hors bots, avec combien d'entre eux ont posté le jour même dans un salon compté : un message dans un salon exclu ou privé non compté n'en fait pas partie) et départs, messages postés, membres actifs, réactions ajoutées, puis les 5 salons (avec le nombre de salons actifs) et les 5 réactions les plus actifs (avec une barre proportionnelle), les messages par heure (heure de Paris, pic mis en avant) et le classement des 5 membres les plus actifs. Le bilan part sans notification push. Si Discord refuse l'image, la ligne de la date part seule, suivie d'une note qui le dit : quand la permission de joindre des fichiers manque au bot dans le salon, la note la nomme.

Messages, membres actifs et réactions affichent leur écart avec la moyenne des 7 dernières journées comptées, une fois que 7 journées ont été comptées. Une valeur qui dépasse toutes celles des jours conservés (jusqu'à 365) est signalée comme record, en doré ; c'est aussi le cas des nouveaux membres. Ces comparaisons ne portent que sur les journées où quelque chose a été compté : la journée où le comptage a commencé est écartée, tout comme les journées sans aucune donnée (bot arrêté, module désactivé). Un record demande au moins 7 journées de comparaison et une valeur d'au moins 5. Un écart arrondi à 0 % n'est pas affiché. Les messages par heure et le nombre de nouveaux membres qui ont parlé ne s'affichent que si la journée a été comptée par heure en entier, ce qui écarte le jour de la mise en place de cette mesure. Un nouveau membre est un membre arrivé le jour même (d'après sa date d'arrivée sur Discord) ; le nombre affiché ne dépasse jamais celui des arrivées comptées, et un membre qui efface ses données avec `/privacy delete` puis reparle le même jour peut être compté deux fois dans cette limite. Les jours de changement d'heure, l'heure doublée en octobre est cumulée sur une seule barre et celle sautée en mars reste vide. Les emojis personnalisés sont dessinés depuis leur image, même ceux d'un autre serveur ; chaque salon est précédé de l'icône que Discord affiche pour son type (`#` pour un salon textuel, 🔊 vocal, 🎙️ conférence, 📢 annonces, 💬 forum, 🖼️ média), les messages des fils comptant pour leur salon parent ; un salon supprimé apparaît comme « # salon supprimé ». Si le comptage a commencé pendant la journée du bilan (premier événement compté sur le serveur ; une désactivation temporaire du module ne remet pas cette date à zéro), l'heure de début est indiquée sous la date, la journée n'étant que partielle. Personne n'est notifié. Tant que le salon n'est pas défini, ou si rien n'a encore été compté, rien n'est publié.

### `/server-stats today`, `/server-stats day <date>` et `/server-stats period [days] [from] [to]`

**Permission requise :** Administrateur, ou un des rôles de `allowedRoles`

La commande est visible de tous les membres, pour que les rôles autorisés la trouvent ; un autre membre reçoit un message qui lui dit qu'il n'y a pas accès, et la liste des jours ne lui propose rien. Affiche le bilan à la demande, sous la même forme d'image que le bilan quotidien, dans une réponse publique, pour le montrer au salon ; les messages qui ne concernent que l'auteur (pas d'accès, date inutilisable, rien de compté) restent visibles de lui seul. Personne n'est notifié, et le réglage `showTopMembers` s'applique comme pour le bilan quotidien. Un salon exclu ou devenu privé depuis que ses messages ont été comptés n'apparaît plus dans les salons les plus actifs (ses messages restent dans les totaux) ; il en va de même dans le bilan quotidien. Le nombre de membres est celui du moment de la commande, même pour un jour passé ou une période.

- `today` : la journée en cours, comptée en direct ; l'heure jusqu'à laquelle elle est comptée (heure de Paris) est indiquée sous la date.
- `day <date>` : un jour parmi aujourd'hui et les 365 précédents (les jours conservés). La liste proposée donne ces jours, du plus récent au plus ancien, dans la limite des 25 choix que Discord affiche (les plus anciens apparaissent en tapant leur nom ou leur date) ; on peut aussi écrire la date sous la forme `2026-10-29`, `29/10/2026` ou `29/10` (sans année : la dernière fois que ce jour est passé). Aujourd'hui donne le même bilan que `today`.
- `period` : plusieurs jours cumulés. `days` prend les 7 (par défaut), 14, 30, 90 ou 365 derniers jours complets, aujourd'hui exclu ; ou bien `from` et `to` donnent le premier et le dernier jour, choisis comme pour `day` (par défaut, le plus ancien jour conservé et aujourd'hui ; dans le désordre, ils sont remis dans l'ordre). `days` ne se combine pas avec `from` ou `to`. Le sous-titre donne les dates et le nombre de jours. Les totaux s'additionnent, sauf les membres actifs et le nombre de salons actifs, où chacun ne compte qu'une fois sur la période ; les classements (salons, réactions, membres) et les messages par heure (« tous jours confondus ») sont cumulés. Le nombre de nouveaux membres qui ont parlé compte ceux qui ont posté le jour même de leur arrivée. Les messages par heure ne s'affichent que si tous les jours de la période ont été comptés par heure en entier.

Seul un jour passé est comparé aux jours précédents (écarts et records, avec les mêmes règles que le bilan quotidien), mais seulement à ceux encore conservés : un jour ancien a moins de jours avant lui, et son bilan peut afficher moins d'écarts ou d'autres records que celui publié ce soir-là (sans écart ni record avant 7 jours conservés). La journée en cours et les périodes n'affichent ni écart ni record : une journée commencée se comparerait à des journées complètes (à 14 h, les messages paraîtraient en baisse de moitié et aucun record ne serait possible), et seuls les messages sont comptés par heure, ce qui ne permet pas de comparer à la même heure les membres actifs ou les réactions ; une période se comparerait à des journées seules.

Une date illisible, à venir ou plus ancienne que les jours conservés donne un message d'explication. Si le comptage a commencé pendant la sélection, elle commence au jour du début du comptage, dont l'heure est indiquée comme dans le bilan quotidien ; si elle se termine avant, un message donne la date du début du comptage. Tant que rien n'a été compté sur le serveur, un message le dit.

### Configuration — `/config server-stats`

| Champ                    | Type               | Description                                                                                                                                                                                                                                                                                                                                        |
| ------------------------ | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reportChannel`          | Salon              | Salon du bilan quotidien. Tant qu'il n'est pas défini, rien n'est publié.                                                                                                                                                                                                                                                                          |
| `excludedChannels`       | Salons (liste)     | Salons dont l'activité n'est pas comptée.                                                                                                                                                                                                                                                                                                          |
| `excludedCategories`     | Catégories (liste) | Catégories dont l'activité des salons n'est pas comptée.                                                                                                                                                                                                                                                                                           |
| `includePrivateChannels` | Booléen            | Compte aussi les salons que `@everyone` ne voit pas. À activer quand `@everyone` ne voit aucun salon (accès donné par un rôle de membre), sinon le bilan reste à zéro. Les salons du staff sont alors comptés aussi et peuvent apparaître dans le bilan public : excluez-les avec `excludedChannels` / `excludedCategories`. Désactivé par défaut. |
| `allowedRoles`           | Rôles (liste)      | Rôles qui peuvent utiliser `/server-stats`, en plus des administrateurs. Vide par défaut : administrateurs seulement.                                                                                                                                                                                                                              |
| `showTopMembers`         | Booléen            | Affiche les membres les plus actifs. Activé par défaut.                                                                                                                                                                                                                                                                                            |

> [!WARNING]
> Le module suit les arrivées et départs : l'intent privilégié _Server Members_ doit être activé dans le Developer Portal. Sans lui, le module est écarté au démarrage, sur tous les serveurs, et `/modules` le montre comme indisponible ; le reste du bot fonctionne normalement. Il reprend au premier redémarrage qui suit l'activation de l'intent. Seule exception : si le bot ne parvient pas à lire ses intents accordés au démarrage, il les demande tous, et Discord refuse alors la connexion du bot entier.
