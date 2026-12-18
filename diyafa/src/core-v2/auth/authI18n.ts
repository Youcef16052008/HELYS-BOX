import type { AuthLang } from './authUtils';
import { AUTH_I18N_AR } from './authI18nAr';

export interface AuthDictionary {
  headline: string;
  subline: string;
  p0Title: string;
  p0Sum: string;
  p1Title: string;
  p1Sum: string;
  p2Title: string;
  p2Sum: string;
  p3Title: string;
  p3Sum: string;
  detailsBtn: string;
  tabLogin: string;
  tabRegister: string;
  tabPin: string;
  lblEmail: string;
  phEmail: string;
  lblPwd: string;
  phPwd: string;
  lblForgot: string;
  lblRemember: string;
  btnLogin: string;
  recoveryNote: string;
  btnRecovery: string;
  backToLogin: string;
  lblHotelName: string;
  phHotelName: string;
  lblStructure: string;
  modeSingle: string;
  modeMulti: string;
  lblWorkEmail: string;
  phWorkEmail: string;
  phNewPwd: string;
  btnRegister: string;
  lblOperator: string;
  opMorning: string;
  opNight: string;
  opManager: string;
  pinClear: string;
  btnPin: string;
  trustFooter: string;
  verifiedPill: string;
  drawerPrev: string;
  drawerNext: string;
  guaranteeLabel: string;
  verifying: string;
  verified: string;
  toastLogin: string;
  toastRegister: string;
  toastPin: string;
  toastPinShort: string;
  toastRecovery: string;
  errMissingId: string;
  errMissingPwd: string;
  errInvalidHotel: string;
  errInvalidEmail: string;
  errWeakPwd: string;
  ariaScenes: string;
  ariaLang: string;
  ariaTheme: string;
  ariaTogglePwd: string;
  ariaCloseDrawer: string;
  ariaPinDots: string;
  ariaPinBack: string;
  strengthLabels: readonly [string, string, string, string, string];
}

