/**
 * Couche État & Accès aux Données (Reactive Store)
 * -------------------------------------------------------------------
 * Séparation stricte entre logique métier, persistance (Firestore / localStorage)
 * et rendu DOM (js/ui.js).
 *
 * Schéma JSON strictement respecté :
 * {
 *   "activeClassId": "string",
 *   "classes": [
 *     {
 *       "id": "string",
 *       "name": "string",
 *       "students": [
 *         {
 *           "id": "string",
 *           "name": "string",
 *           "participation": 0,
 *           "implication": 0,
 *           "comportement": 0,
 *           "note": "string"
 *         }
 *       ],
 *       "sessions": [
 *         {
 *           "id": "string",
 *           "date": "YYYY-MM-DD",
 *           "chapter": "string",
 *           "stop": "string",
 *           "homework": "string"
 *         }
 *       ]
 *     }
 *   ]
 * }
 */

(() => {
  'use strict';

  const LOCAL_STORAGE_KEY = 'suivi_enseignant_local_data_v1';
  const LOCAL_MODE_FLAG_KEY = 'suivi_enseignant_local_mode_active';
  const GITHUB_CACHE_KEY = 'suivi_enseignant_github_cache_v1';
  const WRITE_DEBOUNCE_MS = 1400;
  const STRUCTURAL_DEBOUNCE_MS = 450;

  const CRITERIA_KEYS = ['participation', 'implication', 'comportement'];
  const VALID_TERMS = ['T1', 'T2', 'T3'];

  function sanitizeTerm(val) {
    const str = String(val || '').trim().toUpperCase();
    return VALID_TERMS.includes(str) ? str : 'T1';
  }

  function createEmptyCriterionCounts() {
    return { c1: 0, c2: 0, c3: 0 };
  }

  function sanitizeCriterionCounts(raw) {
    if (!raw || typeof raw !== 'object') return createEmptyCriterionCounts();
    return {
      c1: Math.max(0, Math.floor(Number(raw.c1) || 0)),
      c2: Math.max(0, Math.floor(Number(raw.c2) || 0)),
      c3: Math.max(0, Math.floor(Number(raw.c3) || 0))
    };
  }

  function sanitizeTermStats(rawStats) {
    if (!rawStats || typeof rawStats !== 'object') return null;
    const cleaned = {};
    let hasAny = false;

    for (const term of VALID_TERMS) {
      const entry = rawStats[term];
      if (!entry || typeof entry !== 'object') continue;
      const p = sanitizeCriterionCounts(entry.participation);
      const imp = sanitizeCriterionCounts(entry.implication);
      const comp = sanitizeCriterionCounts(entry.comportement);
      const sessionsCount = Math.max(0, Math.floor(Number(entry.sessionsCount) || 0));
      const totalMarks = p.c1 + p.c2 + p.c3 + imp.c1 + imp.c2 + imp.c3 + comp.c1 + comp.c2 + comp.c3;
      if (sessionsCount > 0 || totalMarks > 0) {
        cleaned[term] = {
          participation: p,
          implication: imp,
          comportement: comp,
          sessionsCount: Math.max(sessionsCount, totalMarks > 0 ? 1 : 0)
        };
        hasAny = true;
      }
    }

    return hasAny ? cleaned : null;
  }

  /**
   * Calcule la synthèse trimestrielle d'un élève et la traduit directement vers les
   * niveaux attendus par l'application « Appréciations Collège • Pronote ».
   * @param {object} student
   * @param {'T1' | 'T2' | 'T3'} term
   * @param {boolean} [includeCurrentSession]
   */
  function computeStudentTermSummary(student, term = 'T1', includeCurrentSession = false) {
    const cleanTerm = sanitizeTerm(term);
    const saved = student?.termStats?.[cleanTerm];

    const counts = {
      participation: sanitizeCriterionCounts(saved?.participation),
      implication: sanitizeCriterionCounts(saved?.implication),
      comportement: sanitizeCriterionCounts(saved?.comportement)
    };
    let sessionsCount = Math.max(0, Math.floor(Number(saved?.sessionsCount) || 0));

    if (includeCurrentSession && student) {
      const p = sanitizeLevel(student.participation);
      const imp = sanitizeLevel(student.implication);
      const comp = sanitizeLevel(student.comportement);
      if (p > 0 || imp > 0 || comp > 0) {
        if (p > 0) counts.participation[`c${p}`] += 1;
        if (imp > 0) counts.implication[`c${imp}`] += 1;
        if (comp > 0) counts.comportement[`c${comp}`] += 1;
        sessionsCount += 1;
      }
    }

    const evaluateCriterion = (c, labels) => {
      const total = c.c1 + c.c2 + c.c3;
      if (total === 0) {
        return { total: 0, avg: null, label: '', code: '', level: 0, ...c };
      }
      const avg = (1 * c.c1 + 2 * c.c2 + 3 * c.c3) / total;
      const alertRatio = c.c1 / total;
      let level;
      if (avg <= 1.65 || alertRatio >= 0.4) {
        level = 1;
      } else if (avg <= 2.45) {
        level = 2;
      } else {
        level = 3;
      }
      return {
        total,
        avg: Math.round(avg * 100) / 100,
        level,
        label: labels[level].label,
        code: labels[level].code,
        ...c
      };
    };

    const bavardages = evaluateCriterion(counts.comportement, {
      1: { label: 'Trop', code: 'trop' },
      2: { label: 'Occasionnels', code: 'occasionnels' },
      3: { label: 'Aucun', code: 'aucun' }
    });

    const implication = evaluateCriterion(counts.implication, {
      1: { label: 'Trop peu', code: 'trop_peu' },
      2: { label: 'Correcte', code: 'correcte' },
      3: { label: 'Très bonne', code: 'tres_bonne' }
    });

    const participation = evaluateCriterion(counts.participation, {
      1: { label: 'Insuffisante', code: 'insuffisante' },
      2: { label: 'Moyenne', code: 'moyenne' },
      3: { label: 'Active', code: 'active' }
    });

    return {
      term: cleanTerm,
      sessionsCount,
      bavardages,
      implication,
      participation
    };
  }

  /**
   * Génère un identifiant unique stable compatible tous navigateurs (Desktop & iPadOS).
   * @param {string} prefix
   * @returns {string}
   */
  function generateId(prefix = 'id') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Retourne la date locale du jour au format YYYY-MM-DD.
 * @param {Date} [date]
 * @returns {string}
 */
function getTodayISO(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Retourne un horodatage complet adapté aux noms de fichiers de sauvegarde :
 * AAAA-MM-JJ_HHhMMmSS (ex. 2026-12-11_19h16m05).
 * @param {Date} [date]
 * @returns {string}
 */
function getTimestampForFilename(date = new Date()) {
  const datePart = getTodayISO(date);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${datePart}_${hh}h${mm}m${ss}`;
}

/**
 * Normalise le sexe élève ('F', 'M' ou '').
 * @param {unknown} val
 * @returns {'F' | 'M' | ''}
 */
function sanitizeSexe(val) {
  const str = String(val || '').trim().toUpperCase();
  if (str === 'F' || str.startsWith('FIL') || str.startsWith('FÉM') || str.startsWith('FEM')) return 'F';
  if (str === 'M' || str === 'G' || str === 'H' || str.startsWith('GAR') || str.startsWith('MAS')) return 'M';
  return '';
}

/**
 * Valide et normalise une valeur de critère (0, 1, 2 ou 3).
 * @param {unknown} val
 * @returns {0 | 1 | 2 | 3}
 */
function sanitizeLevel(val) {
  const num = Number(val);
  if (num === 1 || num === 2 || num === 3) return num;
  return 0;
}

/**
 * Valide et normalise une date YYYY-MM-DD.
 * @param {unknown} val
 * @returns {string}
 */
function sanitizeDate(val) {
  const str = String(val || '').trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(str) ? str : getTodayISO();
}

/**
 * Valide et normalise strictement un objet de données selon le schéma officiel.
 * Supprime toute propriété superflue pour garantir une compatibilité JSON 100 % exacte.
 * @param {unknown} raw
 * @returns {{ activeClassId: string, classes: Array<object> }}
 */
function validateAndNormalizeData(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.classes)) {
    throw new Error('Format JSON invalide : la propriété "classes" (tableau) est requise.');
  }

  const classes = raw.classes.map((cls, idx) => {
    if (!cls || typeof cls !== 'object') {
      throw new Error(`Format JSON invalide : la classe à l'index ${idx} est corrompue.`);
    }

    const students = Array.isArray(cls.students)
      ? cls.students
          .filter((s) => s && typeof s === 'object' && String(s.name || `${s.lastName || ''} ${s.firstName || ''}`).trim().length > 0)
          .map((s) => {
            const lastName = String(s.lastName ?? '').trim();
            const firstName = String(s.firstName ?? '').trim();
            const name = String(s.name || `${lastName} ${firstName}`).replace(/\s+/g, ' ').trim();
            const sexe = sanitizeSexe(s.sexe);
            const normalizedStudent = {
              id: String(s.id || generateId('stu')),
              name,
              participation: sanitizeLevel(s.participation),
              implication: sanitizeLevel(s.implication),
              comportement: sanitizeLevel(s.comportement),
              note: String(s.note ?? '').trim()
            };
            if (lastName) normalizedStudent.lastName = lastName;
            if (firstName) normalizedStudent.firstName = firstName;
            if (sexe) normalizedStudent.sexe = sexe;
            const termStats = sanitizeTermStats(s.termStats);
            if (termStats) normalizedStudent.termStats = termStats;
            return normalizedStudent;
          })
      : [];

    const sessions = Array.isArray(cls.sessions)
      ? cls.sessions
          .filter((sess) => sess && typeof sess === 'object')
          .map((sess) => ({
            id: String(sess.id || generateId('ses')),
            date: sanitizeDate(sess.date),
            chapter: String(sess.chapter ?? '').trim(),
            stop: String(sess.stop ?? '').trim(),
            homework: String(sess.homework ?? '').trim()
          }))
      : [];

    return {
      id: String(cls.id || generateId('cls')),
      name: String(cls.name || `Classe ${idx + 1}`).trim() || `Classe ${idx + 1}`,
      students,
      sessions
    };
  });

  const requestedActiveId = typeof raw.activeClassId === 'string' ? raw.activeClassId : '';
  const activeExists = classes.some((c) => c.id === requestedActiveId);
  const activeClassId = activeExists ? requestedActiveId : (classes[0]?.id || '');
  const activeTerm = sanitizeTerm(raw.activeTerm);

  return {
    activeClassId,
    activeTerm,
    classes
  };
}

