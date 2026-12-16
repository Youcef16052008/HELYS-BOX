# Benchmark mondial des PMS hôteliers et plan de compétitivité pour HELYS

**Rapport de recherche — 7 septembre 2026 (date d’arrêt des classements et des sources)**  
**Périmètre :** dix produits représentatifs de pays, de tailles d’hôtels et de modèles différents.  
**Conclusion courte :** HELYS n’a pas intérêt à devenir une petite copie d’OPERA ou de Mews. Son meilleur angle est un PMS local, fiable sur le réseau Wi‑Fi de l’hôtel, adapté aux opérations et documents algériens, simple à apprendre et sans abonnement cloud obligatoire.

## Résumé en une minute

Un PMS (« Property Management System ») est le logiciel qui tient ensemble les réservations, les chambres disponibles, les clients, les arrivées et départs, les chambres prêtes, les factures, les paiements et les rapports. Les meilleurs systèmes réduisent les doubles saisies et synchronisent ces données avec les canaux de vente en ligne.

Il n’existe pas un seul meilleur PMS pour tous les hôtels. OPERA est surtout connu pour les chaînes et les opérations complexes; Mews pour l’automatisation et sa plateforme cloud; Cloudbeds pour son offre intégrée; Yanolja/eZee pour sa distribution et sa présence internationale; Hotelogix, RoomRaccoon et Little Hotelier pour les hôtels indépendants; RMS pour la variété des hébergements; Stayntouch pour les opérations mobiles; Apaleo pour ses interfaces ouvertes.

Pour HELYS, les éléments à retenir sont moins le nombre de fonctions que la confiance au quotidien : aucune perte de paiement, aucune double réservation silencieuse, des rapports justes, des documents faciles à imprimer, une interface que le personnel apprend vite et une récupération claire après une coupure réseau.

La différence stratégique d’HELYS est déjà nette : garder les données de l’hôtel localement, utiliser le Wi‑Fi de l’hôtel pour relier les postes et ne solliciter Internet que pour les réservations en ligne. Cette différence doit être démontrée par des essais de coupure et de restauration, pas seulement annoncée.

---

## 1. Comment cette recherche a été faite

Cette sélection est un **benchmark représentatif**, pas un classement absolu des dix meilleurs logiciels du monde. Les hôtels n’ont pas tous le même besoin : un petit hôtel indépendant n’a pas les mêmes opérations qu’une chaîne de 500 chambres ou qu’un complexe de vacances.

