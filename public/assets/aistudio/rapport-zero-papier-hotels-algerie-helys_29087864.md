# HELYS — Vers le zéro papier opérationnel dans les hôtels algériens

**Rapport de recherche et de conception — 7 septembre 2026**  
**Objet :** définir une cible réaliste, facile à utiliser et adaptée au cadre hôtelier algérien, sans déplacer la base de données de l’hôtel vers le cloud.

> **Conclusion centrale.** HELYS peut viser la disparition des feuilles de travail et des registres internes ordinaires en numérisant le parcours hôtelier de bout en bout. En revanche, les textes consultés ne permettent pas d’affirmer que chaque registre, facture ou signature peut déjà être remplacé par un fichier numérique. Le registre de réclamations prévu par la loi hôtelière est le principal point à faire valider avant de retirer son support papier. Le « zéro papier » doit donc être conçu comme **zéro papier pour le travail opérationnel courant, avec des exceptions légales ou demandées par le client clairement recensées** — et non comme une promesse juridique universelle.

## 1. Périmètre et contraintes HELYS

Ce rapport propose un modèle cible et un plan de vérification. Il ne constitue ni un avis juridique formel ni un audit fonctionnel exhaustif du code existant. **Aucune modification du code HELYS n’a été faite pour le rédiger.**

La proposition conserve les contraintes du brief HELYS :

- base de données de l’hôtel conservée localement, sans migration vers un cloud ;
- postes reliés par le Wi‑Fi/réseau local de l’établissement ;
- Internet utilisé pour les fonctions qui en ont besoin, en particulier les réservations et ventes en ligne ;
- aucune intelligence artificielle ;
- pas de changement imposé de technologie ni de compatibilité existante Windows 7–11 / Electron 22.3.27.

Les références internes utiles à la priorisation sont le [benchmark PMS HELYS](rapport-comparatif-pms-mondial-helys.md) et la [feuille de route de 100 idées](roadmap-100-idees-helys.md). Ces documents sont des repères produit, pas des exigences juridiques.

## 2. Ce que « zéro papier » doit signifier

Il faut séparer trois objectifs souvent confondus :

1. **Zéro double saisie :** une opération est enregistrée une fois dans HELYS; les listes, rapports et documents sont produits à partir de cette donnée.
2. **Zéro feuille de circulation interne :** réception, ménage, maintenance, caisse, restaurant et équipe de nuit consultent des tâches ou journaux numériques au lieu de transmettre des feuilles.
3. **Zéro papier juridiquement obligatoire ou demandé :** objectif impossible à garantir sans vérifier chaque texte applicable, les instructions de l’administration et les demandes du client.

La bonne cible HELYS est donc :

- **100 % des opérations courantes saisies et suivies dans le logiciel** ;
- **aucun registre parallèle de gestion interne** pour les opérations couvertes ;
- **impression exceptionnelle et contrôlée** lorsqu’un texte, une autorité ou un client l’exige, ou en cas de panne ;
- en cas de secours papier, ressaisie ultérieure dans HELYS avec la mention « saisie différée », l’auteur, l’heure réelle de l’événement et le motif.

Un document numérisé n’est pas automatiquement un substitut légal. HELYS doit d’abord devenir le système de travail quotidien, puis chaque formulaire réglementé doit passer par une validation adaptée.

## 3. Repères algériens vérifiés et conséquences produit

### 3.1 Obligations hôtelières : identité, statistiques, factures et réclamations

La loi n° 99-01 du 6 janvier 1999 constitue le texte sectoriel de base consulté [S1]. Elle prévoit notamment :

- **Article 57 — identification des clients :** l’établissement doit tenir des fiches d’identification des clients et les présenter sur réquisition des services de sécurité. L’article ne précise pas, à lui seul, que ces fiches doivent être tenues sur papier. Il faut toutefois faire confirmer par les services compétents qu’un dossier électronique, consultable et exportable, est accepté pour cette obligation.
- **Article 58 — statistiques touristiques :** l’hôtel classé ou non classé transmet chaque mois à l’administration chargée du tourisme une note statistique faisant notamment apparaître le nombre de clients, leur nationalité et la durée du séjour. Le format et le mode de transmission actuellement attendus doivent être confirmés auprès de la direction du tourisme de wilaya.
- **Article 59 — facturation hôtelière :** les factures indiquent la nature ou les codes des prestations, un numéro d’ordre apparaissant sur l’original et la copie, ainsi que le nom, le classement et le numéro d’immatriculation au registre du commerce de l’établissement.
- **Article 67 — réclamations :** l’hôtel doit mettre à la disposition du client un registre de réclamations visible, coté et paraphé par l’administration chargée du tourisme. Le texte ne décrit pas explicitement une procédure d’équivalence numérique. C’est le point qui empêche de promettre, sans validation, la suppression de tout support physique.