/**
 * Construit un jeu de données de démonstration réaliste pour le mode local.
 * @returns {{ activeClassId: string, classes: Array<object> }}
 */
function createDemoData() {
  const today = new Date();
  const daysAgo = (n) => {
    const d = new Date(today);
    d.setDate(d.getDate() - n);
    return getTodayISO(d);
  };

  const class6AId = 'cls_demo_6a';
  const class5BId = 'cls_demo_5b';

  return {
    activeClassId: class6AId,
    classes: [
      {
        id: class6AId,
        name: '6e A',
        students: [
          { id: 'stu_6a_1', name: 'ALAMI Yasmine', lastName: 'ALAMI', firstName: 'Yasmine', sexe: 'F', participation: 3, implication: 3, comportement: 3, note: 'Excellente explication au tableau' },
          { id: 'stu_6a_2', name: 'BERNARD Lucas', lastName: 'BERNARD', firstName: 'Lucas', sexe: 'M', participation: 2, implication: 2, comportement: 1, note: 'Bavardages répétés près de la fenêtre' },
          { id: 'stu_6a_3', name: 'DUPONT Chloé', lastName: 'DUPONT', firstName: 'Chloé', sexe: 'F', participation: 3, implication: 3, comportement: 3, note: '' },
          { id: 'stu_6a_4', name: 'GARCIA Léo', lastName: 'GARCIA', firstName: 'Léo', sexe: 'M', participation: 1, implication: 2, comportement: 2, note: 'Oubli du cahier d\'exercices' },
          { id: 'stu_6a_5', name: 'MARTIN Nathan', lastName: 'MARTIN', firstName: 'Nathan', sexe: 'M', participation: 2, implication: 3, comportement: 3, note: '' },
          { id: 'stu_6a_6', name: 'PETIT Manon', lastName: 'PETIT', firstName: 'Manon', sexe: 'F', participation: 0, implication: 0, comportement: 0, note: '' }
        ],
        sessions: [
          {
            id: 'ses_6a_1',
            date: daysAgo(5),
            chapter: 'Séquence 2 — Les fractions simples',
            stop: 'Activité de découverte (partage de bandes) terminée. Début du bilan I. Vocabulaire recopié.',
            homework: 'Relire la leçon + exercices 2 et 3 p. 54'
          },
          {
            id: 'ses_6a_2',
            date: daysAgo(2),
            chapter: 'Séquence 2 — Les fractions simples',
            stop: 'Correction ex. 2 et 3 p. 54 faite. Exercice 7 p. 55 démarré (questions a et b faites, c et d à finir).',
            homework: 'Finir ex. 7 p. 55 (c et d) + revoir les tables de 6 et 7'
          }
        ]
      },
      {
        id: class5BId,
        name: '5e B',
        students: [
          { id: 'stu_5b_1', name: 'MOREAU Camille', lastName: 'MOREAU', firstName: 'Camille', sexe: 'F', participation: 3, implication: 3, comportement: 3, note: '' },
          { id: 'stu_5b_2', name: 'ROUX Enzo', lastName: 'ROUX', firstName: 'Enzo', sexe: 'M', participation: 2, implication: 1, comportement: 2, note: 'Besoin d\'encouragements à l\'oral' },
          { id: 'stu_5b_3', name: 'SIMON Lina', lastName: 'SIMON', firstName: 'Lina', sexe: 'F', participation: 3, implication: 2, comportement: 3, note: '' },
          { id: 'stu_5b_4', name: 'THOMAS Hugo', lastName: 'THOMAS', firstName: 'Hugo', sexe: 'M', participation: 1, implication: 1, comportement: 1, note: 'À déplacer au premier rang' }
        ],
        sessions: [
          {
            id: 'ses_5b_1',
            date: daysAgo(1),
            chapter: 'Chapitre 3 — Symétrie centrale',
            stop: 'Construction du symétrique d\'un segment à la règle et au compas (fiche méthode n°2 collée et complétée).',
            homework: 'Apporter le compas et l\'équerre + ex. 4 de la fiche'
          }
        ]
      }
    ]
  };
}

/**
 * Comparateur de noms de classes adapté au collège : 6e → 5e → 4e → 3e,
 * puis tri naturel numérique/alphabétique français (ex. 6e 2 avant 6e 10).
 * @param {string} nameA
 * @param {string} nameB
 * @returns {number}
 */
function compareClassNamesCollege(nameA, nameB) {
  const rankOf = (name) => {
    const m = String(name || '').trim().match(/^([6543])(?:\D|$)/);
    if (!m) return 99;
    return { '6': 1, '5': 2, '4': 3, '3': 4 }[m[1]] || 99;
  };
  const rA = rankOf(nameA);
  const rB = rankOf(nameB);
  if (rA !== rB) return rA - rB;
  return String(nameA || '').localeCompare(String(nameB || ''), 'fr', { numeric: true, sensitivity: 'base' });
}