HotelTechReport (HTR) explique que son score combine quatre familles de signaux : avis et satisfaction des hôteliers, écosystème d’intégrations, orientation client et portée/ressources de l’éditeur. HTR précise que le score aide à comparer les produits, mais ne suffit pas à choisir un PMS sans vérifier les besoins de l’hôtel [1](https://hoteltechreport.com/news/best-hotel-tech-list/2026).

**Classement daté — catégorie PMS :** sur la page HTR « Top 10 Best Hotel Property Management Systems 2026 », le relevé du **T2 2026** (page indiquée comme mise à jour le **24 août 2026**) place Cloudbeds #1, Mews #2, Yanolja Cloud Solution #3, Stayntouch #4 et Oracle Hospitality #5 [2](https://hoteltechreport.com/operations/property-management-systems?page_number=4). Il faut distinguer ce relevé trimestriel des **HotelTechAwards 2026** : dans ces prix annuels, Mews est le gagnant de la catégorie **Property Management Systems (PMS)**; Cloudbeds est finaliste #2 en PMS et gagnant dans la catégorie plus large **Hotel Management Software** [1](https://hoteltechreport.com/news/best-hotel-tech-list/2026). Les deux résultats ont des catégories et des instantanés différents; aucun ne constitue un « meilleur PMS » universel. Les places peuvent aussi varier selon le segment d’hôtel et la date.

**Lecture des preuves :** les chiffres de clients et les gains annoncés par un éditeur restent des déclarations de cet éditeur. Les avis vérifiés sont utiles pour repérer les qualités et les irritants, mais ne représentent pas nécessairement tous les clients. Les pages de produit décrivent ce que le fournisseur propose; elles ne remplacent pas un essai réel ni un devis complet.

Les prix ne sont pas comparés ici : plusieurs fournisseurs vendent sur devis, et le prix dépend souvent du nombre de chambres, des modules, des paiements, des interfaces et de l’accompagnement. Avant tout achat, il faut comparer le coût total, pas seulement le prix d’entrée.

---

## 2. Le socle commun d’un PMS

### Le parcours hôtelier

1. **Créer une réservation** — saisie à la réception, téléphone, réservation directe ou canal en ligne.
2. **Contrôler la chambre** — disponibilité, type, tarif, dates et règles de séjour; le système empêche ou signale la double vente.
3. **Préparer l’arrivée** — identifier le client, affecter une chambre, vérifier les demandes et suivre l’état de la chambre.
4. **Faire vivre le séjour** — noter les demandes, les changements de chambre et les consommations; transmettre les tâches aux équipes concernées.
5. **Tenir le compte du séjour** — enregistrer les frais et les paiements séparément, puis produire une facture ou un reçu compréhensible.
6. **Fermer la journée** — vérifier les opérations, les paiements, les chambres et les rapports, puis passer au jour suivant.
7. **Vendre et suivre les résultats** — publier les tarifs et disponibilités sur les canaux de vente, puis mesurer l’occupation, les revenus et les encaissements.

Le « folio » est simplement le compte détaillé du séjour : il rassemble les frais, les paiements et le solde restant. Le « channel manager » envoie tarifs et disponibilités vers les agences de réservation en ligne et reçoit leurs réservations; ces agences sont souvent appelées **OTA**. Le **point de vente (POS)** sert par exemple à enregistrer les achats du restaurant ou du bar. Une **API** est une interface qui permet à deux logiciels d’échanger des données.

### Les trois fondations techniques

- **Une source de vérité :** les chambres, réservations, tarifs, clients, factures et paiements doivent être cohérents dans tout le PMS.
- **Un journal de transactions fiable :** une correction ne doit pas effacer ou doubler un paiement. Il faut conserver les changements et permettre de les vérifier.
- **Des connexions contrôlées :** les réservations d’une agence en ligne, la caisse du restaurant, les serrures et la comptabilité peuvent communiquer avec le PMS, mais il faut savoir exactement quelles données passent et quand.

Les produits cloud rendent les données accessibles à distance et simplifient certaines mises à jour. Ils dépendent toutefois d’une connexion extérieure pour le service à distance et les canaux en ligne. HELYS suit une autre voie : le cœur du travail reste dans l’hôtel et sur son réseau local; la vente en ligne est la partie qui a besoin d’Internet.

---

## 3. Les dix systèmes étudiés

| Produit | Pays d’origine ou siège | Segment principal | Base de son offre |
|---|---|---|---|
| **Oracle OPERA Cloud** | États-Unis | Chaînes, grands hôtels, complexes | Couverture approfondie des opérations et gestion centralisée |
| **Mews** | Né en Tchéquie; siège aux Pays-Bas | Hôtels modernes, indépendants et groupes | PMS cloud, automatisation, paiements et applications connectées |
| **Cloudbeds** | États-Unis | Indépendants, auberges, boutiques et groupes | PMS, vente en ligne et expérience client réunis |
| **Yanolja Cloud Solution (ex-eZee)** | Groupe sud-coréen; racines produit en Inde | Indépendants et petits/moyens groupes, forte portée internationale | PMS lié à la distribution, au moteur de réservation et au point de vente |
| **Hotelogix** | Singapour; développement et histoire liés à l’Inde | Hôtels indépendants et groupes régionaux | PMS cloud avec modules opérationnels et intégrations |
| **RoomRaccoon** | Pays-Bas | Petits hôtels indépendants et boutiques | PMS, distribution, réservations directes et paiements dans une offre intégrée |
| **Little Hotelier** | Australie; produit de SiteMinder | Petits hôtels, B&B, maisons d’hôtes | Version simplifiée du PMS et de la distribution SiteMinder |
| **RMS Cloud** | Australie | Hôtels, appartements, complexes et parcs de vacances | Couverture flexible de plusieurs types d’hébergement |
| **Stayntouch** | États-Unis | Hôtels indépendants, boutiques et groupes | PMS cloud pensé pour le travail mobile |
| **Apaleo** | Allemagne | Groupes, appart’hôtels et opérateurs technologiques | Petit cœur PMS ouvert par des interfaces API et des applications |

### 3.1 Oracle OPERA Cloud — profondeur pour les opérations complexes

**Comment il fonctionne.** OPERA rassemble les réservations, les tarifs, les chambres, les profils clients, les arrivées, l’entretien ménager, la facturation, la caisse et les rapports. Les groupes peuvent définir des règles communes et laisser une marge de réglage à chaque hôtel. L’offre Oracle comprend aussi des outils liés aux ventes, aux événements, à la distribution et aux paiements [page produit Oracle](https://www.oracle.com/hospitality/hotel-property-management/hotel-pms-software/).

**Pourquoi il est connu.** Sa profondeur et son histoire dans l’hôtellerie en font un choix familier pour les chaînes. En septembre 2025, Oracle a annoncé qu’Accor déployait OPERA Cloud comme PMS commun à ses hôtels dans 110 pays [1](https://www.oracle.com/news/announcement/oracle-hospitality-opera-cloud-selected-by-accor-for-global-pms-2025-09-04/). Oracle a également décrit un vaste réseau de partenaires et d’interfaces autour de sa plateforme [2](https://www.oracle.com/news/announcement/hoteliers-continue-to-trust-oracle-to-boost-operations-and-guest-satisfaction-2025-06-16/).

**Leçon pour HELYS.** Copier la rigueur des réservations, des profils et de la clôture quotidienne. Ne pas copier le poids d’une configuration faite pour des chaînes mondiales : HELYS doit présenter d’abord les gestes réellement utiles à l’hôtel concerné.

### 3.2 Mews — automatisation et parcours du client

**Comment il fonctionne.** Mews est une plateforme cloud qui relie le PMS aux paiements, au point de vente, au ménage, aux outils de revenus et aux applications partenaires. Son approche automatise les étapes répétitives, comme les arrivées, les paiements et certaines tâches de gestion. En 2024, l’éditeur indiquait avoir plus de 1 000 intégrations dans sa place de marché [10](https://www.mews.com/en/press/mews-raises-110m-to-accelerate-cloud-technology-in-hospitality).

**Origines et reconnaissance.** Mews est né à Prague en 2012, autour d’un projet hôtelier de Richard Valtr, puis a développé son activité depuis Amsterdam [1](https://www.mews.com/en/about-us). En 2024, l’éditeur déclarait avoir plus de 5 000 clients dans plus de 85 pays [11](https://www.mews.com/en/press/mews-unfold-2024-is-ready-to-set-the-agenda-for-hospitalitys-future). HTR l’a désigné meilleur PMS de ses HotelTechAwards 2026, dans la catégorie PMS [1](https://hoteltechreport.com/news/best-hotel-tech-list/2026).

**Leçon pour HELYS.** Réduire les gestes répétitifs et relier les postes de travail autour d’une donnée cohérente. HELYS peut faire cela avec des règles simples et vérifiables, sans imposer ni le cloud ni l’intelligence artificielle.

### 3.3 Cloudbeds — réunir les outils des hôtels indépendants

**Comment il fonctionne.** Cloudbeds réunit un PMS, un calendrier de réservations, un gestionnaire de canaux, un moteur de réservation directe, des paiements et des outils de suivi des clients. L’idée est que les petites équipes n’aient pas à maintenir plusieurs systèmes séparés.

**Pourquoi il est connu.** L’entreprise a été fondée en 2012 à San Diego. Son développement a été lié à la résolution des problèmes de distribution en ligne des hôtels indépendants; l’acquisition de MyAllocator a notamment renforcé le volet de synchronisation des canaux [3](https://sdbj.com/technology/software/strategic-partnerships-send-cloudbeds-sky-high/). Aux HotelTechAwards 2026, HTR l’a nommé gagnant de la catégorie « Hotel Management Software » (plus large que « PMS ») et finaliste #2 dans la catégorie PMS; Mews a remporté le prix PMS. Dans le relevé trimestriel PMS du T2, Cloudbeds apparaissait toutefois #1 [1](https://hoteltechreport.com/news/best-hotel-tech-list/2026) [2](https://hoteltechreport.com/operations/property-management-systems?page_number=4). Ces résultats HTR ne sont pas le même classement.

**Leçon pour HELYS.** Un outil intégré et facile à apprendre peut valoir davantage qu’une longue liste de fonctions. Pour HELYS, la distribution en ligne doit rester un module contrôlé et facultatif : elle ne doit pas transformer la base locale de l’hôtel en base cloud.

### 3.4 Yanolja Cloud Solution — la distribution internationale et l’héritage eZee

**Comment il fonctionne.** L’offre conserve l’héritage d’eZee : gestion de l’hôtel, réservation, canaux en ligne, moteur de réservation, point de vente et outils mobiles. La force est de relier le travail de réception à la vente sur les agences en ligne et aux autres modules de l’écosystème.

**Origines et adoption.** Yanolja, groupe sud-coréen, a acquis eZee Technosys, entreprise de logiciels fondée en Inde, en 2019. Au moment de l’annonce, Yanolja disait réunir environ 21 000 clients de PMS entre ses activités et celles d’eZee; ce chiffre est historique et ne doit pas être lu comme un nombre actuel [1](https://www.prnewswire.com/news-releases/yanolja-raises-its-name-as-one-of-the-top-2-cloud-based-pms-provider-with-over-21k-hotel-properties1-300911200.html). Yanolja/eZee apparaissait également dans le groupe de tête du relevé HTR du deuxième trimestre 2026 [2](https://hoteltechreport.com/operations/property-management-systems?page_number=4).

**Leçon pour HELYS.** Une connaissance locale des langues, des habitudes et des canaux de vente peut aider un PMS à se développer. Mais le socle de l’hôtel doit rester compréhensible : peu de modules visibles au départ, des rapports lisibles et des mises à jour de tarifs faciles à vérifier.

### 3.5 Hotelogix — PMS cloud pour hôtels indépendants et groupes régionaux

**Comment il fonctionne.** Hotelogix regroupe les réservations, les arrivées et départs, l’état des chambres, le ménage, le point de vente, les rapports et des connexions avec des canaux ou services partenaires. L’offre met l’accent sur l’accès depuis plusieurs appareils et la gestion de plusieurs hôtels [3](https://www.hotelogix.com/hotel-property-management-system).

**Pourquoi il est connu.** Le produit a été lancé en 2008 pour rendre les outils numériques accessibles aux hôtels indépendants et de taille moyenne. Dans un article de 2018, l’entreprise indiquait avoir atteint plus de 100 pays; c’est un jalon historique publié par l’éditeur, pas un chiffre actuel [5](https://blog.hotelogix.com/hotelogix-completes-10-years-of-successful-operations/). Les avis vérifiés HTR comparés en mai 2026 mettent en avant la prise en main, l’assistance, les canaux de réservation et les rapports; certains avis demandent des rapports plus intuitifs et une application mobile plus réactive [4](https://hoteltechreport.com/compare/hotelogix-vs-roombler).

**Leçon pour HELYS.** Un prix et une mise en route accessibles comptent pour les hôtels sans équipe informatique. Il faut aussi présenter les rapports selon le métier de chaque utilisateur, au lieu de tout afficher à tout le monde.

### 3.6 RoomRaccoon — conçu à partir du travail d’un petit hôtel

**Comment il fonctionne.** Le calendrier rassemble les réservations et leurs états. Le PMS les relie aux factures, aux paiements, au ménage, aux demandes des clients, aux réservations de groupe et à la vente sur les canaux en ligne. Des outils de vente directe et des services supplémentaires complètent le cœur du produit [page PMS](https://roomraccoon.com/platform/pms/).

**Pourquoi il est connu.** Il a été fondé en 2017 par une hôtelière et un entrepreneur technologique, à la suite de problèmes de gestion rencontrés dans un hôtel indépendant. La page de présentation de l’éditeur, consultée le 7 septembre 2026, affichait plus de 2 000 hôtels indépendants et une présence dans 54 pays : ce sont des chiffres déclarés par l’entreprise, pas un audit indépendant [1](https://roomraccoon.com/about-roomraccoon/). La fiche HTR de juin 2026 affichait une note de 4,7/5; il faut la lire comme un indicateur d’avis, et non comme une mesure universelle [1](https://hoteltechreport.com/operations/property-management-systems/roomraccoon-pms).

**Leçon pour HELYS.** Les meilleurs choix d’écran partent souvent d’un vrai problème de réception. Les avis HTR invitent aussi à vérifier les rapports, les factures complexes et le suivi après-vente avant de choisir le produit [1](https://hoteltechreport.com/operations/property-management-systems/roomraccoon-pms).

### 3.7 Little Hotelier — distribution SiteMinder adaptée aux petits établissements

**Comment il fonctionne.** Son calendrier rassemble les réservations directes, les réservations d’agences en ligne et les entrées faites à la réception. Le PMS comprend la gestion des chambres et tarifs, le ménage, les paiements, les communications avec les clients et une application mobile. L’offre est conçue pour les petits hôtels, maisons d’hôtes et B&B.

**Pourquoi il est connu.** Little Hotelier est le produit de SiteMinder destiné aux petites structures. Le produit a commencé en 2013 pour aider les petits hébergements à remplacer leurs feuilles de calcul et à vendre en ligne [4](https://www.siteminder.com/r/hotel-commerce/how-siteminder-has-helped-hotels-grow-evolve/). En 2025, SiteMinder a annoncé une nouvelle version de la plateforme Little Hotelier, avec des fonctions de distribution et de prix destinées à ces petites équipes [1](https://www.siteminder.com/news/little-hotelier-platform-launch/).

**Leçon pour HELYS.** Une interface limitée aux besoins d’un petit établissement peut être plus utile qu’un grand système complexe. En revanche, les fonctions de groupe et d’événement ne sont pas le cœur de ce produit; il faut choisir un système selon le type d’hôtel, pas le nom du classement.

### 3.8 RMS Cloud — couvrir plusieurs types d’hébergement

**Comment il fonctionne.** RMS gère les réservations, les chambres, les tarifs, les arrivées, le ménage, la maintenance, les canaux de vente, les paiements et les rapports. Son positionnement s’étend au-delà des hôtels classiques : appartements, complexes, campings et parcs de vacances figurent parmi les types d’opérations visés [page RMS](https://www.rmscloud.com/solutions/hotel-pms).

**Pourquoi il est connu.** RMS est un fournisseur australien qui indique travailler dans la technologie d’hébergement depuis 1983 [1](https://americas.rmscloud.com/about-us). Son expérience et son éventail de types d’inventaire lui permettent de viser des opérateurs qui ont plusieurs établissements ou des unités qui ne sont pas toutes des chambres d’hôtel classiques.

**Leçon pour HELYS.** Il faut distinguer la chambre disponible, la chambre occupée, la chambre à nettoyer et la chambre hors service. La souplesse est utile, mais chaque hôtel doit voir d’abord son propre plan et ses propres règles.

### 3.9 Stayntouch — le travail mobile au centre

**Comment il fonctionne.** Le PMS cloud permet de traiter les réservations, tarifs, arrivées et départs, factures, groupes, profils clients et tâches de ménage depuis des postes mobiles. L’hôtel peut aussi proposer différentes formes d’arrivée : réception, borne ou téléphone selon ses équipements [page Stayntouch](https://www.stayntouch.com/cloud-pms/).

**Pourquoi il est connu.** Sa conception met l’accent sur la mobilité du personnel et la rapidité d’apprentissage. Le 3 septembre 2026, Stayntouch annonçait dépasser 100 000 chambres d’hôtel et 500 hôtels; ce sont des chiffres publiés par l’éditeur [3](https://www.stayntouch.com/news/100k-hotel-rooms-stayntouch-mobile-pms/). Dans le relevé HTR du T2 2026 pour la catégorie PMS, il figurait au 4e rang [2](https://hoteltechreport.com/operations/property-management-systems?page_number=4).

**Leçon pour HELYS.** Les alertes, les statuts et les tâches doivent arriver à la bonne personne au bon moment. HELYS possède déjà des notifications de réservation; il faut les conserver et éviter qu’une même alerte se répète sans raison.

### 3.10 Apaleo — un cœur PMS ouvert à des applications externes

**Comment il fonctionne.** Apaleo gère le cœur : réservations, chambres, tarifs, facturation et informations opérationnelles. Ses interfaces API permettent ensuite de relier d’autres outils, comme un gestionnaire de canaux, un moteur de réservation, un système de paiement ou des applications de séjour. L’éditeur se présente comme une plateforme construite autour d’API ouvertes [1](https://apaleo.com/open-apis).

**Pourquoi il est connu.** Lancé à Munich en 2017 [6](https://apaleo.com/blog/apaleo-news/apaleo-wins-eyefortravel-europes-2018-startup-award), Apaleo annonçait avoir atteint 1 000 hôtels et appart’hôtels en 2023 [5](https://apaleo.com/blog/apaleo-news/apaleo-achieves-1000-properties). Le 16 février 2026, son étude de cas avec Cocoon Hotels décrivait un déploiement sur plusieurs établissements et la migration d’un portefeuille de 800 chambres; c’est un témoignage publié par le fournisseur et son client, pas une moyenne garantie [2](https://apaleo.com/customer-stories/hotel-groups-chains/cocoon-&-eckelmann-hotels-move-entire-portfolio).

**Leçon pour HELYS.** Une interface documentée évite de bloquer chaque intégration sur le fournisseur du PMS. Mais un modèle ouvert exige de choisir, payer et maintenir plusieurs applications. Pour HELYS, une interface locale documentée peut venir plus tard, après la stabilité du logiciel principal.

---

## 4. Ce qui explique leur réussite — et les points faibles à surveiller

### Les facteurs qui reviennent souvent

1. **Un problème précis résolu.** RoomRaccoon s’est construit autour du travail administratif d’un hôtel indépendant; Little Hotelier vise les petites équipes; OPERA vise les opérations complexes.
2. **Une seule vue fiable.** Les réservations, les tarifs, l’état des chambres et les paiements doivent se retrouver dans le même système ou dans des connexions vérifiables.
3. **La vente en ligne.** Le gestionnaire de canaux, le moteur de réservation directe et la synchronisation des disponibilités aident à vendre sans ressaisir chaque réservation.
4. **Une formation courte et un bon accompagnement.** Un PMS est utilisé à chaque service; la formation et l’aide au démarrage sont donc une partie réelle du produit.
5. **Des intégrations adaptées.** Une chaîne a besoin d’outils différents d’un petit hôtel. Les plateformes comme Mews, Oracle et Apaleo gagnent aussi en valeur grâce à leurs réseaux d’intégrations.
6. **Un segment clair.** Les produits légers pour petits hôtels ne cherchent pas à couvrir toutes les fonctions d’un grand complexe; les systèmes d’entreprise acceptent plus de configuration pour traiter plus de cas.

### Les points faibles communs à vérifier avant de copier une fonction

- **Trop d’écrans ou trop d’étapes.** Une fonction complète n’est pas forcément rapide à utiliser pendant une arrivée chargée.
- **Rapports difficiles à comprendre.** Les synthèses HTR d’avis vérifiés en 2026 font ressortir, pour plusieurs produits, des demandes de rapports plus simples, plus personnalisables ou mieux adaptés à la comptabilité. Les exemples RoomRaccoon et Hotelogix montrent que ce sujet mérite un essai concret [RoomRaccoon](https://hoteltechreport.com/operations/property-management-systems/roomraccoon-pms) [Hotelogix](https://hoteltechreport.com/compare/hotelogix-vs-roombler).
- **Coût total peu visible.** Le prix de base peut ne pas inclure la mise en route, les canaux, les paiements, les rapports spéciaux ou les applications partenaires. Il faut demander un coût complet par écrit.
- **Dépendance aux connexions.** Une panne d’Internet ou d’un partenaire peut ralentir la vente en ligne. Le PMS doit afficher ce qui a été envoyé, ce qui attend et ce qui doit être corrigé.
- **Migration et formation.** Changer de PMS touche les réservations futures, les soldes, les comptes clients, les tarifs, les imprimantes et les habitudes du personnel. La migration ne se résume pas à importer une liste de chambres.
- **Automatisation sans trace claire.** Une automatisation doit pouvoir être contrôlée et annulée sans supprimer l’historique des opérations financières.

Ces points ne veulent pas dire que tous les fournisseurs ont les mêmes défauts. Ils servent de liste d’essai pour HELYS et pour toute démonstration commerciale.

---

## 5. Plan prioritaire pour rendre HELYS plus compétitif

### Positionnement recommandé

**HELYS : un PMS local pour les hôtels indépendants algériens de 1 à 5 étoiles : simple, fiable sur le Wi‑Fi de l’hôtel et adapté à ses documents et à sa caisse, sans déplacer les données de l’hôtel vers le cloud.**

Cette position vise d’abord un segment clair, plutôt que de rivaliser tout de suite avec les fonctions de chaîne mondiale d’OPERA. L’avantage doit être concret : le personnel peut travailler même si Internet est coupé, les postes de l’hôtel voient les mêmes réservations sur le réseau local, et seules les réservations en ligne passent par Internet.

### Priorité 0 — confiance des données et des comptes

| Action | Règle produit | Preuve de réussite à tester |
|---|---|---|
| **Base locale et Wi‑Fi** | La base de l’hôtel reste locale. Un seul hub sert de référence aux autres postes du même hôtel. Le code hôtel relie les appareils au bon hub. Internet sert seulement aux fonctions de réservation en ligne. | Couper Internet ne bloque pas le travail local. Couper puis rétablir le Wi‑Fi ne crée ni réservation perdue ni doublon. Une réservation faite sur deux postes ne vend pas deux fois la même chambre. |
| **Paiements fiables** | Réservation, séjour, frais et paiements restent séparés. L’arrivée n’est pas un paiement. Un paiement partiel n’est jamais présenté comme le paiement complet. Une correction conserve une trace et ne supprime ni ne duplique un paiement. | Essais automatiques sur création, modification, paiement partiel, remboursement, correction, fermeture de journée et reprise après arrêt. Aucune écriture de caisse fantôme. |
| **Prix TTC et taxes** | Le prix saisi est TTC et comprend déjà les éléments demandés. Le calcul HT/TVA/taxe se fait avec `splitInclusive`; on n’ajoute pas de taxe au TTC. Chaque hôtel choisit sa TVA et sa taxe de séjour dans l’assistant de première installation et dans Réglages; le taux n’est pas fixé à 9 %. | Facture témoin avec plusieurs réglages d’hôtel, prix de chambre propre à une chambre ou hérité du type, remise et contrôle du total final. |
| **Droit de timbre** | Optionnel sur facture; en espèces seulement, jamais pour carte/TPE/TPC ou chèque. Le montant peut être exprimé en pourcentage et/ou en DA. | Vérifier chaque mode de paiement et afficher clairement le droit de timbre sur le document lorsque les règles choisies l’exigent. |
| **Caisse et revenus** | Seuls les paiements réellement reçus entrent dans la caisse. Distinguer le chiffre d’affaires gagné, le montant encaissé et le solde dû. | Les rapports de caisse correspondent aux paiements, pas au prix total d’un séjour non payé. |
| **Accès par fonction** | Garder les espaces Réception, Administration et Restaurant. Les rôles sont des métiers, pas de simples comptes : admin, gérant, réception, restaurant, comptable. Les autorisations doivent être vérifiées par la logique de l’application, pas seulement cachées dans l’écran. | Matrice de tests : le CA est visible au propriétaire/gérant/comptable; la réception ne voit que la caisse du jour; l’entretien ménager ne voit pas le CA. Réglages conservés après redémarrage. |

### Priorité 1 — adapter HELYS au travail réel de l’hôtel

- **Assistant de première installation clair.** Le guide et l’assistant doivent demander les caractéristiques de l’hôtel, les tarifs, les taxes et les options d’impression une seule fois, puis les enregistrer correctement. Ne pas recréer l’hôtel à chaque visite.
- **Conserver l’inventaire déjà fixé.** Les numéros et usages ne doivent pas être remplacés par un modèle hôtelier générique : étages 1 à 3, chambres 101–112, 201–212 et 301–312, plus Sx1/Sx2; « 10 » et « 20 » signifient 107 et 207. Copier les règles de literie pour *01 à *07, *10, S*1 et S*2. Garder les chambres du personnel 108/208/308, Twem 109/209/309, les chambres 3 personnes à 9000 pour 112/212/312 et les dépôts de lits bébé 111/211/311 comme dépôts, pas comme locations.
- **Factures et reçus prêts à imprimer.** Afficher le logo de l’hôtel, le mode de paiement et la remise sur le reçu. Utiliser le flux d’impression prévu (`printHtml`) plutôt que d’imprimer le tableau de bord. Garder le reçu distinct de la facture si le fonctionnement de l’hôtel l’exige.
- **Documents de police et registres.** Prévoir les formulaires pour chaque client dans les versions 2, 3 et 4; permettre l’impression; proposer le formulaire pour étranger par réservation (`etrangerFiche`); imprimer les registres de fin de journée, de mois et d’année. Les modèles finaux doivent être vérifiés avec les exigences locales de l’hôtel et des autorités.
- **Rapports utiles au propriétaire.** Imprimer caisse et chiffre d’affaires par jour, mois et année; séparer les dépenses fixes et variables; afficher les revenus et le bénéfice. Les prix de chambre et les indicateurs de CA n’apparaissent sur le tableau de bord qu’après l’arrivée, selon les règles déjà fixées.
- **Restaurant relié, mais non confondu.** Conserver l’espace Restaurant. Une future option peut transférer une consommation à une chambre, avec validation et trace; elle ne doit pas mélanger la caisse restaurant et la caisse réception sans règle claire.
- **Formation et guide local.** Fournir un guide simple, lisible et imprimable. Former par rôle et par tâche : ajouter une réservation, faire une arrivée, enregistrer un paiement réel, imprimer, clôturer la journée et corriger une erreur.
- **Conserver les notifications.** Les alertes de type téléphone pour les réservations du jour — fenêtre, son et ouverture de la réservation au clic — sont déjà en place. Les garder, contrôler les doublons et permettre de savoir quelle alerte reste à traiter.

### Priorité 2 — vendre en ligne sans déplacer les données locales

Les concurrents montrent l’importance de la distribution; HELYS ne doit toutefois pas commencer par construire un réseau de centaines de canaux. Première étape : connecter un service de réservation en ligne ou un connecteur choisi, en laissant la base complète sur le poste/hub local.

Le connecteur Internet doit :

1. envoyer seulement les tarifs et disponibilités nécessaires;
2. recevoir les réservations en ligne vers le hub de l’hôtel;
3. garder une file d’attente visible si Internet est indisponible;
4. prévenir clairement si un tarif ou une réservation n’est pas encore synchronisé;
5. éviter qu’un même message reçu deux fois crée deux réservations;
6. conserver un historique de synchronisation pour résoudre un conflit.

C’est un compromis honnête : les opérations de réception restent locales, tandis que la vente sur le Web dépend forcément d’une connexion. Ne pas promettre une disponibilité OTA instantanée quand Internet est coupé.

### Priorité 3 — mesurer ce qui rend HELYS meilleur

Avant d’ajouter de nouveaux modules, mesurer sur de vrais cas :

- le temps et le nombre d’étapes pour créer, modifier et retrouver une réservation;
- la réussite d’une journée complète avec deux postes sur le Wi‑Fi;
- l’écart entre les paiements réellement reçus et le rapport de caisse;
- le temps nécessaire pour produire une facture, un reçu ou un registre;
- les erreurs de synchronisation et la facilité de les corriger;
- le temps de formation d’un nouvel employé sur les tâches courantes.

Des objectifs de qualité peuvent être fixés ensuite à partir des mesures. Les premiers critères ne sont pas « plus de fonctions », mais **aucune perte de donnée, aucune double écriture financière silencieuse et des écrans que le personnel comprend sans longues explications**.

---

## 6. Contraintes HELYS à ne pas sacrifier

Cette recherche ne change pas les décisions déjà fixées pour le produit :

- **Données locales, licence à vie et réseau local**; pas de base hôtel dans le cloud. Internet seulement pour les réservations en ligne. Garder la clé `diyafa_v9`.
- **Windows 7–11 et Electron 22.3.27.** Ce rapport ne propose ni nouvelle installation Windows, ni changement de technologie, ni modification du code.
- **Ne pas réinitialiser les hôtels par leur nom.** La seule suppression de profil autorisée est le profil incomplet `grand-bassin` sans `setupComplete`; ne pas recréer un hôtel à chaque ouverture.
- **Prix et paiements :** prix entrés TTC, calcul inclus par `splitInclusive`, TVA réglable par hôtel, tarifs de chambre modifiables dans Réglages, prix par type et exception par chambre, remises conservées; paiement de timbre espèces seulement.
- **Rôles et espaces :** Réception / Administration / Restaurant restent séparés et fonctionnels. Les chiffres de CA sont réservés au propriétaire, au gérant et au comptable, à l’exception de la caisse du jour pour la réception.
- **Identité visuelle et lisibilité :** HELYS reste le nom affiché. Le H recadré reste le logo du lanceur, de la connexion et du tableau de bord. L’acronyme H=E=L=Y=S apparaît seulement sur le splash et la connexion. Le mode nuit garde la palette marine prévue; le jour reste ivoire/sable/sauge. Garder le réglage de taille A+ par défaut et limiter le défilement.
- **Les événements déjà convenus restent en place :** règles de chambres et de literie, formulaires et registres, reçus, guide, notifications et fonctionnement réel des autorisations.

---

## Conclusion

Les dix produits gagnent de façons différentes : par la profondeur (Oracle), l’automatisation et les intégrations (Mews), l’offre intégrée (Cloudbeds, Yanolja/eZee, RoomRaccoon), la simplicité pour les petits hôtels (Little Hotelier), la variété des hébergements (RMS), la mobilité (Stayntouch) ou l’ouverture technique (Apaleo).

HELYS peut être compétitif sans copier leur modèle cloud. Son chemin est plus ciblé : **un logiciel local qui protège la continuité du travail, applique les règles réelles de l’hôtel, affiche des comptes justes et se prend en main rapidement**. La meilleure prochaine étape est de prouver ces qualités par des essais de paiement, de coupure Wi‑Fi, d’impression et d’autorisations — puis d’ajouter une connexion de réservation en ligne contrôlée.

**Aucune modification du code HELYS n’a été faite pour produire ce rapport.**

---

## Sources principales

Les liens ci-dessous sont des sources fournisseur, des annonces publiques ou des ressources de comparaison. Les pages fournisseur servent surtout à décrire leur offre; les chiffres commerciaux restent des déclarations de leurs éditeurs.

- HTR, méthode et HotelTechAwards 2026, page mise à jour le 31 août 2026 : [1](https://hoteltechreport.com/news/best-hotel-tech-list/2026)
- HTR, classement PMS du T2 2026, page mise à jour le 24 août 2026 : [2](https://hoteltechreport.com/operations/property-management-systems?page_number=4)
- Oracle, sélection par Accor, 4 septembre 2025 : [1](https://www.oracle.com/news/announcement/oracle-hospitality-opera-cloud-selected-by-accor-for-global-pms-2025-09-04/)
- Oracle, croissance OPERA Cloud et réseau d’intégrations, 16 juin 2025 : [2](https://www.oracle.com/news/announcement/hoteliers-continue-to-trust-oracle-to-boost-operations-and-guest-satisfaction-2025-06-16/)
- Mews, histoire de l’entreprise : [1](https://www.mews.com/en/about-us)
- Mews, annonce de financement et intégrations, 4 mars 2024 : [10](https://www.mews.com/en/press/mews-raises-110m-to-accelerate-cloud-technology-in-hospitality)
- Mews, annonce de plus de 5 000 clients dans plus de 85 pays, 11 avril 2024 : [11](https://www.mews.com/en/press/mews-unfold-2024-is-ready-to-set-the-agenda-for-hospitalitys-future)
- Cloudbeds, histoire de l’entreprise et évolution de l’offre, San Diego Business Journal, 2024 : [3](https://sdbj.com/technology/software/strategic-partnerships-send-cloudbeds-sky-high/)
- Yanolja, acquisition d’eZee Technosys, 2019 : [1](https://www.prnewswire.com/news-releases/yanolja-raises-its-name-as-one-of-the-top-2-cloud-based-pms-provider-with-over-21k-hotel-properties1-300911200.html)
- Hotelogix, PMS et fonctions, page produit de l’éditeur : [3](https://www.hotelogix.com/hotel-property-management-system)
- Hotelogix, historique de croissance, 2018 : [5](https://blog.hotelogix.com/hotelogix-completes-10-years-of-successful-operations/)
- Hotelogix, avis HTR comparés, 6 mai 2026 : [4](https://hoteltechreport.com/compare/hotelogix-vs-roombler)
- RoomRaccoon, présentation et chiffres déclarés par l’éditeur, page consultée le 7 septembre 2026 : [1](https://roomraccoon.com/about-roomraccoon/)
- RoomRaccoon, fiche d’avis HTR consultée en juin 2026 : [1](https://hoteltechreport.com/operations/property-management-systems/roomraccoon-pms)
- SiteMinder, historique de Little Hotelier, 2024 : [4](https://www.siteminder.com/r/hotel-commerce/how-siteminder-has-helped-hotels-grow-evolve/)
- SiteMinder, nouvelle plateforme Little Hotelier, octobre 2025 : [1](https://www.siteminder.com/news/little-hotelier-platform-launch/)
- RMS, présentation de l’entreprise : [1](https://americas.rmscloud.com/about-us)
- RMS, fonctions PMS : [1](https://www.rmscloud.com/solutions/hotel-pms)
- Stayntouch, annonce de croissance, 3 septembre 2026 : [3](https://www.stayntouch.com/news/100k-hotel-rooms-stayntouch-mobile-pms/)
- Stayntouch, relevé HTR du T2 2026 dans la catégorie PMS : [2](https://hoteltechreport.com/operations/property-management-systems?page_number=4)
- Apaleo, API ouvertes : [1](https://apaleo.com/open-apis)
- Apaleo, lancement et prix startup 2018; origine du produit en 2017 : [6](https://apaleo.com/blog/apaleo-news/apaleo-wins-eyefortravel-europes-2018-startup-award)
- Apaleo, jalon des 1 000 établissements, 2023 : [5](https://apaleo.com/blog/apaleo-news/apaleo-achieves-1000-properties)
- Apaleo et Cocoon Hotels, étude de cas publiée le 16 février 2026 : [2](https://apaleo.com/customer-stories/hotel-groups-chains/cocoon-&-eckelmann-hotels-move-entire-portfolio)