**Correction importante sur le décret de 2000.** Le décret exécutif n° 2000-46 prévoyait lui aussi, à son article 33, un registre de réclamations et un contrôle mensuel par les services du tourisme. Cependant, l’article 36 du décret exécutif n° 19-158 a abrogé le décret 2000-46 [S2]. Le décret 19-158 a ensuite été modifié par le décret n° 25-90 de 2025 [S3]. Il ne faut donc pas présenter l’article 33 du décret de 2000 comme le fondement réglementaire actuel du contrôle mensuel. **L’article 67 de la loi 99-01 demeure, lui, le point de vigilance :** il impose le registre, sa visibilité, sa cotation et son paraphe, sans que les sources consultées établissent qu’une interface HELYS seule suffit. Le décret 19-158 prévoit par ailleurs, dans ses normes de classement, un système de collecte et de traitement des réclamations de la clientèle : HELYS peut couvrir ce volet opérationnel, mais cela ne tranche pas l’équivalence du registre visé par la loi.

**Décision de conception :** créer un registre numérique de réclamations complet dès le départ, mais conserver le registre officiel coté et paraphé jusqu’à confirmation écrite de la direction du tourisme de wilaya que le support numérique est recevable et selon quelles modalités. Après validation, supprimer le registre papier seulement conformément à cette instruction.

### 3.2 Hébergement d’un client étranger : délai de 24 heures

La loi n° 08-11 du 25 juin 2008, article 29, impose à tout logeur professionnel ou ordinaire qui héberge un étranger de faire une déclaration au commissariat de police ou à la brigade de gendarmerie nationale, ou à défaut à la commune du lieu du bien loué, dans un délai de **24 heures** [S4].

Conséquences pour HELYS :

- distinguer cette obligation algérienne de formulaires ou « fiches de police » utilisés dans d’autres pays ;
- prévoir un indicateur « déclaration étranger à effectuer », une échéance visible et une trace de la démarche accomplie ;
- préparer une liste ou un document exportable des champs nécessaires, selon le formulaire effectivement demandé par l’autorité locale ;
- enregistrer la date, l’heure, le canal et la référence/preuve de dépôt lorsqu’elle existe ;
- ne pas promettre un envoi automatique aux autorités : aucune API officielle de déclaration n’a été vérifiée dans cette recherche. L’envoi électronique ne sera proposé qu’après validation d’une interface et d’une procédure officielles.

L’hôtel doit également vérifier auprès des services locaux le point de départ opérationnel du délai, le formulaire courant et la preuve à conserver.

### 3.3 Factures papier et électroniques

Le décret exécutif n° 05-468 encadre les mentions de facturation et prévoit, à son article 11, un procédé télématique d’établissement et de transmission des factures selon des modalités et procédures définies par arrêté conjoint [S5]. Le ministère du Commerce indique que la facture doit porter les mentions prévues, quel que soit son format papier ou électronique, et qu’un consommateur peut réclamer une facture [S6]. Pour une vente ou une prestation conclue par voie de communications électroniques, l’article 20 de la loi n° 18-05 prévoit l’établissement et la remise d’une facture à l’e-consommateur; celui-ci peut en exiger une version papier [S7].

En pratique, HELYS devrait :

- produire les factures à partir du compte détaillé du séjour, avec numérotation et champs paramétrés par l’hôtel ;
- conserver l’original numérique et l’historique des corrections/réimpressions ;
- proposer un PDF ou un envoi électronique lorsque le client l’accepte et que les règles applicables le permettent ;
- imprimer sur demande, notamment lorsque le client en a le droit, ou lorsqu’une procédure de facturation confirmée l’exige ;
- vérifier avec l’expert-comptable, la direction du commerce et les services fiscaux les modalités concrètes de l’article 11 du décret 05-468, les règles de numérotation, de conservation et la portée de l’exigence d’original et de copie de l’article 59 de la loi hôtelière.

**Ne pas confondre télédéclaration fiscale et facturation électronique.** La DGI indique que, depuis le 1er janvier 2026, la souscription électronique des déclarations fiscales est obligatoire pour les contribuables relevant du régime du bénéfice réel ou du régime simplifié du bénéfice réel, et demeure facultative pour les contribuables relevant de l’IFU [S11]. Cela concerne les déclarations fiscales via les services de la DGI; cette règle ne démontre pas, à elle seule, l’existence d’une obligation générale de facturation électronique structurée ou d’une caisse connectée en temps réel.

### 3.4 Données personnelles et journaux de traçabilité

La loi n° 18-07 sur les données personnelles, modifiée par la loi n° 25-11 du 24 juillet 2025, est un élément structurant de la conception [S8]. La loi 25-11 introduit notamment :