export const AUTH_I18N: Record<AuthLang, AuthDictionary> = {
  ar: AUTH_I18N_AR,
  fr: {
    headline: "L'infrastructure hôtelière conçue pour durer.",
    subline: "Sécurité native, intégrité financière et continuité d'exploitation.",
    p0Title: 'Confidentialité & Isolation',
    p0Sum: 'Cloisonnement strict et souveraineté des données.',
    p1Title: 'Intégrité Financière',
    p1Sum: 'Journal comptable immuable et traçabilité complète.',
    p2Title: 'Continuité Hors-Ligne',
    p2Sum: 'Exploitation ininterrompue même sans connexion.',
    p3Title: "Sécurité & Contrôle d'Accès",
    p3Sum: "Rôles cloisonnés, PIN opérateur et pistes d'audit.",
    detailsBtn: 'Détails →',
    tabLogin: 'Connexion',
    tabRegister: 'Nouvel hôtel',
    tabPin: 'PIN Poste',
    lblEmail: 'Email ou identifiant',
    phEmail: 'nom@hotel.com',
    lblPwd: 'Mot de passe',
    phPwd: '••••••••••',
    lblForgot: 'Mot de passe oublié ?',
    lblRemember: 'Se souvenir de ce poste',
    btnLogin: 'Se connecter',
    recoveryNote: 'Saisissez votre adresse professionnelle pour recevoir un lien de réinitialisation sécurisé.',
    btnRecovery: 'Envoyer le lien sécurisé',
    backToLogin: '← Retour à la connexion',
    lblHotelName: "Nom de l'hôtel ou du groupe",
    phHotelName: 'Hôtel El Mansour',
    lblStructure: 'Structure',
    modeSingle: 'Mono-hôtel',
    modeMulti: 'Multi-hôtels',
    lblWorkEmail: 'Email professionnel',
    phWorkEmail: 'direction@hotel.com',
    phNewPwd: '10 caractères minimum',
    btnRegister: 'Configurer mon établissement',
    lblOperator: 'Opérateur de poste',
    opMorning: 'Réception Matin',
    opNight: 'Veilleur de Nuit',
    opManager: 'Direction',
    pinClear: 'Effacer',
    btnPin: 'Ouvrir la session poste',
    trustFooter: 'TLS 1.3 · Sessions isolées · Audit actif',
    verifiedPill: 'Architecture vérifiée',
    drawerPrev: '← Précédent',
    drawerNext: 'Suivant →',
    guaranteeLabel: 'Garantie technique',
    verifying: 'Vérification...',
    verified: 'Accès autorisé',
    toastLogin: 'Session authentifiée · Ouverture de votre espace HELYS.',
    toastRegister: "Établissement initialisé · Lancement de l'onboarding.",
    toastPin: 'PIN validé · Session de poste ouverte.',
    toastPinShort: 'Saisissez les 4 chiffres de votre code PIN.',
    toastRecovery: 'Lien de réinitialisation émis pour votre adresse vérifiée.',
    errMissingId: 'Veuillez saisir votre email ou identifiant.',
    errMissingPwd: 'Veuillez saisir votre mot de passe.',
    errInvalidHotel: "Le nom de l'établissement doit contenir au moins 2 caractères.",
    errInvalidEmail: 'Veuillez saisir une adresse email professionnelle valide.',
    errWeakPwd: 'Le mot de passe doit contenir au moins 10 caractères.',
    ariaScenes: 'Vue panoramique',
    ariaLang: 'Langue',
    ariaTheme: 'Basculer thème Sombre et Clair',
    ariaTogglePwd: 'Afficher ou masquer le mot de passe',
    ariaCloseDrawer: 'Fermer le panneau de détails',
    ariaPinDots: 'Code PIN à 4 chiffres',
    ariaPinBack: 'Effacer le dernier chiffre',
    strengthLabels: ['', 'Faible', 'Moyen', 'Robuste', 'Optimal'],
  },
  en: {
    headline: 'Hospitality infrastructure built to endure.',
    subline: 'Native security, financial integrity, and operational continuity.',
    p0Title: 'Privacy & Isolation',
    p0Sum: 'Strict tenant isolation and full data sovereignty.',
    p1Title: 'Financial Integrity',
    p1Sum: 'Immutable ledger and complete transaction traceability.',
    p2Title: 'Offline Continuity',
    p2Sum: 'Uninterrupted front desk even without internet.',
    p3Title: 'Security & Access Control',
    p3Sum: 'Isolated roles, operator PIN, and audit trails.',
    detailsBtn: 'Details →',
    tabLogin: 'Sign In',
    tabRegister: 'New Hotel',
    tabPin: 'Desk PIN',
    lblEmail: 'Email or Identifier',
    phEmail: 'name@hotel.com',
    lblPwd: 'Password',
    phPwd: '••••••••••',
    lblForgot: 'Forgot password?',
    lblRemember: 'Remember this device',
    btnLogin: 'Sign In',
    recoveryNote: 'Enter your work email to receive a secure password reset link.',
    btnRecovery: 'Send secure link',
    backToLogin: '← Back to sign in',
    lblHotelName: 'Hotel or group name',
    phHotelName: 'Grand Horizon Hotel',
    lblStructure: 'Structure',
    modeSingle: 'Single hotel',
    modeMulti: 'Multi-property',
    lblWorkEmail: 'Work email',
    phWorkEmail: 'director@hotel.com',
    phNewPwd: 'Minimum 10 characters',
    btnRegister: 'Configure my property',
    lblOperator: 'Desk operator',
    opMorning: 'Morning Reception',
    opNight: 'Night Auditor',
    opManager: 'Management',
    pinClear: 'Clear',
    btnPin: 'Open Desk Session',
    trustFooter: 'TLS 1.3 · Isolated sessions · Audit active',
    verifiedPill: 'Verified Architecture',
    drawerPrev: '← Previous',
    drawerNext: 'Next →',
    guaranteeLabel: 'Technical guarantee',
    verifying: 'Verifying...',
    verified: 'Access granted',
    toastLogin: 'Session authenticated · Launching HELYS workspace.',
    toastRegister: 'Property initialized · Starting onboarding.',
    toastPin: 'Desk PIN verified · Shift session active.',
    toastPinShort: 'Please enter all 4 digits of your PIN.',
    toastRecovery: 'Recovery link dispatched for your verified address.',
    errMissingId: 'Please enter your email or identifier.',
    errMissingPwd: 'Please enter your password.',
    errInvalidHotel: 'Property name must be at least 2 characters.',
    errInvalidEmail: 'Please enter a valid work email address.',
    errWeakPwd: 'Password must contain at least 10 characters.',
    ariaScenes: 'Panoramic view',
    ariaLang: 'Language',
    ariaTheme: 'Toggle Dark and Light theme',
    ariaTogglePwd: 'Toggle password visibility',
    ariaCloseDrawer: 'Close details panel',
    ariaPinDots: '4-digit PIN code',
    ariaPinBack: 'Delete last digit',
    strengthLabels: ['', 'Weak', 'Fair', 'Strong', 'Optimal'],
  },
};

