import type { LayoutId, LocaleId } from './preferences';
import { CHROME_I18N_AR } from './chromeI18nAr';

export interface LayoutMetaCopy {
  readonly name: string;
  readonly tag: string;
  readonly desc: string;
}

export interface ChromeDictionary {
  readonly groupOps: string;
  readonly groupSystem: string;
  readonly nav: {
    readonly dashboard: string;
    readonly frontdesk: string;
    readonly reservations: string;
    readonly folio: string;
    readonly housekeeping: string;
    readonly nightaudit: string;
    readonly reports: string;
    readonly settings: string;
  };
  readonly roles: {
    readonly ADMIN: string;
    readonly MANAGER: string;
    readonly RECEPTION: string;
    readonly HOUSEKEEPING: string;
    readonly AUDITOR: string;
  };
  readonly topbar: {
    readonly businessDateLabel: string;
    readonly businessDateShort: string;
    readonly searchPlaceholder: string;
    readonly searchAria: string;
    readonly groupHotelsTitle: string;
    readonly multiHotelTag: string;
    readonly onlineLabel: string;
    readonly offlineLabel: string;
    readonly cashierOpen: string;
    readonly cashierClosed: string;
    readonly statusPopoverTitle: string;
    readonly statusNetworkLabel: string;
    readonly statusCashierLabel: string;
    readonly statusSyncLabel: string;
    readonly statusSyncReady: string;
    readonly menuAppearance: string;
    readonly menuLogout: string;
    readonly collapseSidebar: string;
    readonly expandSidebar: string;
    readonly openMobileMenu: string;
    readonly closeMobileMenu: string;
    readonly shortcutHint: string;
    readonly deskShortcutsHelp: string;
  };
  readonly palette: {
    readonly placeholder: string;
    readonly empty: string;
    readonly sectionNav: string;
    readonly sectionRooms: string;
    readonly sectionGuests: string;
    readonly sectionActions: string;
    readonly tagNav: string;
    readonly tagRoom: string;
    readonly tagGuest: string;
    readonly tagAction: string;
    readonly actionOpenAppearance: string;
    readonly actionSwitchTheme: string;
    readonly hintNav: string;
  };
  readonly settings: {
    readonly title: string;
    readonly subtitle: string;
    readonly navAppearance: string;
    readonly layoutHeading: string;
    readonly layoutDesc: string;
    readonly themeHeading: string;
    readonly themeDesc: string;
    readonly themeDark: string;
    readonly themeLight: string;
    readonly themeSystem: string;
    readonly paletteHeading: string;
    readonly paletteDesc: string;
    readonly localeHeading: string;
    readonly localeDesc: string;
    readonly textSizeHeading: string;
    readonly textSizeDesc: string;
    readonly textStandard: string;
    readonly textComfort: string;
    readonly textLarge: string;
    readonly densityHeading: string;
    readonly densityDesc: string;
    readonly densityStandard: string;
    readonly densityCompact: string;
    readonly orgHeading: string;
    readonly orgDesc: string;
    readonly orgSingle: string;
    readonly orgMulti: string;
    readonly savedToast: string;
    readonly savingLabel: string;
    readonly layouts: Record<LayoutId, LayoutMetaCopy>;
  };
  readonly common: {
    readonly close: string;
    readonly loadingWorkspace: string;
    readonly syncingServer: string;
    readonly hotelSwitched: string;
  };
}