- un **délégué à la protection des données personnelles** (DPO/DPD) et des missions de conseil, de contrôle et de formation ;
- un **registre des activités de traitement**, tenu par le responsable du traitement et par le sous-traitant pour ses opérations ;
- un **carnet automatisé des opérations** sur les données, avec au minimum les opérations, leur motif, la date et l’heure et, dans la mesure du possible, l’identité de l’utilisateur et des destinataires.

L’ANPDP précise les démarches de conformité, la désignation d’un représentant habilité, l’information des personnes et les formalités de déclaration ou d’autorisation selon le type de traitement [S9]. Avant un pilote réel, chaque hôtel devra déterminer son rôle de responsable de traitement, celui de l’éditeur ou du mainteneur HELYS selon les accès et le contrat, les formalités applicables aux traitements et la procédure applicable aux prestataires ou canaux de réservation qui recevraient des données. Le fait de garder la base sur place réduit l’exposition à un hébergement cloud, mais ne rend pas automatiquement le traitement conforme.

La conception devrait donc intégrer la minimisation des données, des comptes nominatifs, des droits par rôle, une durée de conservation définie, une information claire du client, un journal d’accès/modification protégé contre les corrections silencieuses et un export limité des données. Éviter la copie intégrale systématique d’un document d’identité si elle n’est pas nécessaire ou validée.

### 3.5 Documents et signatures électroniques

La loi n° 26-02 du 17 février 2026 encadre les services de confiance, les transactions et l’identification électroniques [S10]. Son article 53 traite de l’exigence d’écrit pour un document électronique conservé et consultable; son article 54 accepte, lorsqu’une signature ou un cachet est exigé, un moyen d’identification exprimant l’approbation, à condition que sa fiabilité soit suffisante pour l’objet du document. Toutefois, l’article 7 assimile à la signature manuscrite **seulement la signature électronique qualifiée**.

Une signature tactile sur écran, un clic ou un code PIN peuvent servir à tracer une action interne si la procédure de l’hôtel le prévoit; HELYS ne doit pas les présenter comme des signatures qualifiées ni comme un substitut universel à une signature manuscrite ou administrative. Pour tout document soumis à une exigence de signature, demander l’avis du juriste ou de l’autorité concernée et conserver un parcours papier tant que la méthode admissible n’est pas confirmée.

### 3.6 Sources historiques à ne pas transformer en obligations actuelles

L’ONS décrit, dans un annuaire statistique ancien, des fiches de contrôle établies à partir de fiches de voyageurs, d’un registre des logeurs et d’une main courante de restaurant [S12]. Cette source aide à dresser la liste des tâches à auditer dans les hôtels; elle ne prouve pas, à elle seule, que chacun de ces supports papier est encore une exigence actuelle. Le rapport n’importe pas non plus les règles étrangères de fiches individuelles de police.

## 4. Concept HELYS : un dossier numérique de séjour, un journal d’opérations

Le cœur de la solution n’est pas de scanner des piles de feuilles, mais de **saisir une opération une fois et de la réutiliser sans ressaisie**. Chaque séjour devient un dossier numérique qui regroupe la réservation et les événements nécessaires à son exécution : arrivée, chambre, demandes, tâches, consommations, paiements, documents, départ et clôture.

Chaque événement devrait contenir au minimum :

- un identifiant unique et une date/heure ;
- le séjour, la chambre ou l’objet concerné ;
- le type d’action et son état ;
- l’utilisateur et le poste qui l’ont créé ou modifié ;
- le motif lorsqu’il s’agit d’une correction, d’une annulation ou d’une exception ;
- la référence à la pièce ou au document généré, le cas échéant.

Les documents destinés au client ou à l’administration sont produits à partir de ces informations, et non saisis une deuxième fois dans un modèle séparé. Les corrections financières doivent être contrepassées et motivées plutôt qu’effacées; les opérations reçues deux fois doivent être reconnues comme doublons et non ajoutées une seconde fois. Ces principes sont cohérents avec les priorités déjà inscrites dans la feuille de route HELYS [document interne].

### Parcours opérationnel de bout en bout