export interface PillarSpecItem {
  readonly h: string;
  readonly p: string;
}

export interface ArchitecturePillar {
  readonly slot: 'panel-privacy' | 'panel-financial' | 'panel-offline' | 'panel-security';
  readonly titleKey: 'p0Title' | 'p1Title' | 'p2Title' | 'p3Title';
  readonly sumKey: 'p0Sum' | 'p1Sum' | 'p2Sum' | 'p3Sum';
  readonly fr: {
    readonly specs: readonly [PillarSpecItem, PillarSpecItem, PillarSpecItem];
    readonly guarantee: string;
  };
  readonly en: {
    readonly specs: readonly [PillarSpecItem, PillarSpecItem, PillarSpecItem];
    readonly guarantee: string;
  };
}

/**
 * 4 panneaux hydratés à partir des capacités réelles implémentées dans la base de code HELYS.
 */
export const ARCHITECTURE_PILLARS: readonly ArchitecturePillar[] = [
  {
    slot: 'panel-privacy',
    titleKey: 'p0Title',
    sumKey: 'p0Sum',
    fr: {
      specs: [
        {
          h: 'Isolation par établissement',
          p: 'Chaque hôtel ou groupe dispose de son espace dédié et étanche, sans croisement de profils clients, réservations ni folios.',
        },
        {
          h: 'Sauvegardes chiffrées en local',
          p: 'Les sauvegardes d’exploitation sont chiffrées en AES-256-GCM avec clé de récupération imprimable conservée dans votre établissement.',
        },
        {
          h: 'Souveraineté & export complet',
          p: 'Vos registres restent stockés sous votre contrôle direct avec export structuré des factures et journaux disponible à tout moment.',
        },
      ],
      guarantee: 'Zéro partage tiers · Cloisonnement natif par établissement.',
    },
    en: {
      specs: [
        {
          h: 'Per-property isolation',
          p: 'Every hotel or group operates inside its own sealed workspace, with zero mixing of guest profiles, bookings, or folios.',
        },
        {
          h: 'Encrypted local backups',
          p: 'Operational backups are protected with AES-256-GCM encryption and a printable recovery key held solely by your property.',
        },
        {
          h: 'Full ownership & exports',
          p: 'Records remain under your direct control with structured invoice and ledger exports ready whenever you need them.',
        },
      ],
      guarantee: 'Zero third-party sharing · Native per-property isolation.',
    },
  },
  {
    slot: 'panel-financial',
    titleKey: 'p1Title',
    sumKey: 'p1Sum',
    fr: {
      specs: [
        {
          h: 'Grand livre immuable en ajout seul',
          p: 'Aucune écriture comptable ne peut être modifiée ni supprimée : toute correction génère une contre-écriture motivée liée à l’origine.',
        },
        {
          h: 'Scellement SHA-256 chaîné',
          p: 'Chaque ligne de folio et chaque clôture sont liées cryptographiquement à la précédente avec contrôle d’intégrité vérifiable en un clic.',
        },
        {
          h: 'Night Audit atomique',
          p: 'Contrôle des caisses ouvertes, passage automatique des nuitées et verrouillage définitif de la date comptable avant bascule.',
        },
      ],
      guarantee: 'Calculs en centimes entiers · Chaîne SHA-256 vérifiable.',
    },
    en: {
      specs: [
        {
          h: 'Append-only immutable ledger',
          p: 'No posted entry can ever be edited or deleted: every adjustment records a linked, reasoned counter-entry.',
        },
        {
          h: 'Chained SHA-256 sealing',
          p: 'Each folio line and closure is cryptographically chained to the previous entry with one-click integrity verification.',
        },
        {
          h: 'Atomic Night Audit',
          p: 'Verifies open cashier shifts, posts room revenue, and permanently seals the business date before rolling forward.',
        },
      ],
      guarantee: 'Integer minor-unit math · Verifiable SHA-256 hash chain.',
    },
  },
  {
    slot: 'panel-offline',
    titleKey: 'p2Title',
    sumKey: 'p2Sum',
    fr: {
      specs: [
        {
          h: 'Exploitation autonome hors-ligne',
          p: 'Arrivées, attributions de chambres, caisse, factures PDF et lecture de pièces fonctionnent sans dépendre d’Internet.',
        },
        {
          h: 'File de synchronisation idempotente',
          p: 'Chaque opération réalisée hors-ligne reçoit un identifiant unique empêchant tout doublon lors du retour réseau.',
        },
        {
          h: 'Stockage local résilient',
          p: 'Base locale persistante avec journalisation continue et reprises instantanées sur poste après coupure électrique ou réseau.',
        },
      ],
      guarantee: 'Zéro arrêt comptoir · Reprise sans doublon après coupure.',
    },
    en: {
      specs: [
        {
          h: 'Autonomous offline front desk',
          p: 'Check-ins, room assignments, cashiering, PDF invoicing, and document scanning run reliably without internet access.',
        },
        {
          h: 'Idempotent sync queue',
          p: 'Every offline action carries a unique event identifier to prevent duplicate postings once connectivity returns.',
        },
        {
          h: 'Resilient local persistence',
          p: 'Write-ahead local storage ensures immediate workstation recovery after network drops or power interruptions.',
        },
      ],
      guarantee: 'Zero front-desk downtime · Duplicate-free reconnection.',
    },
  },
  {
    slot: 'panel-security',
    titleKey: 'p3Title',
    sumKey: 'p3Sum',
    fr: {
      specs: [
        {
          h: 'Rôles métier cloisonnés',
          p: 'Direction, Réception, Étages et Contrôleur n’accèdent qu’à leur périmètre : chiffre d’affaires et marges restent masqués hors direction.',
        },
        {
          h: 'Clôture aveugle & PIN direction',
          p: 'Comptage de caisse sans affichage du montant attendu et contrôle par PIN direction chiffré sur les remises ou sorties sensibles.',
        },
        {
          h: "Journal d'audit horodaté",
          p: 'Traçabilité nominative complète de chaque connexion, bascule PIN, remise, annulation, facture émise ou changement de chambre.',
        },
      ],
      guarantee: 'Sessions nominatives signées · Alertes direction immédiates.',
    },
    en: {
      specs: [
        {
          h: 'Isolated operational roles',
          p: 'Management, Front Desk, Housekeeping, and Auditors see only their scope: global revenue and margins stay hidden.',
        },
        {
          h: 'Blind closing & manager PIN',
          p: 'Cashier drops run without revealing expected totals, with encrypted manager PIN checks on overrides and cashouts.',
        },
        {
          h: 'Timestamped audit log',
          p: 'Named traceability across every sign-in, PIN shift switch, discount, void, issued invoice, and room move.',
        },
      ],
      guarantee: 'Signed named sessions · Instant management alerts.',
    },
  },
];

export const PANORAMIC_SCENES = [
  { id: '01', url: './assets/auth/hotel-01.jpg' },
  { id: '02', url: './assets/auth/hotel-02.jpg' },
  { id: '03', url: './assets/auth/hotel-03.jpg' },
] as const;
