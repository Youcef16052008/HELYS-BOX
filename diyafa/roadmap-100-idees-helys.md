# 100 idées d’évolution pour HELYS

**De la priorité absolue aux options complémentaires — 7 septembre 2026**  
**Base de réflexion :** le benchmark PMS mondial et les contraintes déjà fixées pour HELYS.  
**Rapport de référence :** [Benchmark mondial des PMS et plan de compétitivité HELYS](rapport-comparatif-pms-mondial-helys.md).

## Comment lire cette liste

- **P0 — Priorité absolue (1–25)** : protéger les données locales, les paiements et la continuité du travail.
- **P1 — Priorité forte (26–50)** : rendre la réception et les opérations quotidiennes plus rapides et plus claires.
- **P2 — Priorité moyenne (51–75)** : améliorer les rapports, la formation, le contrôle et la maintenance.
- **P3 — Additionnel (76–100)** : modules facultatifs, connecteurs et extensions à envisager après stabilisation du cœur.

Ce sont des **propositions**, pas un constat que ces fonctions manquent toutes dans HELYS. Si une idée existe déjà, la traiter comme une règle à préserver et un test à réussir, pas comme une nouvelle fonctionnalité à refaire. La base de l’hôtel reste locale; le Wi‑Fi relie les postes; Internet sert aux réservations en ligne. Pas de migration de la base vers le cloud, pas d’IA, pas d’abonnement cloud obligatoire et pas de changement imposé de technologie.

Les inspirations sont adaptées plutôt que copiées : rigueur opérationnelle d’OPERA, simplicité des outils pour hôtels indépendants, synchronisation de distribution des plateformes intégrées, mobilité des outils modernes, et interfaces ouvertes d’Apaleo — tout en gardant HELYS local et simple.

---

## P0 — Priorité absolue : confiance, continuité, finances (1–25)

1. **Sauvegarde locale automatique** — créer une copie quotidienne de la base sur le poste/hub, et une autre avant toute mise à jour.
2. **Rotation de copies locales** — garder plusieurs sauvegardes datées sur un disque externe ou un emplacement du réseau de l’hôtel, sans service cloud obligatoire.
3. **Sauvegardes protégées** — chiffrer les copies sensibles et documenter clairement la conservation/récupération de la clé afin de ne pas rendre les données irrécupérables.
4. **Restauration guidée** — permettre de vérifier puis restaurer une copie dans un emplacement de test avant de remplacer les données de production.
5. **État des sauvegardes visible** — afficher la date de la dernière copie réussie, l’espace disponible et toute erreur; prévenir avant que le disque soit plein.
6. **Mises à jour sans réinitialisation** — sauvegarder avant migration, vérifier la structure de la base et conserver l’hôtel/profil existant; ne jamais recréer l’hôtel à chaque ouverture.
7. **État des connexions compréhensible** — distinguer clairement HELYS, le hub, le Wi‑Fi local et Internet; expliquer ce qui continue de fonctionner hors Internet.
8. **File d’attente de synchronisation locale** — conserver les changements en attente et les renvoyer automatiquement après le rétablissement du Wi‑Fi.
9. **Date et appareil de dernière mise à jour** — montrer aux postes l’heure de la dernière synchronisation et l’origine de la modification.
10. **Détection des modifications simultanées** — si deux personnes modifient la même réservation, signaler le conflit et demander une décision au lieu d’écraser silencieusement une version.
11. **Synchronisation sans doublons** — reconnaître un événement déjà reçu afin qu’une nouvelle tentative ne crée pas une seconde réservation ou un second paiement.
12. **Protection contre la double vente** — contrôler la disponibilité de la chambre au moment précis où chaque réservation est enregistrée depuis n’importe quel poste.
13. **Journal des changements** — conserver qui a modifié une réservation, un paiement, une chambre, un tarif ou un réglage, et quand.
14. **Correction financière traçable** — annuler ou contrepasser une écriture avec un motif et un auteur; ne pas effacer l’écriture d’origine.
15. **Protection contre le double paiement** — donner une référence unique à chaque paiement et empêcher qu’un clic répété ou une reprise après panne l’enregistre deux fois.
16. **Comptes de séjour séparés** — distinguer clairement le prix réservé, les frais ajoutés, les paiements, les remboursements, les remises et le solde dû.
17. **Paiements partiels fiables** — afficher avance, paiement partiel et reste à payer sans jamais présenter l’arrivée comme un paiement.
18. **Caisse fondée sur les encaissements** — compter l’argent réellement reçu, ventilé par espèces, carte/TPE, chèque ou autre mode configuré; ne pas confondre chiffre d’affaires et caisse.
19. **Clôture de caisse contrôlée** — comparer montant attendu et montant compté, demander un motif pour un écart et tracer toute réouverture par un responsable.
20. **Taxes configurées par hôtel** — garder le prix saisi TTC, calculer les taxes incluses selon les réglages de chaque hôtel et tester les arrondis; ne pas imposer un taux fixe.
21. **Droit de timbre conforme aux réglages** — garder l’option facultative et l’appliquer uniquement aux modes autorisés, notamment espèces seulement selon les règles fixées pour HELYS.
22. **Numéros de documents protégés** — numéroter factures et reçus selon les paramètres de l’hôtel; une réimpression doit être marquée comme copie et ne pas créer un paiement.
23. **Autorisations appliquées dans la logique** — vérifier les droits au moment d’ouvrir ou modifier une donnée, pas seulement en cachant un bouton.
24. **Matrice de rôles testable** — conserver les règles propriétaire/gérant/comptable/réception/restaurant/entretien, avec accès au chiffre d’affaires limité comme convenu.
25. **Comptes utilisateurs individuels** — éviter les comptes partagés, tracer les connexions et verrouiller une session laissée ouverte selon un délai réglable.