| Étape | Fonctionnement numérique proposé | Exception / contrôle à conserver |
|---|---|---|
| **Réservation** | Une réservation unique, créée à la réception ou reçue d’un canal en ligne; calendrier des chambres; recherche; source et référence du canal visibles. | Si Internet est coupé, les réservations locales continuent; une réservation en ligne non reçue reste signalée comme en attente au niveau du connecteur. |
| **Avant l’arrivée** | Liste d’arrivées du jour, demandes particulières, préparation de chambre et documents nécessaires au dossier. | Ne collecter que les données justifiées et validées par l’hôtel; ne pas imposer la photocopie d’une pièce d’identité par défaut. |
| **Check-in** | Contrôle guidé de la réservation, des occupants, de la chambre et de la complétude du dossier; horodatage; statut « arrivé ». | Dossier d’identification exportable/présentable selon les consignes de l’autorité; pour un client étranger, alerte et suivi de la déclaration dans les 24 heures. |
| **Séjour** | Compte de séjour vivant : prestations et consommations ajoutées avec date, auteur et montant; demandes client affectées au service compétent; historique des changements de chambre. | Pas de partage de données personnelles ou financières au-delà des rôles autorisés; procédures papier d’urgence seulement si le réseau local est indisponible. |
| **Ménage** | Tableau des chambres à nettoyer, en cours, inspectées ou bloquées; tâches par étage et priorité; confirmation faite sur un poste local ou appareil connecté au Wi‑Fi de l’hôtel. | Le ménage ne voit pas la caisse ni les revenus si son rôle n’en a pas besoin. |
| **Maintenance** | Ticket avec chambre/local, problème, priorité, responsable, échéance et statut; possibilité de signaler une chambre hors service. | Vérifier à part les registres de sécurité, d’hygiène et de maintenance qui seraient imposés par d’autres textes. |
| **Restaurant et services annexes** | Enregistrement des consommations dans le module concerné, puis transfert contrôlé vers le compte du séjour; caisse et paiements distingués. | Une intégration au point de vente reste facultative; elle doit fonctionner sur le réseau local et être validée sans fusionner des caisses différentes. |
| **Réclamations** | Formulaire numérique avec texte du client, catégorie, service responsable, action, état, réponse et clôture; recherche et rapport. | Maintenir le registre officiel coté et paraphé tant que l’acceptation écrite du registre numérique n’est pas obtenue. |
| **Départ et facture** | Vérification du compte, des frais et règlements; production de la facture à partir du séjour; état « clôturé » après contrôle. | PDF par défaut si recevable; impression facile sur demande du client et selon la procédure officiellement confirmée. |
| **Clôture de service/caisse** | Journal numérique de passation, ventes, paiements, écarts et actions en attente; corrections attribuées à un utilisateur. | Toute clôture ou signature interne HELYS reste une trace interne, et non automatiquement une signature qualifiée. |
| **Rapports administratifs** | Rapport mensuel de statistiques et exports locaux pour l’administration; historique de la date d’export et preuve de transmission/dépôt. | Le format, l’adresse, la méthode de transmission et la preuve acceptée sont confirmés avec la direction de tourisme et les autorités compétentes. |

### Remplacement proposé des supports courants

| Support papier rencontré dans les opérations | Remplacement HELYS | Position de déploiement |
|---|---|---|
| Planning mural et cahier de réservation | Calendrier partagé local, recherche et filtre par état | Remplacement complet pour le travail interne, après test de synchronisation et de disponibilité des chambres. |
| Feuilles d’arrivée et dossiers de séjour | Dossier numérique par réservation/séjour | Numérique par défaut; vérifier le support accepté pour l’obligation d’identification de l’article 57. |
| Liste quotidienne de chambres / ménage | Tableau local des tâches par chambre et par étage | Remplacement complet en routine; feuille de secours uniquement lors d’une panne réelle. |
| Cahier de demandes et de maintenance | Fiches de tâche attribuées et historisées | Remplacement complet en routine; vérifier séparément tout registre réglementaire technique. |
| Main courante et transmissions entre équipes | Fil d’événements et passation de service | Numérique; l’existence historique d’un cahier ne suffit pas à prouver qu’il reste légalement obligatoire. |
| Cahier de caisse et suivi des paiements | Journal de paiements, caisse par mode, clôture et corrections tracées | Numérique après validation comptable/fiscale des rapports et règles de conservation. |
| Registre de réclamations clients | Module de réclamation, plus identifiant permettant de relier le suivi | Conserver le registre officiel en parallèle jusqu’à réponse écrite sur l’équivalence numérique. |
| Facture et copie | Facture générée, numérotée et archivée localement | Numérique si la procédure applicable le permet; impression sur demande/obligation et conformité confirmée. |
| Note statistique mensuelle | Rapport filtré et exportable à partir des séjours | Automatiser le calcul; faire valider le modèle et la méthode de transmission. |

Cette cartographie doit être complétée dans chaque hôtel : documents du personnel, achats et stocks, hygiène, sécurité incendie, maintenance des équipements, comptabilité et obligations locales. Le rapport n’affirme pas que tous ces registres sont juridiquement remplaçables par un logiciel.

## 5. Architecture locale adaptée à HELYS

### 5.1 Source de vérité sur site

- Un ordinateur de référence ou « hub » conserve la base locale de l’hôtel et sert les postes connectés au réseau interne.
- Les ordinateurs ou appareils autorisés utilisent le Wi‑Fi de l’hôtel pour consulter et mettre à jour les opérations selon leur rôle.
- Internet est un lien séparé vers les services nécessaires aux réservations en ligne; il ne devient pas le lieu où réside la base complète de l’hôtel.
- Les données transmises à un service extérieur sont limitées aux champs indispensables à la fonction en ligne. Toute transmission à un prestataire ou hors d’Algérie doit être examinée au regard de la loi 18-07 modifiée et des formalités applicables.