/**
 * Trie une liste de séances en ordre chronologique inversé (plus récente en premier).
 * En cas d'égalité de date, les séances ajoutées le plus récemment apparaissent en premier.
 * @param {Array<object>} sessions
 * @returns {Array<object>}
 */
function getSortedSessionsDesc(sessions) {
  if (!Array.isArray(sessions)) return [];
  return sessions
    .map((session, index) => ({ session, index }))
    .sort((a, b) => {
      if (a.session.date !== b.session.date) {
        return a.session.date < b.session.date ? 1 : -1;
      }
      return b.index - a.index;
    })
    .map((item) => item.session);
}

/**
 * Retourne uniquement les séances réellement effectuées (avec un arrêt de cours renseigné),
 * triées du plus récent au plus ancien. Les séquences pré-enregistrées (stop === '')
 * restent disponibles pour l'autocomplétion sans polluer le « Dernier arrêt de cours ».
 * @param {Array<object>} sessions
 * @returns {Array<object>}
 */
function getLoggedSessionsDesc(sessions) {
  return getSortedSessionsDesc(sessions).filter((s) => String(s.stop || '').trim().length > 0);
}

/**
 * Classe principale de gestion d'état réactif.
 */
class TeacherStore {
  constructor() {
    this._state = {
      mode: 'none', // 'none' | 'local' | 'github'
      user: null,
      syncStatus: 'idle', // 'idle' | 'synced' | 'saving' | 'local' | 'offline' | 'conflict' | 'error'
      syncMessage: 'Initialisation…',
      data: {
        activeClassId: '',
        classes: []
      }
    };

    this._listeners = new Set();
    this._githubConfig = null;
    this._remoteSha = null;
    this._writeTimer = null;
    this._hasPendingLocalWrite = false;
    this._pendingOfflineSync = false;
    this._writeInFlight = false;
    this._queuedWriteAfterFlight = false;

    // Suivi réseau du navigateur pour relancer automatiquement la synchro GitHub au retour du Wi-Fi
    if (typeof window !== 'undefined') {
      window.addEventListener('online', () => {
        if (this._state.mode === 'github') {
          if (this._pendingOfflineSync || this._hasPendingLocalWrite) {
            this._persistNow();
          } else {
            this._setSyncStatus('synced', 'Synchronisé GitHub ☁️');
          }
        }
      });
      window.addEventListener('offline', () => {
        if (this._state.mode === 'github') {
          this._setSyncStatus('offline', 'Hors-ligne (cache local)');
        }
      });
      window.addEventListener('pagehide', () => this.flushPendingWrites());
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
          this.flushPendingWrites();
        }
      });
    }
  }

  /**
   * Abonne un callback aux changements d'état.
   * @param {(snapshot: object, meta?: object) => void} listener
   * @returns {() => void}
   */
  subscribe(listener) {
    this._listeners.add(listener);
    return () => this._listeners.delete(listener);
  }

  /**
   * Retourne une vue en lecture de l'état courant.
   */
  getState() {
    return {
      ...this._state,
      activeClass: this.getActiveClass()
    };
  }

  /**
   * Retourne la classe active courante (ou null).
   */
  getActiveClass() {
    const { activeClassId, classes } = this._state.data;
    if (!classes.length) return null;
    return classes.find((c) => c.id === activeClassId) || classes[0] || null;
  }

  /**
   * Retourne les chapitres/séquences uniques de la classe active avec leur compteur
   * de séances effectuées (pour l'autocomplétion et l'onglet Séquences).
   * @returns {Array<{ name: string, loggedCount: number, plannedCount: number }>}
   */
  getActiveClassSequences() {
    const cls = this.getActiveClass();
    if (!cls) return [];
    const map = new Map();
    for (const sess of cls.sessions) {
      const ch = String(sess.chapter || '').trim();
      if (!ch) continue;
      const key = ch.toLowerCase();
      if (!map.has(key)) {
        map.set(key, { name: ch, loggedCount: 0, plannedCount: 0 });
      }
      const entry = map.get(key);
      if (String(sess.stop || '').trim().length > 0) {
        entry.loggedCount += 1;
      } else {
        entry.plannedCount += 1;
      }
    }
    return Array.from(map.values());
  }

  /**
   * Retourne les chapitres uniques déjà saisis ou planifiés dans la classe active.
   * @returns {string[]}
   */
  getActiveClassChapters() {
    const cls = this.getActiveClass();
    if (!cls) return [];
    const seen = new Set();
    const chapters = [];
    // D'abord les chapitres des séances récentes, puis les séquences planifiées
    for (const sess of [...getLoggedSessionsDesc(cls.sessions), ...cls.sessions]) {
      const ch = (sess.chapter || '').trim();
      if (ch && !seen.has(ch.toLowerCase())) {
        seen.add(ch.toLowerCase());
        chapters.push(ch);
      }
    }
    return chapters;
  }

  /**
   * Indique si l'utilisateur avait activé le mode local précédemment.
   */
  isLocalModeSaved() {
    try {
      return localStorage.getItem(LOCAL_MODE_FLAG_KEY) === '1';
    } catch {
      return false;
    }
  }

  /**
   * Démarre la session en mode local (`localStorage`).
   */
  startLocalMode() {
    this._teardownListeners();
    let loaded;
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      loaded = raw ? validateAndNormalizeData(JSON.parse(raw)) : createDemoData();
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(loaded));
      localStorage.setItem(LOCAL_MODE_FLAG_KEY, '1');
    } catch (err) {
      console.warn('[Store] Données locales corrompues, restauration du jeu de démonstration :', err);
      loaded = createDemoData();
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(loaded));
        localStorage.setItem(LOCAL_MODE_FLAG_KEY, '1');
      } catch {
        // Ignorer si quota/navigation privée
      }
    }

    this._state = {
      mode: 'local',
      user: { uid: 'local', email: 'Mode local' },
      syncStatus: 'local',
      syncMessage: 'Mode local',
      data: loaded
    };
    this._notify({ type: 'full' });
  }

  /**
   * Retourne les données éventuellement enregistrées en mode local (utile lors de la
   * toute première initialisation d'un dépôt privé GitHub encore vide).
   */
  getSavedLocalData() {
    try {
      const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
      if (!raw) return null;
      const parsed = validateAndNormalizeData(JSON.parse(raw));
      return parsed.classes.length > 0 ? parsed : null;
    } catch {
      return null;
    }
  }

  /**
   * Démarre la synchronisation avec un dépôt privé GitHub.
   * Charge d'abord le cache local s'il existe, puis récupère la dernière version distante.
   * @param {{ owner: string, repo: string, token: string, path?: string }} config
   * @param {{ seedData?: object | null }} [options]
   */
  async startGitHubMode(config, { seedData = null } = {}) {
    this._teardownListeners();
    try {
      localStorage.removeItem(LOCAL_MODE_FLAG_KEY);
    } catch {
      // Ignorer
    }

    const githubSync = window.SuiviApp.githubSync;
    this._githubConfig = githubSync.normalizeConfig(config);
    this._remoteSha = null;

    // Charge un éventuel cache hors-ligne immédiat pour affichage rapide
    const cached = this._readGitHubCache();
    this._state = {
      mode: 'github',
      user: {
        uid: `${this._githubConfig.owner}/${this._githubConfig.repo}`,
        email: `${this._githubConfig.owner}/${this._githubConfig.repo}`
      },
      syncStatus: navigator.onLine ? 'saving' : 'offline',
      syncMessage: navigator.onLine ? 'Chargement GitHub…' : 'Hors-ligne (cache local)',
      data: cached?.data || { activeClassId: '', classes: [] }
    };
    this._remoteSha = cached?.sha || null;
    this._pendingOfflineSync = Boolean(cached?.pendingSync);
    this._notify({ type: 'full' });

    if (!navigator.onLine) {
      return { source: 'cache', createdRemoteFile: false };
    }

    try {
      // Si des modifications hors-ligne étaient en attente, on tente d'abord de les pousser
      if (this._pendingOfflineSync && cached?.data) {
        await this._persistNow();
        return { source: 'cache-pushed', createdRemoteFile: false };
      }

      const remote = await githubSync.fetchRemoteData(this._githubConfig);
      if (remote.exists) {
        const normalized = validateAndNormalizeData(remote.data);
        this._state.data = normalized;
        this._remoteSha = remote.sha;
        this._pendingOfflineSync = false;
        this._writeGitHubCache(normalized, remote.sha, false);
        this._setSyncStatus('synced', 'Synchronisé GitHub ☁️', false);
        this._notify({ type: 'full' });
        return { source: 'remote', createdRemoteFile: false };
      }

      // Fichier distant inexistant (première connexion sur ce dépôt) : création initiale
      const initial = seedData ? validateAndNormalizeData(seedData) : { activeClassId: '', classes: [] };
      const saved = await githubSync.saveRemoteData(
        this._githubConfig,
        initial,
        null,
        'Initialisation du suivi des classes'
      );
      this._state.data = initial;
      this._remoteSha = saved.sha;
      this._pendingOfflineSync = false;
      this._writeGitHubCache(initial, saved.sha, false);
      this._setSyncStatus('synced', 'Synchronisé GitHub ☁️', false);
      this._notify({ type: 'full' });
      return { source: 'initialized', createdRemoteFile: true };
    } catch (err) {
      console.error('[Store] Erreur au démarrage GitHub :', err);
      if (!navigator.onLine || err?.code === 'github/network') {
        this._setSyncStatus('offline', 'Hors-ligne (cache local)');
        return { source: 'cache-fallback', createdRemoteFile: false };
      }
      this._setSyncStatus('error', err?.message || 'Erreur GitHub');
      throw err;
    }
  }

  /**
   * Tire la dernière version depuis GitHub (bouton « Actualiser »).
   */
  async refreshFromGitHub() {
    if (this._state.mode !== 'github' || !this._githubConfig) return { updated: false };

    // Enregistre d'abord toute modification locale encore en attente avant d'actualiser
    if (this._hasPendingLocalWrite || this._pendingOfflineSync) {
      await this.flushPendingWrites();
    }

    const githubSync = window.SuiviApp.githubSync;
    this._setSyncStatus('saving', 'Actualisation…');

    try {
      const remote = await githubSync.fetchRemoteData(this._githubConfig);
      if (remote.exists) {
        const normalized = validateAndNormalizeData(remote.data);
        this._state.data = normalized;
        this._remoteSha = remote.sha;
        this._pendingOfflineSync = false;
        this._writeGitHubCache(normalized, remote.sha, false);
      }
      this._setSyncStatus('synced', 'Synchronisé GitHub ☁️', false);
      this._notify({ type: 'full' });
      return { updated: true };
    } catch (err) {
      console.error('[Store] Erreur lors de l\'actualisation GitHub :', err);
      if (!navigator.onLine || err?.code === 'github/network') {
        this._setSyncStatus('offline', 'Hors-ligne (cache local)');
      } else {
        this._setSyncStatus('error', 'Erreur GitHub');
      }
      throw err;
    }
  }

  /**
   * En cas de conflit (modification concurrente sur un autre appareil), permet
   * à l'utilisateur de forcer l'envoi de sa version locale actuelle vers GitHub.
   */
  async forcePushToGitHub() {
    if (this._state.mode !== 'github' || !this._githubConfig) return;
    const githubSync = window.SuiviApp.githubSync;
    this._setSyncStatus('saving', 'Envoi de votre version…');
    const latestRemote = await githubSync.fetchRemoteData(this._githubConfig);
    this._remoteSha = latestRemote.sha;
    this._hasPendingLocalWrite = true;
    await this._persistNow();
  }

  /**
   * Nettoie de façon synchrone les timers internes avant un changement de mode.
   */
  _teardownListeners() {
    if (this._writeTimer) {
      clearTimeout(this._writeTimer);
      this._writeTimer = null;
    }
    this._hasPendingLocalWrite = false;
    this._pendingOfflineSync = false;
    this._queuedWriteAfterFlight = false;
    this._githubConfig = null;
    this._remoteSha = null;
  }

  /**
   * Vide les écritures en attente et réinitialise l'état avant déconnexion.
   */
  async detach({ clearLocalFlag = false } = {}) {
    await this.flushPendingWrites();
    this._teardownListeners();

    if (clearLocalFlag) {
      try {
        localStorage.removeItem(LOCAL_MODE_FLAG_KEY);
      } catch {
        // Ignorer
      }
    }

    this._state = {
      mode: 'none',
      user: null,
      syncStatus: 'idle',
      syncMessage: '',
      data: { activeClassId: '', classes: [] }
    };
  }

  /**
   * Force l'écriture immédiate d'une sauvegarde en attente (ex. avant fermeture onglet/déconnexion).
   */
  async flushPendingWrites() {
    if (this._writeTimer) {
      clearTimeout(this._writeTimer);
      this._writeTimer = null;
    }
    if (this._hasPendingLocalWrite || this._pendingOfflineSync) {
      await this._persistNow();
    }
  }

  // =========================================================================
  // ACTIONS MÉTIER — GESTION DES CLASSES
  // =========================================================================

  selectClass(classId) {
    const exists = this._state.data.classes.some((c) => c.id === classId);
    if (!exists || this._state.data.activeClassId === classId) return;
    this._state.data = {
      ...this._state.data,
      activeClassId: classId
    };
    this._commit({ type: 'full', immediate: true });
  }

  createClass(name) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Veuillez indiquer un nom de classe.');

    const newClass = {
      id: generateId('cls'),
      name: cleanName,
      students: [],
      sessions: []
    };

    const classes = [...this._state.data.classes, newClass].sort((a, b) =>
      compareClassNamesCollege(a.name, b.name)
    );

    this._state.data = {
      ...this._state.data,
      activeClassId: newClass.id,
      classes
    };
    this._commit({ type: 'full', immediate: true });
    return newClass;
  }

  /**
   * Trie l'ensemble des classes ('college' = 6e→3e, 'alpha' = A→Z naturel).
   * @param {'college' | 'alpha'} mode
   */
  sortClasses(mode = 'college') {
    const sorted = [...this._state.data.classes].sort((a, b) =>
      mode === 'alpha'
        ? a.name.localeCompare(b.name, 'fr', { numeric: true, sensitivity: 'base' })
        : compareClassNamesCollege(a.name, b.name)
    );
    this._state.data = { ...this._state.data, classes: sorted };
    this._commit({ type: 'full', immediate: true });
  }

  /**
   * Déplace une classe d'un cran vers le haut (-1) ou vers le bas (+1) dans l'ordre affiché.
   * @param {string} classId
   * @param {-1 | 1} delta
   */
  reorderClass(classId, delta) {
    const classes = [...this._state.data.classes];
    const index = classes.findIndex((c) => c.id === classId);
    const targetIndex = index + delta;
    if (index === -1 || targetIndex < 0 || targetIndex >= classes.length) return;
    const [moved] = classes.splice(index, 1);
    classes.splice(targetIndex, 0, moved);
    this._state.data = { ...this._state.data, classes };
    this._commit({ type: 'full', immediate: true });
  }

  renameClass(classId, newName) {
    const cleanName = String(newName || '').trim();
    if (!cleanName) throw new Error('Le nom de la classe ne peut pas être vide.');

    const classes = this._state.data.classes.map((c) =>
      c.id === classId ? { ...c, name: cleanName } : c
    );
    this._state.data = { ...this._state.data, classes };
    this._commit({ type: 'full', immediate: true });
  }

  deleteClass(classId) {
    const classes = this._state.data.classes.filter((c) => c.id !== classId);
    const activeClassId =
      this._state.data.activeClassId === classId
        ? (classes[0]?.id || '')
        : this._state.data.activeClassId;

    this._state.data = { ...this._state.data, activeClassId, classes };
    this._commit({ type: 'full', immediate: true });
  }

  /**
   * Duplique la structure des séquences/chapitres d'une classe vers une nouvelle
   * classe pour l'année suivante, sans importer les anciens élèves.
   * Respecte strictement le schéma JSON officiel.
   * @param {string} sourceClassId
   * @param {string} targetClassName
   * @param {boolean} keepSessionDetails
   */
  duplicateClassStructure(sourceClassId, targetClassName, keepSessionDetails = false) {
    const cleanName = String(targetClassName || '').trim();
    if (!cleanName) throw new Error('Veuillez saisir le nom de la nouvelle classe.');

    const source = this._state.data.classes.find((c) => c.id === sourceClassId);
    if (!source) throw new Error('Classe source introuvable.');

    const today = getTodayISO();
    let clonedSessions = [];

    // Parcours chronologique (du plus ancien au plus récent) pour conserver l'ordre annuel des séquences
    const chronologicalSessions = [...source.sessions].sort((a, b) => a.date.localeCompare(b.date));

    if (keepSessionDetails) {
      clonedSessions = chronologicalSessions.map((sess) => ({
        id: generateId('ses'),
        date: today,
        chapter: sess.chapter,
        stop: sess.stop,
        homework: sess.homework
      }));
    } else {
      const seenChapters = new Set();
      for (const sess of chronologicalSessions) {
        const chapter = (sess.chapter || '').trim();
        if (!chapter) continue;
        const key = chapter.toLowerCase();
        if (seenChapters.has(key)) continue;
        seenChapters.add(key);
        clonedSessions.push({
          id: generateId('ses'),
          date: today,
          chapter,
          stop: '',
          homework: ''
        });
      }
    }

    const newClass = {
      id: generateId('cls'),
      name: cleanName,
      students: [],
      sessions: clonedSessions
    };

    this._state.data = {
      ...this._state.data,
      activeClassId: newClass.id,
      classes: [...this._state.data.classes, newClass]
    };
    this._commit({ type: 'full', immediate: true });
    return { newClass, copiedCount: clonedSessions.length };
  }

  // =========================================================================
  // ACTIONS MÉTIER — GESTION & SUIVI DES ÉLÈVES
  // =========================================================================

  /**
   * Ajoute un élève unique à la classe active (avec sexe optionnel).
   * @param {string} name
   * @param {string} [sexe]
   * @returns {object}
   */
  addStudent(name, sexe = '') {
    const cleanName = String(name || '').replace(/\s+/g, ' ').trim();
    if (!cleanName) throw new Error('Veuillez saisir le nom de l\'élève.');
    const active = this.getActiveClass();
    if (!active) throw new Error('Aucune classe active sélectionnée.');

    const exists = active.students.some((s) => s.name.toLowerCase() === cleanName.toLowerCase());
    if (exists) {
      throw new Error(`« ${cleanName} » est déjà présent dans la classe ${active.name}.`);
    }

    const cleanSexe = sanitizeSexe(sexe);
    const student = {
      id: generateId('stu'),
      name: cleanName,
      participation: 0,
      implication: 0,
      comportement: 0,
      note: ''
    };
    if (cleanSexe) student.sexe = cleanSexe;

    this._updateActiveClass((cls) => ({
      ...cls,
      students: [...cls.students, student]
    }), { type: 'full', immediate: true });

    return student;
  }

  /**
   * Importe directement des élèves extraits d'un fichier CSV Pronote
   * (nom, prénom, classe, sexe). Crée automatiquement les classes manquantes
   * si le fichier comporte une colonne Classe et que `useCsvClasses` est actif.
   * @param {Array<{ lastName: string, firstName: string, name: string, className: string, sexe: string }>} records
   * @param {{ useCsvClasses?: boolean, sortAlpha?: boolean }} [options]
   */
  importPronoteStudents(records, { useCsvClasses = true, sortAlpha = true } = {}) {
    if (!Array.isArray(records) || !records.length) {
      throw new Error('Aucun élève à importer depuis ce fichier CSV.');
    }

    // Copie profonde des classes existantes pour mutation sûre
    const classes = this._state.data.classes.map((cls) => ({
      ...cls,
      students: cls.students.map((s) => ({ ...s })),
      sessions: cls.sessions.map((s) => ({ ...s }))
    }));

    const findOrCreateClass = (className) => {
      const cleanClassName = String(className || '').replace(/\s+/g, ' ').trim();
      const key = cleanClassName.toLowerCase();
      let found = classes.find((c) => c.name.trim().toLowerCase() === key);
      if (!found) {
        found = {
          id: generateId('cls'),
          name: cleanClassName,
          students: [],
          sessions: []
        };
        classes.push(found);
        classesCreated += 1;
      }
      return found;
    };

    let classesCreated = 0;
    let studentsAdded = 0;
    let studentsUpdated = 0;
    let studentsSkipped = 0;
    const touchedClassIds = new Set();

    let fallbackClass = classes.find((c) => c.id === this._state.data.activeClassId) || classes[0] || null;

    for (const rec of records) {
      const fullName = String(rec.name || `${rec.lastName || ''} ${rec.firstName || ''}`).replace(/\s+/g, ' ').trim();
      if (!fullName) continue;

      let targetClass;
      if (useCsvClasses && rec.className) {
        targetClass = findOrCreateClass(rec.className);
      } else {
        if (!fallbackClass) {
          fallbackClass = findOrCreateClass('Classe importée');
        }
        targetClass = fallbackClass;
      }

      touchedClassIds.add(targetClass.id);

      const cleanSexe = sanitizeSexe(rec.sexe);
      const cleanLast = String(rec.lastName || '').trim();
      const cleanFirst = String(rec.firstName || '').trim();
      const existing = targetClass.students.find((s) => s.name.toLowerCase() === fullName.toLowerCase());

      if (existing) {
        let changed = false;
        if (cleanSexe && existing.sexe !== cleanSexe) {
          existing.sexe = cleanSexe;
          changed = true;
        }
        if (cleanLast && !existing.lastName) {
          existing.lastName = cleanLast;
          changed = true;
        }
        if (cleanFirst && !existing.firstName) {
          existing.firstName = cleanFirst;
          changed = true;
        }
        if (changed) {
          studentsUpdated += 1;
        } else {
          studentsSkipped += 1;
        }
        continue;
      }

      const newStudent = {
        id: generateId('stu'),
        name: fullName,
        participation: 0,
        implication: 0,
        comportement: 0,
        note: ''
      };
      if (cleanLast) newStudent.lastName = cleanLast;
      if (cleanFirst) newStudent.firstName = cleanFirst;
      if (cleanSexe) newStudent.sexe = cleanSexe;

      targetClass.students.push(newStudent);
      studentsAdded += 1;
    }

    if (sortAlpha) {
      for (const cls of classes) {
        if (touchedClassIds.has(cls.id)) {
          cls.students.sort((a, b) => a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' }));
        }
      }
    }

    // Trie également les classes (6e → 5e → 4e → 3e, puis ordre naturel) lors d'un import Pronote
    classes.sort((a, b) => compareClassNamesCollege(a.name, b.name));

    const firstTouchedId = Array.from(touchedClassIds)[0] || '';
    const nextActiveClassId =
      this._state.data.activeClassId && classes.some((c) => c.id === this._state.data.activeClassId)
        ? this._state.data.activeClassId
        : (firstTouchedId || classes[0]?.id || '');

    this._state.data = {
      ...this._state.data,
      activeClassId: nextActiveClassId,
      classes
    };
    this._commit({ type: 'full', immediate: true });

    return {
      classesCreated,
      studentsAdded,
      studentsUpdated,
      studentsSkipped,
      totalClassesTouched: touchedClassIds.size
    };
  }

  /**
   * Déplace un élève de la classe active vers une autre classe, en conservant
   * sa note individuelle et ses critères.
   * @param {string} studentId
   * @param {string} targetClassId
   * @returns {{ studentName: string, targetClassName: string }}
   */
  moveStudentToClass(studentId, targetClassId) {
    const active = this.getActiveClass();
    if (!active) throw new Error('Aucune classe active sélectionnée.');
    if (!targetClassId || targetClassId === active.id) {
      throw new Error('Choisissez une classe de destination différente.');
    }

    const target = this._state.data.classes.find((c) => c.id === targetClassId);
    if (!target) throw new Error('Classe de destination introuvable.');

    const student = active.students.find((s) => s.id === studentId);
    if (!student) throw new Error('Élève introuvable dans la classe active.');

    const classes = this._state.data.classes.map((cls) => {
      if (cls.id === active.id) {
        return { ...cls, students: cls.students.filter((s) => s.id !== studentId) };
      }
      if (cls.id === targetClassId) {
        return { ...cls, students: [...cls.students, { ...student }] };
      }
      return cls;
    });

    this._state.data = {
      ...this._state.data,
      activeClassId: active.id,
      classes
    };
    this._commit({ type: 'full', immediate: true });

    return { studentName: student.name, targetClassName: target.name };
  }

  // =========================================================================
  // ACTIONS MÉTIER — GESTION DES SÉQUENCES / CHAPITRES
  // =========================================================================

  /**
   * Pré-enregistre une ou plusieurs séquences/chapitres (une par ligne) pour la classe active.
   * Stockées en toute conformité avec le schéma JSON officiel (stop === '').
   * @param {string} rawText
   * @returns {{ added: number, skipped: number }}
   */
  addSequencesBulk(rawText) {
    const active = this.getActiveClass();
    if (!active) throw new Error('Aucune classe active sélectionnée.');

    const lines = String(rawText || '')
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => line.length > 0);

    if (!lines.length) return { added: 0, skipped: 0 };

    const existing = new Set(
      active.sessions
        .map((s) => String(s.chapter || '').trim().toLowerCase())
        .filter(Boolean)
    );

    const today = getTodayISO();
    const newEntries = [];
    let skipped = 0;

    for (const chapter of lines) {
      const key = chapter.toLowerCase();
      if (existing.has(key)) {
        skipped += 1;
        continue;
      }
      existing.add(key);
      newEntries.push({
        id: generateId('ses'),
        date: today,
        chapter,
        stop: '',
        homework: ''
      });
    }

    if (!newEntries.length) return { added: 0, skipped };

    this._updateActiveClass((cls) => ({
      ...cls,
      sessions: [...cls.sessions, ...newEntries]
    }), { type: 'full', immediate: true });

    return { added: newEntries.length, skipped };
  }

  /**
   * Renomme un chapitre/séquence sur toutes les entrées (planifiées et effectuées) de la classe active.
   */
  renameSequence(oldChapter, newChapter) {
    const cleanNew = String(newChapter || '').replace(/\s+/g, ' ').trim();
    if (!cleanNew) throw new Error('Le nom de la séquence ne peut pas être vide.');
    const oldKey = String(oldChapter || '').trim().toLowerCase();

    this._updateActiveClass((cls) => ({
      ...cls,
      sessions: cls.sessions.map((s) =>
        String(s.chapter || '').trim().toLowerCase() === oldKey
          ? { ...s, chapter: cleanNew }
          : s
      )
    }), { type: 'full', immediate: true });
  }

  /**
   * Retire une séquence de la liste : supprime les trames planifiées (stop === '')
   * et détache l'intitulé de chapitre des éventuelles séances déjà effectuées sans effacer leur contenu.
   */
  deleteSequence(chapterName) {
    const key = String(chapterName || '').trim().toLowerCase();
    this._updateActiveClass((cls) => ({
      ...cls,
      sessions: cls.sessions
        .filter((s) => !(String(s.chapter || '').trim().toLowerCase() === key && String(s.stop || '').trim() === ''))
        .map((s) =>
          String(s.chapter || '').trim().toLowerCase() === key
            ? { ...s, chapter: '' }
            : s
        )
    }), { type: 'full', immediate: true });
  }

  /**
   * Ajoute en masse des élèves (un nom par ligne) à la classe active.
   * Ignore les lignes vides et évite les doublons exacts (insensible à la casse).
   * @param {string} rawText
   * @returns {{ added: number, skipped: number }}
   */
  addStudentsBulk(rawText) {
    const active = this.getActiveClass();
    if (!active) throw new Error('Aucune classe active sélectionnée.');

    const lines = String(rawText || '')
      .split(/\r?\n/)
      .map((line) => line.replace(/\s+/g, ' ').trim())
      .filter((line) => line.length > 0);

    if (!lines.length) {
      return { added: 0, skipped: 0 };
    }

    const existingNames = new Set(active.students.map((s) => s.name.toLowerCase()));
    const newStudents = [];
    let skipped = 0;

    for (const name of lines) {
      const normalized = name.toLowerCase();
      if (existingNames.has(normalized)) {
        skipped += 1;
        continue;
      }
      existingNames.add(normalized);
      newStudents.push({
        id: generateId('stu'),
        name,
        participation: 0,
        implication: 0,
        comportement: 0,
        note: ''
      });
    }

    if (!newStudents.length) {
      return { added: 0, skipped };
    }

    this._updateActiveClass((cls) => ({
      ...cls,
      students: [...cls.students, ...newStudents]
    }), { type: 'full', immediate: true });

    return { added: newStudents.length, skipped };
  }

  renameStudent(studentId, newName, newSexe) {
    const cleanName = String(newName || '').trim();
    if (!cleanName) throw new Error('Le nom de l\'élève ne peut pas être vide.');

    this._updateActiveClass((cls) => ({
      ...cls,
      students: cls.students.map((s) => {
        if (s.id !== studentId) return s;
        const updated = { ...s, name: cleanName };
        if (newSexe !== undefined) {
          const cleanSexe = sanitizeSexe(newSexe);
          if (cleanSexe) {
            updated.sexe = cleanSexe;
          } else {
            delete updated.sexe;
          }
        }
        return updated;
      })
    }), { type: 'full', immediate: true });
  }

  deleteStudent(studentId) {
    this._updateActiveClass((cls) => ({
      ...cls,
      students: cls.students.filter((s) => s.id !== studentId)
    }), { type: 'full', immediate: true });
  }

  sortActiveStudentsAlphabetically() {
    this._updateActiveClass((cls) => ({
      ...cls,
      students: [...cls.students].sort((a, b) =>
        a.name.localeCompare(b.name, 'fr', { sensitivity: 'base' })
      )
    }), { type: 'full', immediate: true });
  }

  /**
   * Bascule un critère (participation, implication, comportement) au niveau 1/2/3.
   * Cliquer à nouveau sur le niveau déjà actif le repasse à 0 (état neutre).
   * Mise à jour optimiste instantanée + écriture debouncée.
   */
  toggleStudentCriterion(studentId, criterion, level) {
    if (!CRITERIA_KEYS.includes(criterion)) return;
    const active = this.getActiveClass();
    const currentStudent = active?.students.find((s) => s.id === studentId);
    if (!currentStudent) return;

    const validLevel = sanitizeLevel(level);
    const nextLevel = currentStudent[criterion] === validLevel ? 0 : validLevel;

    this._updateActiveClass((cls) => ({
      ...cls,
      students: cls.students.map((s) =>
        s.id === studentId ? { ...s, [criterion]: nextLevel } : s
      )
    }), {
      type: 'criterion',
      studentId,
      criterion,
      level: nextLevel,
      immediate: false
    });
  }

  updateStudentNote(studentId, note) {
    const cleanNote = String(note ?? '').trim();
    this._updateActiveClass((cls) => ({
      ...cls,
      students: cls.students.map((s) =>
        s.id === studentId ? { ...s, note: cleanNote } : s
      )
    }), { type: 'full', immediate: true });
  }

  /**
   * Remet à 0 les 3 critères de tous les élèves de la classe active.
   * Conserve intégralement les notes individuelles et l'historique des séances.
   */
  resetActiveClassCriteria() {
    this._updateActiveClass((cls) => ({
      ...cls,
      students: cls.students.map((s) => ({
        ...s,
        participation: 0,
        implication: 0,
        comportement: 0
      }))
    }), { type: 'full', immediate: true });
  }

  // =========================================================================
  // ACTIONS MÉTIER — CAHIER DE BORD & SÉANCES
  // =========================================================================

  saveSession({ id = '', date, chapter, stop, homework }) {
    const cleanStop = String(stop || '').trim();
    if (!cleanStop) {
      throw new Error('Veuillez préciser où le cours s\'est arrêté.');
    }

    const sessionPayload = {
      id: id || generateId('ses'),
      date: sanitizeDate(date),
      chapter: String(chapter || '').trim(),
      stop: cleanStop,
      homework: String(homework || '').trim()
    };

    const isEdit = Boolean(id);

    this._updateActiveClass((cls) => {
      const exists = isEdit && cls.sessions.some((s) => s.id === id);
      const sessions = exists
        ? cls.sessions.map((s) => (s.id === id ? sessionPayload : s))
        : [...cls.sessions, sessionPayload];
      return { ...cls, sessions };
    }, { type: 'full', immediate: true });

    return { session: sessionPayload, isEdit };
  }

  deleteSession(sessionId) {
    this._updateActiveClass((cls) => ({
      ...cls,
      sessions: cls.sessions.filter((s) => s.id !== sessionId)
    }), { type: 'full', immediate: true });
  }

  // =========================================================================
  // CUMUL TRIMESTRIEL (T1 / T2 / T3) & EXPORT BULLETINS
  // =========================================================================

  getActiveTerm() {
    return sanitizeTerm(this._state.data.activeTerm);
  }

  setActiveTerm(term) {
    const clean = sanitizeTerm(term);
    if (this._state.data.activeTerm === clean) return;
    this._state.data = {
      ...this._state.data,
      activeTerm: clean
    };
    this._commit({ type: 'full', immediate: true });
  }

  /**
   * Archive les pastilles de la séance en cours dans le bilan cumulé du trimestre
   * (pour chaque élève évalué sur au moins 1 critère), puis remet à 0 les pastilles
   * de la séance tout en conservant les notes individuelles et le cahier de bord.
   * @param {'T1' | 'T2' | 'T3'} [term]
   * @returns {{ archivedStudentsCount: number, term: string }}
   */
  archiveActiveSessionToTerm(term) {
    const targetTerm = sanitizeTerm(term || this.getActiveTerm());
    const active = this.getActiveClass();
    if (!active) throw new Error('Aucune classe active sélectionnée.');

    let archivedStudentsCount = 0;

    this._updateActiveClass((cls) => ({
      ...cls,
      students: cls.students.map((stu) => {
        const p = sanitizeLevel(stu.participation);
        const imp = sanitizeLevel(stu.implication);
        const comp = sanitizeLevel(stu.comportement);
        const isEvaluated = p > 0 || imp > 0 || comp > 0;

        if (!isEvaluated) {
          return stu;
        }

        archivedStudentsCount += 1;
        const prevStats = stu.termStats ? { ...stu.termStats } : {};
        const prevTerm = prevStats[targetTerm] || {
          participation: createEmptyCriterionCounts(),
          implication: createEmptyCriterionCounts(),
          comportement: createEmptyCriterionCounts(),
          sessionsCount: 0
        };

        const nextTerm = {
          participation: sanitizeCriterionCounts(prevTerm.participation),
          implication: sanitizeCriterionCounts(prevTerm.implication),
          comportement: sanitizeCriterionCounts(prevTerm.comportement),
          sessionsCount: Math.max(0, Math.floor(Number(prevTerm.sessionsCount) || 0)) + 1
        };

        if (p > 0) nextTerm.participation[`c${p}`] += 1;
        if (imp > 0) nextTerm.implication[`c${imp}`] += 1;
        if (comp > 0) nextTerm.comportement[`c${comp}`] += 1;

        prevStats[targetTerm] = nextTerm;

        return {
          ...stu,
          participation: 0,
          implication: 0,
          comportement: 0,
          termStats: prevStats
        };
      })
    }), { type: 'full', immediate: true });

    return { archivedStudentsCount, term: targetTerm };
  }

  /**
   * Remet à zéro les cumuls statistiques d'un trimestre (sans toucher aux élèves,
   * ni aux autres trimestres, ni au cahier de bord).
   * @param {'T1' | 'T2' | 'T3'} term
   * @param {{ allClasses?: boolean }} [options]
   */
  resetTermStats(term, { allClasses = false } = {}) {
    const targetTerm = sanitizeTerm(term || this.getActiveTerm());
    const stripStudentTerm = (stu) => {
      if (!stu.termStats || !stu.termStats[targetTerm]) return stu;
      const nextStats = { ...stu.termStats };
      delete nextStats[targetTerm];
      const cleaned = { ...stu };
      if (Object.keys(nextStats).length > 0) {
        cleaned.termStats = nextStats;
      } else {
        delete cleaned.termStats;
      }
      return cleaned;
    };

    if (allClasses) {
      const classes = this._state.data.classes.map((cls) => ({
        ...cls,
        students: cls.students.map(stripStudentTerm)
      }));
      this._state.data = { ...this._state.data, classes };
      this._commit({ type: 'full', immediate: true });
    } else {
      this._updateActiveClass((cls) => ({
        ...cls,
        students: cls.students.map(stripStudentTerm)
      }), { type: 'full', immediate: true });
    }
  }

  /**
   * Construit l'objet d'export dédié aux bulletins scolaires (format `suivi-bulletins-v1`),
   * directement compatible avec l'application « Appréciations Collège • Pronote ».
   */
  buildBulletinsExportPayload({ term, scope = 'active', includeCurrentSession = false } = {}) {
    const targetTerm = sanitizeTerm(term || this.getActiveTerm());
    const active = this.getActiveClass();
    const targetClasses = scope === 'all'
      ? this._state.data.classes
      : (active ? [active] : []);

    if (!targetClasses.length) {
      throw new Error('Aucune classe disponible à exporter.');
    }

    const splitHelper = window.SuiviApp?.pronoteCsv?.splitFullName;

    return {
      format: 'suivi-bulletins-v1',
      exportedAt: new Date().toISOString(),
      term: targetTerm,
      classes: targetClasses.map((cls) => ({
        name: cls.name,
        students: cls.students.map((stu) => {
          const summary = computeStudentTermSummary(stu, targetTerm, includeCurrentSession);
          let lastName = stu.lastName || '';
          let firstName = stu.firstName || '';
          if (!lastName && !firstName && typeof splitHelper === 'function') {
            const split = splitHelper(stu.name);
            lastName = split.lastName;
            firstName = split.firstName;
          }
          return {
            name: stu.name,
            lastName,
            firstName,
            sexe: stu.sexe || '',
            sessionsCount: summary.sessionsCount,
            bavardages: summary.bavardages.label,
            bavardagesCode: summary.bavardages.code,
            implication: summary.implication.label,
            implicationCode: summary.implication.code,
            participation: summary.participation.label,
            participationCode: summary.participation.code,
            note: stu.note || '',
            details: {
              bavardages: {
                fort: summary.bavardages.c1,
                modere: summary.bavardages.c2,
                aucun: summary.bavardages.c3,
                moyenne: summary.bavardages.avg
              },
              implication: {
                insuffisant: summary.implication.c1,
                moyen: summary.implication.c2,
                actif: summary.implication.c3,
                moyenne: summary.implication.avg
              },
              participation: {
                insuffisant: summary.participation.c1,
                moyen: summary.participation.c2,
                actif: summary.participation.c3,
                moyenne: summary.participation.avg
              }
            }
          };
        })
      }))
    };
  }

  exportBulletinsJSON(options = {}) {
    const payload = this.buildBulletinsExportPayload(options);
    return JSON.stringify(payload, null, 2);
  }

  exportBulletinsCSV(options = {}) {
    const payload = this.buildBulletinsExportPayload(options);
    const escCsv = (val) => {
      const s = String(val ?? '');
      if (s.includes(';') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };

    const header = [
      'Classe',
      'Nom',
      'Prénom',
      'Élève',
      'Sexe',
      'Trimestre',
      'Séances évaluées',
      'Bavardages',
      'Implication',
      'Participation',
      'Observations'
    ];

    const rows = [header.map(escCsv).join(';')];
    for (const cls of payload.classes) {
      for (const stu of cls.students) {
        rows.push([
          cls.name,
          stu.lastName,
          stu.firstName,
          stu.name,
          stu.sexe,
          payload.term,
          stu.sessionsCount,
          stu.bavardages || 'Non évalué',
          stu.implication || 'Non évalué',
          stu.participation || 'Non évalué',
          stu.note
        ].map(escCsv).join(';'));
      }
    }

    // BOM UTF-8 pour une ouverture directe avec accents parfaits dans Excel Windows
    return `\uFEFF${rows.join('\r\n')}`;
  }

  // =========================================================================
  // EXPORT / IMPORT JSON (PORTABILITÉ & SAUVEGARDE MANUELLE)
  // =========================================================================

  exportJSON() {
    // Re-normalise avant export pour garantir la conformité stricte au schéma
    const clean = validateAndNormalizeData(this._state.data);
    return JSON.stringify(clean, null, 2);
  }

  importJSON(jsonText) {
    let parsed;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      throw new Error('Le fichier sélectionné n\'est pas un fichier JSON valide.');
    }

    const validated = validateAndNormalizeData(parsed);
    this._state.data = validated;
    this._commit({ type: 'full', immediate: true });
    return validated;
  }

  // =========================================================================
  // MÉCANISME INTERNE DE PERSISTANCE & NOTIFICATION
  // =========================================================================

  _updateActiveClass(updater, meta = { type: 'full', immediate: false }) {
    const active = this.getActiveClass();
    if (!active) return;

    const classes = this._state.data.classes.map((cls) =>
      cls.id === active.id ? updater(cls) : cls
    );

    this._state.data = {
      ...this._state.data,
      activeClassId: active.id,
      classes
    };

    this._commit(meta);
  }

  _commit(meta = { type: 'full', immediate: false }) {
    // 1. UI Optimiste immédiate
    if (this._state.mode === 'github') {
      this._state.syncStatus = navigator.onLine ? 'saving' : 'offline';
      this._state.syncMessage = navigator.onLine ? 'Enregistrement GitHub…' : 'Hors-ligne (en attente)';
    } else if (this._state.mode === 'local') {
      this._state.syncStatus = 'local';
      this._state.syncMessage = 'Mode local';
    }

    this._notify(meta);

    // 2. Persistance locale ou GitHub (toujours avec cache local immédiat en sécurité)
    if (this._state.mode === 'local') {
      this._persistLocal();
      return;
    }

    if (this._state.mode === 'github') {
      const payload = validateAndNormalizeData(this._state.data);
      this._writeGitHubCache(payload, this._remoteSha, true);
      this._hasPendingLocalWrite = true;

      if (this._writeTimer) {
        clearTimeout(this._writeTimer);
        this._writeTimer = null;
      }

      if (!navigator.onLine) {
        this._pendingOfflineSync = true;
        return;
      }

      const delay = meta.immediate ? STRUCTURAL_DEBOUNCE_MS : WRITE_DEBOUNCE_MS;
      this._writeTimer = setTimeout(() => {
        this._writeTimer = null;
        this._persistNow();
      }, delay);
    }
  }

  _persistLocal() {
    try {
      const payload = validateAndNormalizeData(this._state.data);
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(payload));
    } catch (err) {
      console.error('[Store] Impossible d\'enregistrer dans localStorage :', err);
      this._setSyncStatus('error', 'Erreur stockage local');
    }
  }

  _readGitHubCache() {
    try {
      const raw = localStorage.getItem(GITHUB_CACHE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return {
        data: validateAndNormalizeData(parsed.data),
        sha: parsed.sha || null,
        pendingSync: Boolean(parsed.pendingSync)
      };
    } catch {
      return null;
    }
  }

  _writeGitHubCache(data, sha, pendingSync) {
    try {
      localStorage.setItem(GITHUB_CACHE_KEY, JSON.stringify({ data, sha, pendingSync }));
    } catch {
      // Ignorer en navigation privée
    }
  }

  async _persistNow() {
    if (this._state.mode !== 'github' || !this._githubConfig) {
      this._hasPendingLocalWrite = false;
      return;
    }

    if (!navigator.onLine) {
      this._pendingOfflineSync = true;
      this._setSyncStatus('offline', 'Hors-ligne (en attente)');
      return;
    }

    if (this._writeInFlight) {
      this._queuedWriteAfterFlight = true;
      return;
    }

    this._writeInFlight = true;
    this._hasPendingLocalWrite = false;

    try {
      const githubSync = window.SuiviApp.githubSync;
      const payload = validateAndNormalizeData(this._state.data);
      const saved = await githubSync.saveRemoteData(this._githubConfig, payload, this._remoteSha);
      this._remoteSha = saved.sha;
      this._pendingOfflineSync = false;
      this._writeGitHubCache(payload, saved.sha, false);

      if (!this._queuedWriteAfterFlight && !this._hasPendingLocalWrite) {
        this._setSyncStatus('synced', 'Synchronisé GitHub ☁️');
      }
    } catch (err) {
      console.error('[Store] Erreur d\'écriture GitHub :', err);
      if (!navigator.onLine || err?.code === 'github/network') {
        this._pendingOfflineSync = true;
        this._setSyncStatus('offline', 'Hors-ligne (en attente)');
      } else if (err?.code === 'github/conflict') {
        this._pendingOfflineSync = true;
        this._setSyncStatus('conflict', 'Conflit distant — cliquez sur Actualiser');
      } else if (err?.code === 'github/unauthorized' || err?.code === 'github/forbidden') {
        this._setSyncStatus('error', 'Jeton GitHub refusé');
      } else {
        this._setSyncStatus('error', 'Erreur réseau GitHub');
      }
    } finally {
      this._writeInFlight = false;
      if (this._queuedWriteAfterFlight) {
        this._queuedWriteAfterFlight = false;
        await this._persistNow();
      }
    }
  }

  _setSyncStatus(syncStatus, syncMessage, notify = true) {
    this._state.syncStatus = syncStatus;
    this._state.syncMessage = syncMessage;
    if (notify) {
      this._notify({ type: 'sync' });
    }
  }

  _notify(meta = { type: 'full' }) {
    const snapshot = this.getState();
    for (const listener of this._listeners) {
      try {
        listener(snapshot, meta);
      } catch (err) {
        console.error('[Store] Erreur dans un écouteur UI :', err);
      }
    }
  }
}

  const store = new TeacherStore();

  window.SuiviApp = window.SuiviApp || {};
  window.SuiviApp.storeModule = {
    store,
    CRITERIA_KEYS,
    VALID_TERMS,
    generateId,
    getTodayISO,
    getTimestampForFilename,
    validateAndNormalizeData,
    createDemoData,
    getSortedSessionsDesc,
    getLoggedSessionsDesc,
    computeStudentTermSummary
  };
})();