## P1 — Priorité forte : réception, chambres et documents (26–50)

26. **Vue “Aujourd’hui” par métier** — montrer arrivées, départs, séjours en cours, chambres à préparer et alertes utiles au poste connecté.
27. **Calendrier de réservation lisible** — voir les séjours par chambre et par date, avec filtres par étage, type de chambre et statut.
28. **Recherche rapide unique** — retrouver une réservation par nom, téléphone, numéro de chambre, numéro de document ou référence.
29. **Recherche de chambre disponible** — filtrer par date, capacité, type, literie, étage et besoins déclarés.
30. **Étapes de réservation cohérentes** — distinguer option, confirmée, arrivée, départ, annulation et absence; empêcher les transitions impossibles.
31. **Liste de contrôle d’arrivée** — vérifier identité, occupants, formulaire et chambre; ne jamais enregistrer automatiquement un paiement.
32. **Liste de contrôle de départ** — vérifier frais, paiements, solde, reçu/facture et remise à disposition de la chambre.
33. **Réservations de groupe reliées** — relier plusieurs chambres à une famille, un groupe ou une entreprise tout en gardant les chambres et paiements vérifiables séparément.
34. **Profil client utile et sobre** — retrouver les coordonnées et séjours antérieurs nécessaires, sans collecter de données superflues.
35. **Détection des clients en double** — proposer une comparaison et une fusion avec aperçu; garder l’historique et demander confirmation.
36. **Statuts de chambre précis** — conserver des états distincts pour occupée, libre, à nettoyer, inspectée, en réparation ou hors service.
37. **Tableau du ménage par étage** — trier les tâches selon départs, arrivées et priorité; ne pas exposer les revenus à l’équipe ménage.
38. **Demandes de maintenance** — ouvrir une fiche avec chambre, problème, responsable, date et état; bloquer la chambre si elle ne peut pas être vendue.
39. **Contrôle de l’inventaire réel** — garder les numéros et usages déjà définis pour HELYS et ajouter un test qui détecte tout remplacement accidentel par un modèle générique.
40. **Historique des changements de chambre** — tracer transfert, changement de dates et raison, avec affichage clair de l’affectation actuelle.
41. **Notes protégées par catégorie** — séparer les consignes opérationnelles des informations personnelles et limiter chaque note aux rôles qui en ont besoin.
42. **Origine de réservation visible** — distinguer réception, téléphone, passage direct, entreprise et agence en ligne pour faciliter le suivi.
43. **Formulaires locaux prêts à imprimer** — conserver les versions de formulaires client et étranger prévues; faire valider les modèles par l’hôtel et les autorités concernées.
44. **Interface français/arabe** — permettre de choisir la langue de l’interface et prévoir l’affichage droite-à-gauche en arabe sans mélanger les libellés.
45. **Impression bilingue fiable** — vérifier accents, caractères arabes, polices, alignement et imprimantes locales avant de valider les modèles.
46. **Modèles de reçus et factures** — afficher logo, taxes, remise et mode de paiement; garder reçu et facture distincts lorsque l’hôtel en a besoin.
47. **Aperçu avant impression** — choisir imprimante et format papier, vérifier le document et imprimer une page test sans passer par le tableau de bord.
48. **Actions rapides de réception** — raccourcis pour nouvelle réservation, arrivée, encaissement, recherche et impression, avec confirmation avant une action financière.
49. **Centre de notifications utile** — garder les alertes de réservation existantes, les dédoublonner, permettre de les marquer traitées et ouvrir la réservation au clic.
50. **Confort d’usage cohérent** — préserver A+, couleurs jour/nuit, lisibilité, navigation clavier et limitation du défilement sur les écrans essentiels.