### 5.2 Synchronisation fiable

Chaque mise à jour reçoit une référence unique afin qu’une répétition réseau ne crée pas un deuxième paiement ou une deuxième réservation. Les changements reçus sont horodatés, attribués à un utilisateur et conservés dans un journal. En cas de modification simultanée de la même réservation, HELYS doit signaler le conflit et demander une décision; il ne doit pas écraser silencieusement la dernière version.

Un seul hub local est préférable comme source de vérité pour l’hôtel. Si un poste perd la connexion Wi‑Fi, les opérations qui nécessitent la base partagée doivent être suspendues ou saisies sur le poste de réception; si l’application prévoit déjà une file locale, son contenu doit être visible et rapproché ensuite. Ne pas présenter une synchronisation en attente comme une opération déjà confirmée.

### 5.3 Continuité et sauvegardes sans cloud

- Sauvegarde automatique locale et copie de précaution avant une mise à jour.
- Deuxième copie sur un support amovible ou un emplacement local distinct, protégé et chiffré, sans service cloud obligatoire.
- Écran simple affichant la date de la dernière sauvegarde réussie, les erreurs et l’espace disponible.
- Procédure de restauration courte, testée sur une copie, et essai périodique de récupération après panne.
- Pas de port ouvert vers Internet pour administrer HELYS; réseau opérationnel distinct du Wi‑Fi public des clients lorsque l’équipement de l’hôtel le permet.

La compatibilité historique Windows 7–11 et Electron 22.3.27 reste un paramètre de projet, non une invitation à changer de pile technologique. Les hôtels équipés de postes plus anciens devront cependant considérer la sécurité du système et du réseau comme un risque à gérer par les accès, la segmentation et les sauvegardes.

## 6. Simplicité d’utilisation : la priorité produit

Le logiciel ne sera réellement sans papier que si le personnel peut faire une opération plus rapidement dans HELYS que sur une feuille. Le parcours devrait rester prévisible, avec des libellés explicites et peu d’écrans.

### Écran d’accueil « Aujourd’hui »

- arrivées, départs et séjours en cours ;
- chambres à préparer, prêtes, bloquées ou en maintenance ;
- demandes et tâches qui attendent une action ;
- alertes de déclaration étrangère et documents à compléter ;
- raccourcis visibles : **Nouvelle réservation**, **Arrivée**, **Encaisser**, **Tâches**, **Recherche**.

### Règles d’interface

- Un parcours guidé en quelques étapes pour réservation, check-in, paiement et départ.
- Afficher les champs requis avant la validation; distinguer les erreurs, les avertissements et les simples rappels.
- Utiliser une recherche unique par nom, référence, téléphone ou chambre, avec droits d’accès respectés.
- Garder les écrans de chaque rôle courts : réception, gérance/comptabilité, ménage, maintenance, restaurant.
- Conserver l’interface multilingue existante; vérifier en particulier les caractères arabes et la mise en page de droite à gauche.
- Prévoir des boutons et textes lisibles sur les écrans de réception; demander confirmation pour annuler, rembourser ou corriger une écriture financière.
- Réserver le bouton **Imprimer** aux sorties client/administration, aux demandes de papier et aux procédures de secours, au lieu de l’imposer à chaque étape.
- Former chaque poste avec une courte procédure, un jeu de données fictif et une fiche de secours d’une page maximum.

## 7. Vérifications juridiques avant le « zéro papier absolu »

Avant de retirer un classeur ou de commercialiser une promesse de conformité, faire valider par écrit les questions suivantes :

1. **Direction du tourisme de wilaya :** un registre numérique peut-il remplacer le registre de réclamations de l’article 67 de la loi 99-01 ? S’il le peut, quelles conditions de visibilité, de numérotation, de paraphe, d’accès du client et de contrôle s’appliquent ? Quel est aujourd’hui le processus de contrôle, sachant que l’article 33 du décret 2000-46 a été abrogé ?
2. **Tourisme / statistiques :** quel modèle de note mensuelle est utilisé pour l’article 58, quel canal la reçoit, dans quel délai et quelle preuve de dépôt l’hôtel doit conserver ?
3. **Police, gendarmerie et/ou commune :** quelle procédure et quel formulaire sont employés pour la déclaration d’hébergement d’un étranger dans les 24 heures ? Une procédure électronique officielle existe-t-elle et quelle confirmation constitue la preuve ?
4. **Expert-comptable, direction du commerce et DGI :** quelle forme de facture électronique est recevable pour l’hôtel, comment appliquer l’article 11 du décret 05-468, quelles règles s’appliquent au numéro d’ordre, à l’original et à la copie, à l’archivage et aux demandes papier des clients ?
5. **ANPDP / conseil juridique :** qui est responsable du traitement et qui est sous-traitant dans le montage HELYS de chaque hôtel ? Quel DPO doit être désigné ? Quels traitements doivent être déclarés ou autorisés ? Quelles règles s’appliquent aux agences en ligne, aux prestataires externes et aux transferts de données ?
6. **Signature et conservation :** quels documents acceptent un simple accord enregistré dans HELYS, lesquels exigent un moyen de signature fiable ou qualifié, et lesquels doivent encore être remis ou conservés en original papier ?
7. **Autres registres :** pour chaque hôtel, faire l’inventaire des registres de sécurité, d’incendie, d’hygiène, de maintenance, du personnel et de comptabilité, puis vérifier les textes propres à chaque activité.