export const CHROME_I18N: Record<LocaleId, ChromeDictionary> = {
  fr: {
    groupOps: 'Opérations',
    groupSystem: 'Système',
    nav: {
      dashboard: 'Tableau de bord',
      frontdesk: 'Front Desk',
      reservations: 'Réservations',
      folio: 'Folios & Caisse',
      housekeeping: 'Housekeeping',
      nightaudit: 'Night Audit',
      reports: 'Rapports Direction',
      settings: 'Paramètres',
    },
    roles: {
      ADMIN: 'Administrateur',
      MANAGER: 'Direction',
      RECEPTION: 'Réception',
      HOUSEKEEPING: 'Étages',
      AUDITOR: 'Auditeur',
    },
    topbar: {
      businessDateLabel: 'Date comptable',
      businessDateShort: 'Journée',
      searchPlaceholder: 'Rechercher...',
      searchAria: 'Ouvrir la recherche rapide (Ctrl+K)',
      groupHotelsTitle: 'Établissements du groupe',
      multiHotelTag: 'Multi-hôtels',
      onlineLabel: 'En ligne',
      offlineLabel: 'Hors-ligne',
      cashierOpen: 'Caisse ouverte',
      cashierClosed: 'Caisse fermée',
      statusPopoverTitle: 'État opérationnel du poste',
      statusNetworkLabel: 'Réseau & synchronisation',
      statusCashierLabel: 'Session de caisse',
      statusSyncLabel: 'File locale SQLite',
      statusSyncReady: 'Prête · 0 en attente',
      menuAppearance: 'Apparence & Accessibilité',
      menuLogout: 'Déconnexion',
      collapseSidebar: 'Réduire la barre latérale',
      expandSidebar: 'Déployer la barre latérale',
      openMobileMenu: 'Ouvrir le menu de navigation',
      closeMobileMenu: 'Fermer le menu de navigation',
      shortcutHint: 'Ctrl+K',
      deskShortcutsHelp: 'Raccourcis Alt+1..7 · Ctrl+K',
    },
    palette: {
      placeholder: 'Rechercher un module, une chambre (101, 204) ou un client...',
      empty: 'Aucun résultat correspondant.',
      sectionNav: 'Navigation',
      sectionRooms: 'Chambres',
      sectionGuests: 'Clients & Sociétés',
      sectionActions: 'Actions rapides',
      tagNav: 'Module',
      tagRoom: 'Chambre',
      tagGuest: 'Client',
      tagAction: 'Action',
      actionOpenAppearance: 'Paramètres → Apparence & Accessibilité',
      actionSwitchTheme: 'Basculer entre thème Sombre et Clair',
      hintNav: '↑↓ Naviguer · ↵ Ouvrir · Échap Fermer',
    },
    settings: {
      title: 'Paramètres',
      subtitle: 'Apparence, langue et accessibilité synchronisées sur votre profil utilisateur.',
      navAppearance: 'Apparence & Accessibilité',
      layoutHeading: "Disposition de l'interface",
      layoutDesc: 'Choisissez la structure qui correspond le mieux à votre poste de travail.',
      themeHeading: 'Thème visuel',
      themeDesc: 'Harmonisé sur toutes les dispositions, tableaux et fenêtres.',
      themeDark: 'Sombre',
      themeLight: 'Clair',
      themeSystem: 'Système',
      paletteHeading: 'Palette de marque',
      paletteDesc: 'Personnalise les surfaces et accents sans altérer les couleurs de statuts comptoir.',
      localeHeading: 'Langue & Direction',
      localeDesc: "Bascule instantanément l'interface en Français, Arabe (RTL) ou Anglais.",
      textSizeHeading: 'Taille du texte',
      textSizeDesc: 'Adapte la lisibilité globale pour les écrans de réception.',
      textStandard: 'Standard (14px)',
      textComfort: 'Confort (15px)',
      textLarge: 'Grand (16px)',
      densityHeading: "Densité d'affichage",
      densityDesc: 'Ajuste les marges internes des tableaux et cartes opérationnelles.',
      densityStandard: 'Standard',
      densityCompact: 'Compacte',
      orgHeading: "Structure de l'organisation",
      orgDesc: "Le sélecteur d'hôtel n'apparaît dans la barre supérieure qu'en mode Multi-hôtels.",
      orgSingle: 'Mono-hôtel',
      orgMulti: 'Multi-hôtels',
      savedToast: 'Préférences enregistrées pour votre profil.',
      savingLabel: 'Enregistrement...',
      layouts: {
        classic: {
          name: 'Classique HELYS',
          tag: 'Défaut',
          desc: 'Barre latérale fixe et entête épuré historique.',
        },
        'obsidian-rail': {
          name: 'Obsidian Rail',
          tag: '01 · Rétractable',
          desc: 'Rail vertical pliable (236px / 68px) et barre 52px.',
        },
        'executive-topnav': {
          name: 'Executive Top-Nav',
          tag: '02 · Pleine largeur',
          desc: 'Zéro sidebar, barre horizontale 56px à 100 % de largeur.',
        },
        'floating-dock': {
          name: 'Floating Dock',
          tag: '03 · Dock icônes',
          desc: 'Rail fin 68px à infobulles et espace flottant arrondi.',
        },
        'reception-pro': {
          name: 'Reception Desk Pro',
          tag: '05 · Raccourcis',
          desc: 'Badges clavier 1–7 et barre d’état fixe 30px en pied.',
        },
      },
    },
    common: {
      close: 'Fermer',
      loadingWorkspace: "Chargement de l'espace hôtelier...",
      syncingServer: 'Synchronisation avec le serveur hôtelier...',
      hotelSwitched: 'Établissement actif :',
    },
  },
  en: {
    groupOps: 'Operations',
    groupSystem: 'System',
    nav: {
      dashboard: 'Dashboard',
      frontdesk: 'Front Desk',
      reservations: 'Reservations',
      folio: 'Folios & Cashier',
      housekeeping: 'Housekeeping',
      nightaudit: 'Night Audit',
      reports: 'Executive Reports',
      settings: 'Settings',
    },
    roles: {
      ADMIN: 'Administrator',
      MANAGER: 'Management',
      RECEPTION: 'Front Desk',
      HOUSEKEEPING: 'Housekeeping',
      AUDITOR: 'Auditor',
    },
    topbar: {
      businessDateLabel: 'Business Date',
      businessDateShort: 'Date',
      searchPlaceholder: 'Search...',
      searchAria: 'Open quick search (Ctrl+K)',
      groupHotelsTitle: 'Group Properties',
      multiHotelTag: 'Multi-property',
      onlineLabel: 'Online',
      offlineLabel: 'Offline',
      cashierOpen: 'Cashier open',
      cashierClosed: 'Cashier closed',
      statusPopoverTitle: 'Workstation Status',
      statusNetworkLabel: 'Network & sync',
      statusCashierLabel: 'Cashier shift',
      statusSyncLabel: 'Local SQLite queue',
      statusSyncReady: 'Ready · 0 pending',
      menuAppearance: 'Appearance & Accessibility',
      menuLogout: 'Sign out',
      collapseSidebar: 'Collapse sidebar',
      expandSidebar: 'Expand sidebar',
      openMobileMenu: 'Open navigation menu',
      closeMobileMenu: 'Close navigation menu',
      shortcutHint: 'Ctrl+K',
      deskShortcutsHelp: 'Shortcuts Alt+1..7 · Ctrl+K',
    },
    palette: {
      placeholder: 'Search a module, room (101, 204), or guest...',
      empty: 'No matching results.',
      sectionNav: 'Navigation',
      sectionRooms: 'Rooms',
      sectionGuests: 'Guests & Companies',
      sectionActions: 'Quick actions',
      tagNav: 'Module',
      tagRoom: 'Room',
      tagGuest: 'Guest',
      tagAction: 'Action',
      actionOpenAppearance: 'Settings → Appearance & Accessibility',
      actionSwitchTheme: 'Toggle Dark / Light theme',
      hintNav: '↑↓ Navigate · ↵ Open · Esc Close',
    },
    settings: {
      title: 'Settings',
      subtitle: 'Appearance, language, and accessibility synced to your user account.',
      navAppearance: 'Appearance & Accessibility',
      layoutHeading: 'Interface Layout',
      layoutDesc: 'Choose the workspace chrome tailored to your role and screen.',
      themeHeading: 'Visual Theme',
      themeDesc: 'Applied uniformly across all layouts, tables, modals, and search.',
      themeDark: 'Dark',
      themeLight: 'Light',
      themeSystem: 'System',
      paletteHeading: 'Brand Palette',
      paletteDesc: 'Customizes surfaces and brand accents while locking operational status colors.',
      localeHeading: 'Language & Direction',
      localeDesc: 'Instant switch across French, Arabic (full RTL), and English.',
      textSizeHeading: 'Text Size',
      textSizeDesc: 'Scales base typography for comfortable front-desk readability.',
      textStandard: 'Standard (14px)',
      textComfort: 'Comfort (15px)',
      textLarge: 'Large (16px)',
      densityHeading: 'Display Density',
      densityDesc: 'Controls padding inside tables and operational cards.',
      densityStandard: 'Standard',
      densityCompact: 'Compact',
      orgHeading: 'Organization Mode',
      orgDesc: 'The property selector only appears in the topbar in Multi-property mode.',
      orgSingle: 'Single hotel',
      orgMulti: 'Multi-hotel',
      savedToast: 'Preferences saved for your profile.',
      savingLabel: 'Saving...',
      layouts: {
        classic: {
          name: 'Classic HELYS',
          tag: 'Default',
          desc: 'Clean fixed sidebar and refined operational topbar.',
        },
        'obsidian-rail': {
          name: 'Obsidian Rail',
          tag: '01 · Collapsible',
          desc: 'Collapsible rail (236px / 68px) with 52px topbar.',
        },
        'executive-topnav': {
          name: 'Executive Top-Nav',
          tag: '02 · Full Width',
          desc: 'Zero sidebar, single 56px top bar for 100% content width.',
        },
        'floating-dock': {
          name: 'Floating Dock',
          tag: '03 · Icon Dock',
          desc: '68px icon rail with tooltips and rounded floating canvas.',
        },
        'reception-pro': {
          name: 'Reception Desk Pro',
          tag: '05 · Shortcuts',
          desc: '1–7 key badges and fixed 30px operational footer bar.',
        },
      },
    },
    common: {
      close: 'Close',
      loadingWorkspace: 'Loading hotel workspace...',
      syncingServer: 'Synchronizing with hotel server...',
      hotelSwitched: 'Active property:',
    },
  },
  ar: CHROME_I18N_AR,
};