## P2 — Priorité moyenne : rapports, gestion et accompagnement (51–75)

51. **Tableau de bord selon le rôle** — afficher à la réception ses tâches et la caisse du jour; réserver les indicateurs de revenus aux rôles autorisés.
52. **Rapport d’activité par période** — résumer arrivées, départs, séjours et occupation par jour, mois ou année.
53. **Calcul d’occupation explicite** — expliquer quelles chambres sont incluses et exclure correctement les chambres hors service.
54. **Revenus, encaissé et dû séparés** — présenter ces trois montants côte à côte plutôt que dans un total ambigu.
55. **Rapport de caisse détaillé** — filtrer par date, employé et mode de paiement, avec rapprochement des remboursements.
56. **Rapport de taxes vérifiable** — présenter les taux réellement appliqués, les dates et les bases de calcul par hôtel.
57. **Rapport des remises** — rechercher remise par séjour, auteur, motif et période.
58. **Rapport des remboursements et corrections** — lier chaque opération au paiement d’origine et au motif.
59. **Suivi des soldes dus** — lister les séjours avec reste à payer, ancienneté du solde et personne/entreprise responsable.
60. **Saisie des dépenses** — distinguer dépenses fixes et variables avec catégorie, date et commentaire; garder la caisse séparée des revenus.
61. **Calcul du bénéfice transparent** — montrer la formule et les dépenses prises en compte; ne pas appeler “bénéfice” un simple chiffre d’affaires.
62. **Revenus par chambre et période** — réserver cet écran aux rôles autorisés et respecter la règle HELYS sur l’affichage après l’arrivée.
63. **Rapport d’annulations et d’absences** — compter annulations, changements et no-shows, avec leurs motifs lorsqu’ils sont saisis.
64. **Rapport des chambres indisponibles** — mesurer les jours hors service et montrer l’impact sur l’inventaire vendable.
65. **Export local des rapports** — proposer PDF, CSV et XLSX enregistrés localement, avec permissions adaptées.
66. **Modèles comptables imprimables** — fournir caisse, paiements, taxes et registres de fin de journée, de mois et d’année.
67. **Filtres mémorisés par utilisateur** — conserver ses filtres de date, étage, chambre, mode de paiement et origine, sans ajouter de longues pages.
68. **Recherche du journal d’audit** — filtrer par utilisateur, date, réservation et type de changement; limiter l’export aux personnes autorisées.
69. **Écran de santé locale** — résumer état de la base, hub, Wi‑Fi, synchronisations en attente et dernière sauvegarde.
70. **Assistant de première installation unique** — régler hôtel, chambres, taxes, tarifs, imprimantes et rôles une seule fois; ne pas recréer le profil ensuite.
71. **Guide intégré par tâche** — donner des étapes courtes en français pour réservation, arrivée, paiement, impression et clôture.
72. **Mode de formation séparé** — utiliser un hôtel fictif et de faux paiements sans toucher aux données réelles.
73. **Parcours d’apprentissage par rôle** — liste des gestes à maîtriser pour réception, gérant, comptable, restaurant et ménage.
74. **Diagnostic local partageable** — permettre d’exporter les journaux d’erreur pour l’assistance en masquant les noms et informations clients par défaut.
75. **Mise à jour contrôlée** — afficher les changements, vérifier la sauvegarde, tester les parcours critiques et garder une possibilité de retour compatible avec Windows 7–11 et Electron 22.3.27.

## P3 — Additionnel : distribution, modules et différenciation (76–100)