Conserver les réponses, circulaires, formulaires, courriels ou procès-verbaux de réunion dans un dossier de conformité versionné, avec la date, l’autorité et l’établissement concernés. Une validation donnée à un hôtel ou à une wilaya ne doit pas être généralisée automatiquement à tous les clients HELYS.

## 8. Plan de réalisation et de pilote

Les durées ci-dessous sont des **jalons de travail à estimer avec l’équipe**, pas des engagements de développement.

### Ordre recommandé : trois lots, pas un grand lancement

Avant de développer, vérifier ce qui existe déjà dans HELYS. **Une fonction présente doit être testée et préservée, pas reconstruite sous un autre nom.** Le passage par la Phase 0 ci-dessous est un préalable aux trois lots.

| Lot | Objectif et contenu | Condition pour passer au lot suivant |
|---|---|---|
| **Lot 1 — Socle et réception** | Fiabiliser base locale, sauvegarde/restauration, Wi‑Fi et synchronisation, droits par rôle, journal d’opérations et protection contre les doublons/conflits. Concentrer l’usage quotidien dans le dossier de séjour : réservation, arrivées/départs, état des chambres, paiements, facture générée et recherche. Ajouter le rappel de déclaration d’un client étranger sous 24 h et l’export statistique mensuel. Gérer les réclamations dans HELYS, **sans retirer le registre officiel papier** avant accord de l’autorité. | Le pilote fonctionne sans perte ni double paiement/réservation; le personnel réalise les tâches quotidiennes sans cahiers parallèles; sauvegarde/restauration testée; exceptions légales listées. |
| **Lot 2 — Opérations des équipes** | Remplacer progressivement les feuilles de ménage, maintenance, demandes client et passation de service par des tâches attribuées. Ajouter seulement les rapports, formulaires locaux, fonctions restaurant ou dépenses/inventaire qui répondent à un besoin observé. Améliorer l’aide, la formation et l’expérience français/arabe. | Les équipes utilisent les parcours sans ressaisie systématique; le gérant et le comptable valident les rapports; chaque support papier restant a un motif et un responsable. |
| **Lot 3 — Options et intégrations** | Après validation du cœur : connecteurs de réservation/OTA, caisse restaurant ou TPE, fonctions mobiles sur le Wi‑Fi local, API locale, multi-hôtel et intégrations avancées. Les activer un par un selon une demande client et un bénéfice démontré. Une signature électronique n’est envisagée que si le procédé requis est juridiquement validé; aucune simple signature tactile n’est annoncée comme signature qualifiée. | Chaque intégration passe un test de sécurité, de continuité, de confidentialité et de non-duplication, sans migration de la base de l’hôtel vers le cloud. |

**Repères avec la feuille de route des 100 idées :** le Lot 1 reprend surtout les idées de fiabilité P0 (1–25) et les parcours réception/chambres à forte valeur; le Lot 2 sélectionne ensuite les idées opérationnelles et de pilotage utiles (notamment 39–75 et 95–96); le Lot 3 correspond aux extensions facultatives P3 (76–100). Ce sont des correspondances de priorité, pas une obligation d’implémenter chaque idée.

### Phase 0 — Cartographier le papier et obtenir les validations

- Observer les équipes de réception, ménage, caisse, restaurant et maintenance pendant plusieurs services.
- Recenser chaque feuille et registre : qui le remplit, quand, pour quelle décision, qui le contrôle et combien de fois l’information est ressaisie.
- Trier chaque support en trois catégories : opération interne supprimable, document dont l’équivalence numérique doit être validée, papier exigé ou demandé.
- Obtenir les réponses locales sur le registre de réclamations, les statistiques et la déclaration des étrangers.
- Cartographier les traitements de données de l’hôtel et les prestataires qui y ont accès.

**Livrable de passage :** une matrice « support / base juridique / décision / mode numérique / exception papier / responsable » signée par le gérant.

### Phase 1 — Formaliser le parcours numérique

- Valider le dossier numérique de séjour et les écrans « Aujourd’hui », « Arrivée », « Chambre », « Réclamation », « Caisse » et « Départ ».
- Définir les rôles et les champs strictement nécessaires.
- Valider les modèles de facture, d’export statistique, de dossier d’identification et de suivi de la déclaration étrangère.
- Définir les règles de journalisation, de correction, de sauvegarde, de restauration et de panne.

### Phase 2 — Pilote hôtelier

Faire le pilote dans un hôtel algérien disposé à mesurer le changement. Durant plusieurs semaines :

- garder les procédures papier prévues comme filet de sécurité, sans les remplir en double par habitude ;
- suivre les réservations, arrivées, séjours, tâches, réclamations, encaissements et départs dans HELYS ;
- mesurer l’usage du module et lister les cas où le personnel revient à une feuille ;
- tester une coupure Internet, une perte Wi‑Fi, une répétition de paiement, deux modifications concurrentes et la restauration d’une sauvegarde ;
- comparer les rapports numériques aux pièces et totaux vérifiés par le comptable et la direction de l’hôtel ;
- faire un point avec le personnel à chaque fin de semaine et retirer les feuilles internes seulement après validation des responsables.

### Phase 3 — Généralisation prudente

- Déployer service par service, puis à l’ensemble des équipes.
- Garder un inventaire des papiers qui subsistent et la raison exacte de chacun.
- Mettre à jour les modèles et instructions en cas de nouvelle réponse d’une autorité ou de changement de texte.
- Promettre « opérations courantes sans feuilles » uniquement pour les fonctions réellement testées; annoncer séparément les exceptions réglementaires ou de demande client.

## 9. Scénarios d’acceptation indispensables

| Test | Résultat attendu |
|---|---|
| Internet indisponible pendant une journée | Réservations déjà présentes, réception, chambres, caisse et suivi local continuent; seules les fonctions en ligne signalent clairement qu’elles sont indisponibles ou en attente. |
| Wi‑Fi local interrompu | Les postes indiquent qu’ils ne sont plus synchronisés; aucune opération n’est faussement affichée comme confirmée. Le poste de réception reste le point de saisie de référence ou la procédure de secours documentée s’applique. |
| Même réservation ou paiement envoyé deux fois | HELYS reconnaît le doublon; aucune seconde réservation, facture ou écriture de paiement n’est créée silencieusement. |
| Deux employés modifient le même séjour | Conflit montré aux utilisateurs; aucune version n’est écrasée sans décision ni trace. |
| Arrivée d’un client étranger | Alerte de 24 heures visible, données nécessaires accessibles aux seuls rôles autorisés, action et preuve de démarche traçables. |
| Client demande une facture papier | La facture est imprimée sans création d’un nouveau paiement ni changement de numéro injustifié. |
| Réclamation client | Un agent peut enregistrer, attribuer et clôturer le dossier; l’établissement sait encore où se trouve le registre officiel papier si son maintien reste requis. |
| Utilisateur ménage ouvre HELYS | Il voit les tâches de chambre nécessaires, sans accès aux tarifs, à la caisse ou aux informations privées non nécessaires. |
| Restauration d’une sauvegarde | Une copie peut être restaurée et vérifiée sans écraser les données actives avant validation du responsable. |
| Inspection ou demande d’autorité | Les informations peuvent être retrouvées, exportées ou imprimées rapidement selon le support et la procédure officiellement acceptés. |
| Utilisation en français et en arabe | Les formulaires, dates, nombres, alignements et caractères sont lisibles; le personnel réussit une tâche quotidienne sans aide du développeur. |

## 10. Indicateurs du pilote

Mesurer séparément la réduction du papier et la conformité des exceptions :

- **100 % des événements opérationnels ordinaires** saisis dans HELYS pendant la période pilote, hors procédure de secours et exception validée ;
- **zéro double saisie systématique** d’un même événement dans HELYS et dans un cahier interne ;
- **zéro réservation ou paiement perdu/doublé** dans les essais de reprise et de synchronisation ;
- **100 % des déclarations étrangères repérées** dans la liste d’échéances et suivies par un responsable — la conformité au délai dépend ensuite de l’exécution effective de la démarche ;
- taux de dossiers de séjour complets et temps moyen du check-in/check-out ;
- nombre de feuilles internes encore utilisées par service, avec motif et responsable ;
- nombre de factures imprimées, ventilé par demande du client, procédure confirmée ou dépannage ;
- nombre de réclamations enregistrées, en cours et clôturées ;
- date de dernière sauvegarde et réussite du test de restauration ;
- taux d’opérations corrigées avec auteur, heure et motif traçables.

La réussite n’est pas « aucune feuille observée pendant une visite ». C’est un travail quotidien entièrement enregistré dans HELYS, des documents retrouvables et une liste résiduelle de supports papier justifiés, contrôlés et réduite au minimum.