76. **Connecteur facultatif vers un premier canal en ligne** — choisir un seul partenaire éprouvé avant d’envisager plusieurs canaux.
77. **Échange limité aux données nécessaires** — envoyer seulement tarifs, disponibilités et règles de vente; ne pas déplacer toute la base clients vers un service distant.
78. **Réservations en ligne vers le hub local** — intégrer les nouvelles réservations au poste de référence; garder Internet comme dépendance des ventes en ligne seulement.
79. **File de synchronisation OTA visible** — afficher les éléments en attente, envoyés ou en erreur et permettre une nouvelle tentative contrôlée.
80. **Anti-doublon pour les messages externes** — reconnaître la référence du partenaire pour ne pas répéter une réservation, annulation ou modification.
81. **Correspondance des tarifs et chambres** — relier type de chambre, plan tarifaire, taxes, dépôt et conditions d’annulation de chaque canal.
82. **Alerte de disponibilité périmée** — prévenir si le dernier envoi date trop longtemps; ne pas prétendre que la disponibilité en ligne est instantanée pendant une panne.
83. **Moteur de réservation directe facultatif** — offrir un lien de réservation en ligne par un partenaire tout en gardant le hub comme source de vérité de l’hôtel.
84. **Modifications et annulations externes traçables** — recevoir les changements d’une agence, les afficher à la réception et conserver leur historique.
85. **Rapport de rapprochement des canaux** — comparer les réservations externes avec HELYS et lister les erreurs à résoudre manuellement.
86. **Comptes d’entreprises** — enregistrer tarifs négociés, interlocuteur, conditions et facturation directe avec autorisations spécifiques.
87. **Règles de dépôt et d’annulation** — proposer des règles configurables par tarif ou saison, affichées avant confirmation.
88. **Forfaits hôteliers détaillés** — composer chambre + petit-déjeuner ou autre prestation avec lignes claires sur le folio.
89. **Catalogue des frais supplémentaires** — ajouter petit-déjeuner, minibar, linge, transport ou lit supplémentaire avec quantité, prix et auteur.
90. **Transfert restaurant-vers-chambre contrôlé** — autoriser la validation, garder la caisse restaurant distincte et tracer qui a ajouté la consommation au séjour.
91. **Connexion locale à une caisse restaurant** — si l’établissement en a besoin, relier les ventes par le réseau local sans fusionner les comptes de caisse.
92. **Connexion TPE facultative** — uniquement si le fournisseur permet une liaison locale fiable; confirmer le résultat du terminal avant de créer le paiement dans HELYS.
93. **Calendrier de tarifs saisonniers manuel** — préparer périodes, week-ends, fêtes et événements, avec validation par le gérant; aucune décision automatique par IA.
94. **Fidélité locale facultative** — reconnaître les clients réguliers avec leur accord, en gardant les données dans la base locale.
95. **Suivi des plaintes et incidents** — enregistrer problème, service responsable, action et résolution, avec accès limité selon le rôle.
96. **Registre des objets trouvés** — noter chambre, date, description, lieu de stockage et remise au client sans exposer inutilement ses données.
97. **Gestion de plusieurs hôtels sur réseau local** — seulement si des clients le demandent, avec bases et droits séparés; pas de centralisation cloud imposée.
98. **API locale documentée** — ouvrir plus tard des échanges contrôlés sur le réseau de l’hôtel pour les intégrations utiles et autorisées.
99. **Import guidé depuis tableur ou ancien PMS** — prévisualiser les chambres, réservations, clients et soldes avant import; signaler doublons et erreurs.
100. **Interface mobile sur le Wi‑Fi de l’hôtel** — proposer aux équipes ménage/maintenance les statuts et tâches sur téléphone ou tablette, sans dépendre d’Internet.

---

## Ordre de travail conseillé

- **Étape 1 — P0 :** mesurer quatre résultats : aucune réservation perdue, aucun doublon silencieux, aucun paiement fantôme et restauration de sauvegarde réussie.
- **Étape 2 — P1 :** choisir les améliorations avec le personnel de réception et vérifier les règles de chambres, taxes, reçus, formulaires et notifications déjà convenues.
- **Étape 3 — P2 :** prioriser selon les besoins du propriétaire, du comptable et des équipes; privilégier rapports exacts et formation courte plutôt que des écrans supplémentaires.
- **Étape 4 — P3 :** n’ajouter ces options qu’à la demande d’hôtels pilotes, en gardant les connecteurs facultatifs et les données de séjour sur le hub local.

Cette liste est une feuille de route à étudier, pas une demande de développement immédiate. **Aucune modification du code HELYS n’a été faite pour la rédiger.**