## 11. Recommandation finale

HELYS devrait être conçu et présenté comme un **PMS local “zéro papier opérationnel”**, pas comme une promesse de conformité absolue à chaque pièce. Le produit cible rassemble les opérations du séjour, remplace les feuilles internes par des écrans courts et des tâches affectées, conserve l’historique nécessaire, fonctionne sans Internet pour le cœur hôtelier et n’envoie que le minimum nécessaire aux fonctions en ligne.

Le point de décision immédiat est d’obtenir une réponse écrite de la direction du tourisme de wilaya sur le registre de réclamations de l’article 67. En parallèle, il faut faire valider les procédures locales des statistiques, des déclarations d’hébergement d’étrangers, des factures et des données personnelles. Tant que ces décisions ne sont pas documentées, le logiciel peut supprimer les cahiers internes ordinaires, mais il doit conserver les exceptions sur un support autorisé.

**Position recommandée pour HELYS :** « Tout le travail courant dans un seul logiciel local; aucun cloud pour la base de l’hôtel; impression uniquement sur demande, pour une procédure confirmée ou en secours; toute exception papier est identifiée et tracée. »

---

## Sources et documents de référence

Sources consultées le **7 septembre 2026**. Les textes officiels publiés au Journal officiel prévalent sur les résumés commerciaux et les anciennes descriptions de pratiques.

- **[S1]** Journal officiel, loi n° 99-01 du 6 janvier 1999 fixant les règles relatives à l’hôtellerie, notamment art. 57–59 et 67 — [PDF JORADP](https://www.joradp.dz/FTP/jo-francais/1999/F1999002.pdf).
- **[S2]** Journal officiel, décret exécutif n° 19-158 du 30 avril 2019, notamment art. 36 (abrogation du décret 2000-46) et annexe sur les normes de classement — [PDF JORADP](https://www.joradp.dz/FTP/jo-francais/2019/F2019033.pdf).
- **[S3]** Journal officiel n° 14, décret exécutif n° 25-90 du 24 février 2025 modifiant le décret 19-158 — [PDF JORADP](https://www.joradp.dz/FTP/jo-francais/2025/F2025014.pdf).
- **[S4]** Journal officiel n° 36, loi n° 08-11 du 25 juin 2008 relative aux conditions d’entrée, de séjour et de circulation des étrangers en Algérie, art. 29 — [PDF JORADP](https://www.joradp.dz/FTP/jo-francais/2008/F2008036.pdf).
- **[S5]** Ministère du Commerce, décret exécutif n° 05-468 du 10 décembre 2005, notamment art. 11 sur la facture par voie télématique — [texte publié par le ministère](https://commerce.gov.dz/fr/telecharger/reglementation/283/article).
- **[S6]** Ministère du Commerce, FAQ « Facture », mentions et formats papier/électronique — [page officielle](https://www.commerce.gov.dz/fr/questions-frequentes/themes/facture).
- **[S7]** Journal officiel n° 28, loi n° 18-05 du 10 mai 2018 relative au commerce électronique, art. 20 — [texte publié par le ministère du Commerce](https://www.commerce.gov.dz/fr/telecharger/reglementation/872/article).
- **[S8]** Journal officiel n° 48, loi n° 25-11 du 24 juillet 2025 modifiant et complétant la loi n° 18-07, notamment art. 41 bis, 41 bis 1, 41 bis 2 et 41 bis 3 — [PDF JORADP](https://www.joradp.dz/FTP/jo-francais/2025/F2025048.pdf).
- **[S9]** ANPDP, obligations de conformité des responsables de traitement — [page officielle](https://anpdp.dz/fr/quelles-sont-vos-obligations/).
- **[S10]** Journal officiel n° 14, loi n° 26-02 du 17 février 2026 relative aux services de confiance pour les transactions électroniques et à l’identification électronique, art. 7 et 53–54 — [PDF JORADP](https://www.joradp.dz/FTP/jo-francais/2026/F2026014.pdf).
- **[S11]** Direction générale des impôts, modalités de télédéclaration introduites par la loi de finances 2026 — [communiqué DGI](https://www.mfdgi.gov.dz/fr/a-propos/actu-fr/nouvelles-modalites-introduites-par-la-loi-de-finances-2026-en-matiere-de-souscription-des-declarations-fiscales); portail Jibaya’tic — [DGI](https://mfdgi.gov.dz/portailpublic/).
- **[S12]** ONS, Annuaire statistique de l’Algérie, chapitre Tourisme (source historique de workflows; pas une preuve autonome d’obligation actuelle) — [PDF ONS](https://www.ons.dz/IMG/pdf/tourisme_2017.pdf).
- **Références internes HELYS :** [Benchmark PMS mondial](rapport-comparatif-pms-mondial-helys.md) et [100 idées classées P0–P3](roadmap-100-idees-helys.md).
