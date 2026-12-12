/**
 * Couche Rendu DOM & Interactions Utilisateur (UI Controller)
 * -------------------------------------------------------------------
 * Gère exclusivement le rendu DOM, les modales accessibles, les toasts
 * et la délégation d'événements. Ne contient aucune persistance directe.
 */

(() => {
  'use strict';

  const {
    store,
    getSortedSessionsDesc,
    getLoggedSessionsDesc,
    getTodayISO,
    getTimestampForFilename,
    validateAndNormalizeData,
    computeStudentTermSummary
  } = window.SuiviApp.storeModule;

  const { parsePronoteCsvBuffer } = window.SuiviApp.pronoteCsv;

const CRITERIA_META = [
  {
    key: 'participation',
    label: 'Participation',
    levels: [
      { value: 1, short: 'Insuff.', title: 'Insuffisant' },
      { value: 2, short: 'Moyen', title: 'Moyen / Passif' },
      { value: 3, short: 'Actif', title: 'Satisfaisant / Actif' }
    ]
  },
  {
    key: 'implication',
    label: 'Implication',
    levels: [
      { value: 1, short: 'Insuff.', title: 'Insuffisant' },
      { value: 2, short: 'Moyen', title: 'Moyen / Passif' },
      { value: 3, short: 'Actif', title: 'Satisfaisant / Actif' }
    ]
  },
  {
    key: 'comportement',
    label: 'Bavardages',
    levels: [
      { value: 1, short: 'Fort', title: 'Bavardages forts' },
      { value: 2, short: 'Modéré', title: 'Bavardages modérés' },
      { value: 3, short: 'Aucun', title: 'Aucun bavardage' }
    ]
  }
];

/**
 * Échappe les caractères HTML spéciaux pour prévenir toute injection XSS.
 * @param {unknown} str
 * @returns {string}
 */
function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Formate une date ISO YYYY-MM-DD en français lisible (ex. "mer. 9 déc. 2026").
 * @param {string} isoDate
 * @returns {string}
 */
function formatDateFr(isoDate) {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return isoDate || '';
  const [y, m, d] = isoDate.split('-').map(Number);
  const dateObj = new Date(y, m - 1, d);
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric'
    }).format(dateObj);
  } catch {
    return isoDate;
  }
}

class DashboardUI {
  constructor() {
    this.activeTab = 'students'; // 'students' | 'logbook'
    this.activeModalSubTab = 'classes'; // 'classes' | 'students' | 'sequences'
    this.studentFilter = '';
    this.sessionFilter = '';
    this.editingClassId = null;
    this.editingStudentId = null;
    this.movingStudentId = null;
    this.editingSequenceName = null;
    this._pendingPronoteImport = null;
    this._confirmResolver = null;
    this._el = {};
  }

  /**
   * Met en cache les références DOM et attache tous les écouteurs d'interface.
   * @param {{ onLogin: Function, onLocalMode: Function, onSignOut: Function }} handlers
   */
  init(handlers) {
    this._handlers = handlers;
    this._cacheElements();
    this._bindAuthEvents();
    this._bindHeaderEvents();
    this._bindTabsAndBannerEvents();
    this._bindStudentsEvents();
    this._bindLogbookEvents();
    this._bindTermEvents();
    this._bindModalEvents();
    this._initDefaultDates();
  }

  _cacheElements() {
    const ids = [
      'loading-view', 'auth-view', 'app-view',
      'auth-error-box', 'auth-error-title', 'auth-error-detail', 'auth-error-code',
      'auth-form', 'auth-gh-owner', 'auth-gh-repo', 'auth-gh-token', 'auth-toggle-token-btn', 'auth-submit-btn', 'local-mode-btn',
      'active-class-select', 'manage-classes-btn', 'sync-status-badge', 'sync-status-dot', 'sync-status-text', 'refresh-github-btn',
      'export-json-btn', 'import-json-btn', 'import-json-input', 'signout-btn',
      'empty-classes-state', 'empty-create-class-btn', 'empty-import-pronote-btn', 'workspace-content',
      'banner-date', 'banner-chapter', 'banner-stop-text', 'banner-homework-wrap', 'banner-homework-text', 'quick-add-stop-btn',
      'tab-btn-students', 'tab-btn-logbook', 'tab-btn-term',
      'tab-panel-students', 'tab-panel-logbook', 'tab-panel-term',
      'tab-students-count', 'tab-sessions-count', 'tab-term-badge',
      'student-search-input', 'students-eval-summary', 'active-term-select',
      'archive-session-term-btn', 'archive-session-term-label', 'reset-session-criteria-btn',
      'students-grid', 'students-empty-state', 'students-empty-message', 'empty-add-students-btn',
      'session-form-title', 'session-cancel-edit-btn', 'session-form', 'session-edit-id',
      'session-date', 'session-chapter', 'chapters-datalist', 'chapters-quick-picks-wrap', 'chapters-quick-picks', 'manage-sequences-shortcut-btn',
      'session-stop', 'session-homework', 'session-submit-btn',
      'session-search-input', 'sessions-list', 'sessions-empty-state', 'sessions-empty-message',
      'term-panel-select', 'term-summary-stats', 'term-include-current-checkbox',
      'export-bulletins-class-json-btn', 'export-bulletins-all-json-btn', 'export-bulletins-class-csv-btn',
      'reset-term-stats-btn', 'term-summary-tbody', 'term-empty-state',
      'classes-modal', 'modal-tab-classes', 'modal-tab-students', 'modal-tab-sequences',
      'modal-panel-classes', 'modal-panel-students', 'modal-panel-sequences',
      'create-class-form', 'new-class-name', 'sort-classes-college-btn', 'sort-classes-alpha-btn', 'modal-classes-list',
      'duplicate-structure-form', 'duplicate-source-select', 'duplicate-target-name', 'duplicate-keep-details',
      'modal-students-class-select', 'add-single-student-form', 'single-student-name', 'single-student-sexe',
      'pronote-csv-btn', 'pronote-csv-input', 'pronote-csv-preview', 'pronote-csv-summary', 'pronote-csv-meta',
      'pronote-csv-classes-pills', 'pronote-csv-sample-rows', 'pronote-use-classes-wrap', 'pronote-use-classes-checkbox',
      'pronote-csv-cancel-btn', 'pronote-csv-confirm-btn',
      'bulk-import-students-form', 'bulk-students-textarea', 'bulk-preview-count',
      'modal-students-count', 'sort-students-alpha-btn', 'modal-students-list',
      'modal-sequences-class-select', 'bulk-sequences-form', 'bulk-sequences-textarea', 'sequences-preview-count',
      'modal-sequences-count', 'modal-sequences-list',
      'note-modal', 'note-modal-student-name', 'note-modal-form', 'note-modal-student-id', 'note-modal-textarea', 'note-modal-clear-btn',
      'confirm-modal', 'confirm-modal-icon', 'confirm-modal-title', 'confirm-modal-message', 'confirm-modal-cancel-btn', 'confirm-modal-ok-btn',
      'toast-container'
    ];

    for (const id of ids) {
      this._el[id] = document.getElementById(id);
    }
  }

  _initDefaultDates() {
    if (this._el['session-date'] && !this._el['session-date'].value) {
      this._el['session-date'].value = getTodayISO();
    }
  }

  // =========================================================================
  // NAVIGATION DES VUES PRINCIPALES & ERREURS AUTH
  // =========================================================================

  showLoading() {
    this._el['loading-view'].classList.remove('hidden');
    this._el['auth-view'].classList.add('hidden');
    this._el['app-view'].classList.add('hidden');
  }

  showAuthView() {
    this._el['loading-view'].classList.add('hidden');
    this._el['auth-view'].classList.remove('hidden');
    this._el['app-view'].classList.add('hidden');
    this.closeAllModals();
  }

  showAppView() {
    this._el['loading-view'].classList.add('hidden');
    this._el['auth-view'].classList.add('hidden');
    this._el['app-view'].classList.remove('hidden');
  }

  prefillGitHubForm({ owner = 'destrocador', repo = 'suivi-eleves-data', token = '' } = {}) {
    if (this._el['auth-gh-owner']) this._el['auth-gh-owner'].value = owner || 'destrocador';
    if (this._el['auth-gh-repo']) this._el['auth-gh-repo'].value = repo || 'suivi-eleves-data';
    if (this._el['auth-gh-token']) this._el['auth-gh-token'].value = token || '';
  }

  setAuthSubmitting(isSubmitting) {
    const btn = this._el['auth-submit-btn'];
    btn.disabled = isSubmitting;
    btn.textContent = isSubmitting ? 'Connexion à GitHub en cours…' : 'Se connecter & Synchroniser (GitHub)';
  }

  setRefreshLoading(isLoading) {
    const btn = this._el['refresh-github-btn'];
    if (!btn) return;
    btn.disabled = isLoading;
    btn.classList.toggle('opacity-60', isLoading);
  }

  showAuthError({ title, detail, code = '' }) {
    this._el['auth-error-title'].textContent = title;
    this._el['auth-error-detail'].textContent = detail;
    this._el['auth-error-code'].textContent = code ? `Code : ${code}` : '';
    this._el['auth-error-code'].classList.toggle('hidden', !code);
    this._el['auth-error-box'].classList.remove('hidden');
  }

  clearAuthError() {
    this._el['auth-error-box'].classList.add('hidden');
  }

  // =========================================================================
  // RENDU RÉACTIF GLOBAL & FAST-PATH TACTILE
  // =========================================================================

  render(snapshot, meta = { type: 'full' }) {
    this.renderSyncBadge(snapshot.syncStatus, snapshot.syncMessage);
    this._el['refresh-github-btn'].classList.toggle('hidden', snapshot.mode !== 'github');

    if (meta.type === 'sync') {
      return;
    }

    // Fast-path ultra-réactif pour les taps sur les boutons de critères (évite tout flicker sur iPad)
    if (meta.type === 'criterion' && meta.studentId && meta.criterion) {
      this._patchCriterionDOM(snapshot.activeClass, meta.studentId, meta.criterion, meta.level);
      return;
    }

    const { data, activeClass } = snapshot;
    this._renderClassSelector(data.classes, activeClass?.id || '');

    const hasClasses = data.classes.length > 0 && Boolean(activeClass);
    this._el['empty-classes-state'].classList.toggle('hidden', hasClasses);
    this._el['workspace-content'].classList.toggle('hidden', !hasClasses);

    if (hasClasses) {
      const activeTerm = store.getActiveTerm();
      this._renderTermControls(activeTerm);
      this._renderBanner(activeClass);
      this._renderTabCounters(activeClass);
      this._renderStudentsGrid(activeClass);
      this._renderChaptersDatalist();
      this._renderSessionsList(activeClass);
      this._renderTermSummary(activeClass, activeTerm);
    }

    // Met à jour la modale de gestion des classes/élèves si elle est actuellement ouverte
    if (!this._el['classes-modal'].classList.contains('hidden')) {
      this._renderClassesModalContent(snapshot);
    }
  }

  renderSyncBadge(status, message) {
    const badge = this._el['sync-status-badge'];
    const dot = this._el['sync-status-dot'];
    const text = this._el['sync-status-text'];

    const styles = {
      synced: {
        badge: 'bg-emerald-50 text-emerald-800 border-emerald-200',
        dot: 'bg-emerald-500'
      },
      saving: {
        badge: 'bg-indigo-50 text-indigo-800 border-indigo-200',
        dot: 'bg-indigo-500 animate-pulse'
      },
      local: {
        badge: 'bg-slate-100 text-slate-700 border-slate-300',
        dot: 'bg-slate-500'
      },
      offline: {
        badge: 'bg-amber-50 text-amber-800 border-amber-300',
        dot: 'bg-amber-500'
      },
      conflict: {
        badge: 'bg-orange-50 text-orange-800 border-orange-300',
        dot: 'bg-orange-500 animate-pulse'
      },
      error: {
        badge: 'bg-red-50 text-red-800 border-red-300',
        dot: 'bg-red-500'
      },
      idle: {
        badge: 'bg-slate-100 text-slate-600 border-slate-200',
        dot: 'bg-slate-400'
      }
    };

    const current = styles[status] || styles.idle;
    badge.className = `inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold border ${current.badge}`;
    dot.className = `w-2 h-2 rounded-full ${current.dot}`;
    text.textContent = message || 'Prêt';
  }

  _renderClassSelector(classes, activeClassId) {
    const select = this._el['active-class-select'];
    if (!classes.length) {
      select.innerHTML = '<option value="">Aucune classe</option>';
      select.disabled = true;
      return;
    }

    select.disabled = false;
    select.innerHTML = classes
      .map((cls) => {
        const selected = cls.id === activeClassId ? 'selected' : '';
        return `<option value="${escapeHtml(cls.id)}" ${selected}>${escapeHtml(cls.name)} (${cls.students.length} él.)</option>`;
      })
      .join('');
  }

  _renderBanner(activeClass) {
    const sorted = getLoggedSessionsDesc(activeClass.sessions);
    const latest = sorted[0] || null;

    if (!latest) {
      this._el['banner-date'].textContent = activeClass.name;
      this._el['banner-chapter'].classList.add('hidden');
      this._el['banner-stop-text'].textContent = 'Aucun arrêt de cours enregistré pour cette classe. Utilisez le bouton ci-contre à la fin de la séance.';
      this._el['banner-homework-wrap'].classList.add('hidden');
      return;
    }

    this._el['banner-date'].textContent = `${activeClass.name} • ${formatDateFr(latest.date)}`;

    if (latest.chapter) {
      this._el['banner-chapter'].textContent = latest.chapter;
      this._el['banner-chapter'].classList.remove('hidden');
    } else {
      this._el['banner-chapter'].classList.add('hidden');
    }

    this._el['banner-stop-text'].textContent = latest.stop || '—';

    if (latest.homework) {
      this._el['banner-homework-text'].textContent = latest.homework;
      this._el['banner-homework-wrap'].classList.remove('hidden');
    } else {
      this._el['banner-homework-wrap'].classList.add('hidden');
    }
  }

  _renderTabCounters(activeClass) {
    this._el['tab-students-count'].textContent = String(activeClass.students.length);
    this._el['tab-sessions-count'].textContent = String(getLoggedSessionsDesc(activeClass.sessions).length);
  }

  _renderStudentsGrid(activeClass) {
    const grid = this._el['students-grid'];
    const emptyBox = this._el['students-empty-state'];
    const emptyMsg = this._el['students-empty-message'];
    const emptyAddBtn = this._el['empty-add-students-btn'];

    this._updateStudentsEvalSummary(activeClass);

    const allStudents = activeClass.students;
    if (!allStudents.length) {
      grid.innerHTML = '';
      emptyMsg.textContent = `Aucun élève dans la classe ${activeClass.name} pour le moment.`;
      emptyAddBtn.classList.remove('hidden');
      emptyBox.classList.remove('hidden');
      return;
    }

    const query = this.studentFilter.trim().toLowerCase();
    const filtered = query
      ? allStudents.filter((s) => s.name.toLowerCase().includes(query) || (s.note || '').toLowerCase().includes(query))
      : allStudents;

    if (!filtered.length) {
      grid.innerHTML = '';
      emptyMsg.textContent = `Aucun élève ne correspond à « ${this.studentFilter} ».`;
      emptyAddBtn.classList.add('hidden');
      emptyBox.classList.remove('hidden');
      return;
    }

    emptyBox.classList.add('hidden');
    grid.innerHTML = filtered.map((student) => this._buildStudentCardHTML(student)).join('');
  }

  _buildStudentCardHTML(student) {
    const hasAlert = student.participation === 1 || student.implication === 1 || student.comportement === 1;
    const hasNote = Boolean(student.note && student.note.trim().length > 0);

    const criteriaRows = CRITERIA_META.map((crit) => {
      const currentVal = student[crit.key] || 0;
      const buttons = crit.levels
        .map((lvl) => {
          const isActive = currentVal === lvl.value;
          return `
            <button
              type="button"
              class="criterion-btn ${isActive ? 'is-active' : ''}"
              data-action="toggle-criterion"
              data-student-id="${escapeHtml(student.id)}"
              data-criterion="${crit.key}"
              data-level="${lvl.value}"
              aria-pressed="${isActive ? 'true' : 'false'}"
              title="${escapeHtml(crit.label)} : ${escapeHtml(lvl.title)} (cliquer à nouveau pour remettre à neutre)"
            >
              <span class="dot" aria-hidden="true"></span>
              <span class="text-xs sm:text-[13px]">${escapeHtml(lvl.short)}</span>
            </button>
          `;
        })
        .join('');

      return `
        <div class="space-y-1">
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold text-slate-600">${escapeHtml(crit.label)}</span>
          </div>
          <div class="criterion-segment-group" role="group" aria-label="${escapeHtml(crit.label)} pour ${escapeHtml(student.name)}">
            ${buttons}
          </div>
        </div>
      `;
    }).join('');

    const noteBadge = hasNote
      ? `
        <button
          type="button"
          data-action="open-note"
          data-student-id="${escapeHtml(student.id)}"
          class="w-full text-left mt-2 rounded-xl bg-indigo-50/90 border border-indigo-200 px-3 py-2 text-xs text-indigo-900 hover:bg-indigo-100 transition flex items-start gap-1.5"
          title="Cliquer pour modifier la note"
        >
          <span class="shrink-0" aria-hidden="true">💬</span>
          <span class="line-clamp-2 break-words font-medium">${escapeHtml(student.note)}</span>
        </button>
      `
      : '';

    const sexeBadge = student.sexe === 'F'
      ? '<span class="inline-flex items-center rounded-md bg-rose-50 border border-rose-200 px-1.5 py-0.5 text-[10px] font-bold text-rose-700 align-middle ml-1.5" title="Fille">F</span>'
      : student.sexe === 'M'
        ? '<span class="inline-flex items-center rounded-md bg-sky-50 border border-sky-200 px-1.5 py-0.5 text-[10px] font-bold text-sky-700 align-middle ml-1.5" title="Garçon">G</span>'
        : '';

    return `
      <article
        class="student-card bg-white rounded-2xl border ${hasAlert ? 'has-alert border-red-200' : 'border-slate-200'} p-4 shadow-sm flex flex-col justify-between gap-3"
        data-student-card-id="${escapeHtml(student.id)}"
      >
        <div>
          <div class="flex items-start justify-between gap-2">
            <h3 class="text-base font-bold text-slate-900 leading-snug break-words pt-1">${escapeHtml(student.name)}${sexeBadge}</h3>
            <button
              type="button"
              data-action="open-note"
              data-student-id="${escapeHtml(student.id)}"
              class="touch-target shrink-0 inline-flex items-center justify-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
                hasNote
                  ? 'border-indigo-300 bg-indigo-50 text-indigo-700 hover:bg-indigo-100'
                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100 hover:text-slate-900'
              }"
              title="${hasNote ? 'Modifier la note de l\'élève' : 'Ajouter une note à cet élève'}"
            >
              <span>Note</span>
              <span aria-hidden="true">💬</span>
            </button>
          </div>
          ${noteBadge}
        </div>

        <div class="space-y-2.5 pt-1">
          ${criteriaRows}
        </div>
      </article>
    `;
  }

  /**
   * Mise à jour DOM chirurgicale lors d'un tap sur un bouton de critère :
   * zéro reconstruction de grille, zéro perte de position de scroll sur iPad.
   */
  _patchCriterionDOM(activeClass, studentId, criterion, nextLevel) {
    if (!activeClass) return;
    const student = activeClass.students.find((s) => s.id === studentId);
    const effectiveLevel = student ? (student[criterion] || 0) : nextLevel;
    const card = this._el['students-grid'].querySelector(`[data-student-card-id="${CSS.escape(studentId)}"]`);
    if (card) {
      const buttons = card.querySelectorAll(`[data-action="toggle-criterion"][data-criterion="${criterion}"]`);
      buttons.forEach((btn) => {
        const lvl = Number(btn.dataset.level);
        const active = lvl === effectiveLevel;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });

      if (student) {
        const hasAlert = student.participation === 1 || student.implication === 1 || student.comportement === 1;
        card.classList.toggle('has-alert', hasAlert);
        card.classList.toggle('border-red-200', hasAlert);
        card.classList.toggle('border-slate-200', !hasAlert);
      }
    }
    this._updateStudentsEvalSummary(activeClass);
    if (this.activeTab === 'term' && this._el['term-include-current-checkbox']?.checked) {
      this._renderTermSummary(activeClass, store.getActiveTerm());
    }
  }

  _updateStudentsEvalSummary(activeClass) {
    const total = activeClass.students.length;
    const evaluated = activeClass.students.filter(
      (s) => s.participation > 0 || s.implication > 0 || s.comportement > 0
    ).length;
    const girls = activeClass.students.filter((s) => s.sexe === 'F').length;
    const boys = activeClass.students.filter((s) => s.sexe === 'M').length;
    const genderSuffix = (girls > 0 || boys > 0) ? ` • ${girls} F / ${boys} G` : '';
    this._el['students-eval-summary'].textContent = `${evaluated} / ${total} évalué${evaluated > 1 ? 's' : ''}${genderSuffix}`;
  }

  _renderChaptersDatalist() {
    const chapters = store.getActiveClassChapters();
    this._el['chapters-datalist'].innerHTML = chapters
      .map((ch) => `<option value="${escapeHtml(ch)}"></option>`)
      .join('');

    const wrap = this._el['chapters-quick-picks-wrap'];
    const picks = this._el['chapters-quick-picks'];
    if (!chapters.length) {
      wrap.classList.add('hidden');
      picks.innerHTML = '';
      return;
    }

    wrap.classList.remove('hidden');
    picks.innerHTML = chapters
      .map((ch) => `
        <button
          type="button"
          data-action="pick-chapter"
          data-chapter="${escapeHtml(ch)}"
          class="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-800 hover:bg-indigo-100 active:scale-[0.98] transition"
        >${escapeHtml(ch)}</button>
      `)
      .join('');
  }

  _renderSessionsList(activeClass) {
    const list = this._el['sessions-list'];
    const emptyBox = this._el['sessions-empty-state'];
    const emptyMsg = this._el['sessions-empty-message'];

    const sorted = getLoggedSessionsDesc(activeClass.sessions);
    const latestId = sorted[0]?.id || '';

    const query = this.sessionFilter.trim().toLowerCase();
    const filtered = query
      ? sorted.filter((s) =>
          (s.chapter || '').toLowerCase().includes(query) ||
          (s.stop || '').toLowerCase().includes(query) ||
          (s.homework || '').toLowerCase().includes(query) ||
          (s.date || '').includes(query)
        )
      : sorted;

    if (!filtered.length) {
      list.innerHTML = '';
      emptyMsg.textContent = query
        ? `Aucune séance trouvée pour « ${this.sessionFilter} ».`
        : `Aucune séance enregistrée pour ${activeClass.name}. Remplissez le formulaire pour noter votre premier arrêt de cours.`;
      emptyBox.classList.remove('hidden');
      return;
    }

    emptyBox.classList.add('hidden');
    list.innerHTML = filtered
      .map((sess) => {
        const isLatest = sess.id === latestId;
        return `
          <article class="bg-white rounded-2xl border ${isLatest ? 'border-indigo-300 ring-1 ring-indigo-100' : 'border-slate-200'} p-4 sm:p-5 shadow-sm space-y-2.5">
            <div class="flex flex-wrap items-start justify-between gap-2">
              <div class="flex flex-wrap items-center gap-2">
                <time datetime="${escapeHtml(sess.date)}" class="inline-flex items-center rounded-lg bg-slate-100 px-2.5 py-1 text-xs font-bold text-slate-700">
                  ${escapeHtml(formatDateFr(sess.date))}
                </time>
                ${isLatest ? '<span class="rounded-full bg-indigo-600 px-2.5 py-0.5 text-[11px] font-bold text-white">Dernier arrêt</span>' : ''}
                ${sess.chapter ? `<span class="rounded-lg bg-indigo-50 border border-indigo-100 px-2.5 py-1 text-xs font-semibold text-indigo-800">${escapeHtml(sess.chapter)}</span>` : ''}
              </div>

              <div class="flex items-center gap-1.5">
                <button
                  type="button"
                  data-action="edit-session"
                  data-session-id="${escapeHtml(sess.id)}"
                  class="touch-target rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-indigo-50 hover:text-indigo-700 hover:border-indigo-200 transition"
                >
                  Modifier
                </button>
                <button
                  type="button"
                  data-action="delete-session"
                  data-session-id="${escapeHtml(sess.id)}"
                  class="touch-target rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-red-50 hover:text-red-700 hover:border-red-200 transition"
                >
                  Supprimer
                </button>
              </div>
            </div>

            <p class="text-sm text-slate-800 whitespace-pre-line leading-relaxed break-words">${escapeHtml(sess.stop)}</p>

            ${sess.homework ? `
              <div class="rounded-xl bg-amber-50/80 border border-amber-200/80 px-3 py-2 text-xs text-amber-950 flex items-start gap-1.5">
                <span class="font-bold text-amber-800 shrink-0">Devoirs :</span>
                <span class="break-words">${escapeHtml(sess.homework)}</span>
              </div>
            ` : ''}
          </article>
        `;
      })
      .join('');
  }

  _renderTermControls(activeTerm) {
    if (this._el['active-term-select']) this._el['active-term-select'].value = activeTerm;
    if (this._el['term-panel-select']) this._el['term-panel-select'].value = activeTerm;
    if (this._el['tab-term-badge']) this._el['tab-term-badge'].textContent = activeTerm;
    if (this._el['archive-session-term-label']) {
      this._el['archive-session-term-label'].textContent = `Archiver la séance (${activeTerm})`;
    }
  }

  _buildTermLevelBadge(metric, isAlertWarning = false) {
    if (!metric || metric.total === 0) {
      return '<span class="text-xs text-slate-400 italic">Non évalué</span>';
    }
    const palette = {
      1: 'bg-red-50 text-red-700 border-red-200',
      2: 'bg-amber-50 text-amber-800 border-amber-200',
      3: 'bg-emerald-50 text-emerald-700 border-emerald-200'
    };
    const prefix = metric.level === 1 && isAlertWarning ? '⚠️ ' : '';
    const detail = `${metric.c3}×🟢 ${metric.c2}×🟡 ${metric.c1}×🔴`;
    return `
      <div class="flex flex-col items-start gap-0.5">
        <span class="inline-flex items-center rounded-lg border px-2 py-0.5 text-xs font-bold ${palette[metric.level] || ''}">
          ${prefix}${escapeHtml(metric.label)}
        </span>
        <span class="text-[11px] text-slate-400 font-medium" title="Répartition des séances archivées">${detail}</span>
      </div>
    `;
  }

  _renderTermSummary(activeClass, activeTerm) {
    const tbody = this._el['term-summary-tbody'];
    const emptyEl = this._el['term-empty-state'];
    const statsEl = this._el['term-summary-stats'];
    const includeCurrent = Boolean(this._el['term-include-current-checkbox']?.checked);

    if (!activeClass || !activeClass.students.length) {
      tbody.innerHTML = '';
      emptyEl.classList.remove('hidden');
      statsEl.textContent = 'Aucun élève dans cette classe.';
      return;
    }

    emptyEl.classList.add('hidden');
    let evaluatedCount = 0;
    let maxSessions = 0;
    let alertBavardages = 0;
    let alertImplication = 0;

    const rowsHtml = activeClass.students.map((stu) => {
      const summary = computeStudentTermSummary(stu, activeTerm, includeCurrent);
      if (summary.sessionsCount > 0) evaluatedCount += 1;
      if (summary.sessionsCount > maxSessions) maxSessions = summary.sessionsCount;
      if (summary.bavardages.level === 1) alertBavardages += 1;
      if (summary.implication.level === 1) alertImplication += 1;

      const sexeBadge = stu.sexe === 'F'
        ? '<span class="ml-1.5 inline-flex items-center rounded bg-rose-50 border border-rose-200 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">F</span>'
        : stu.sexe === 'M'
          ? '<span class="ml-1.5 inline-flex items-center rounded bg-sky-50 border border-sky-200 px-1.5 py-0.5 text-[10px] font-bold text-sky-700">G</span>'
          : '';

      const noteHtml = stu.note
        ? `<button type="button" data-action="open-note" data-student-id="${escapeHtml(stu.id)}" class="text-left text-xs text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg px-2.5 py-1 hover:bg-indigo-100 transition max-w-xs break-words">${escapeHtml(stu.note)}</button>`
        : `<button type="button" data-action="open-note" data-student-id="${escapeHtml(stu.id)}" class="text-xs text-slate-400 hover:text-indigo-600 underline">+ Ajouter</button>`;

      return `
        <tr class="hover:bg-slate-50/70 transition">
          <td class="px-4 py-3 font-semibold text-slate-900 whitespace-nowrap">${escapeHtml(stu.name)}${sexeBadge}</td>
          <td class="px-3 py-3 text-center">
            <span class="inline-flex items-center justify-center min-w-[28px] rounded-full ${summary.sessionsCount > 0 ? 'bg-indigo-50 text-indigo-700' : 'bg-slate-100 text-slate-400'} px-2 py-0.5 text-xs font-bold">${summary.sessionsCount}</span>
          </td>
          <td class="px-3 py-3">${this._buildTermLevelBadge(summary.bavardages, true)}</td>
          <td class="px-3 py-3">${this._buildTermLevelBadge(summary.implication, true)}</td>
          <td class="px-3 py-3">${this._buildTermLevelBadge(summary.participation, false)}</td>
          <td class="px-4 py-3">${noteHtml}</td>
        </tr>
      `;
    }).join('');

    tbody.innerHTML = rowsHtml;

    const termLabel = activeTerm === 'T1' ? 'Trimestre 1' : activeTerm === 'T2' ? 'Trimestre 2' : 'Trimestre 3';
    statsEl.textContent = `${activeClass.name} • ${termLabel} : ${evaluatedCount}/${activeClass.students.length} élève(s) avec suivi` +
      (maxSessions > 0 ? ` (jusqu'à ${maxSessions} séance${maxSessions > 1 ? 's' : ''})` : ' — cliquez sur « Archiver la séance » dans Suivi Rapide pour cumuler') +
      (alertBavardages > 0 || alertImplication > 0 ? ` • Alertes : ${alertBavardages} bavardages, ${alertImplication} implication` : '');
  }

  async _saveExportFile({ content, filename, mimeType, description, extension, pickerId = 'suivi-classes-exports' }) {
    if (typeof window.showSaveFilePicker === 'function') {
      try {
        const handle = await window.showSaveFilePicker({
          id: pickerId,
          suggestedName: filename,
          types: [{ description, accept: { [mimeType.split(';')[0]]: [extension] } }]
        });
        const writable = await handle.createWritable();
        await writable.write(content);
        await writable.close();
        this.showToast(`Fichier enregistré : ${handle.name || filename}`);
        return;
      } catch (pickerErr) {
        if (pickerErr?.name === 'AbortError') return;
      }
    }

    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    this.showToast(`Fichier téléchargé : ${filename}`);
  }

  // =========================================================================
  // MODALE GESTION DES CLASSES & ÉLÈVES
  // =========================================================================

  openClassesModal(subTab = 'classes') {
    this.editingClassId = null;
    this.editingStudentId = null;
    this.movingStudentId = null;
    this.editingSequenceName = null;
    this._clearPronotePreview();
    this._switchModalSubTab(subTab);
    this._renderClassesModalContent(store.getState());
    this._el['classes-modal'].classList.remove('hidden');
  }

  _switchModalSubTab(subTab) {
    this.activeModalSubTab = subTab;
    const activeCls = 'touch-target px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-indigo-600 text-white transition';
    const inactiveCls = 'touch-target px-4 py-2 rounded-xl text-xs sm:text-sm font-bold bg-white text-slate-600 border border-slate-200 hover:bg-slate-100 transition';

    this._el['modal-panel-classes'].classList.toggle('hidden', subTab !== 'classes');
    this._el['modal-panel-students'].classList.toggle('hidden', subTab !== 'students');
    this._el['modal-panel-sequences'].classList.toggle('hidden', subTab !== 'sequences');

    this._el['modal-tab-classes'].className = subTab === 'classes' ? activeCls : inactiveCls;
    this._el['modal-tab-students'].className = subTab === 'students' ? activeCls : inactiveCls;
    this._el['modal-tab-sequences'].className = subTab === 'sequences' ? activeCls : inactiveCls;
  }

  _renderClassesModalContent(snapshot) {
    const { data, activeClass } = snapshot;

    // 1. Liste des classes
    const classesList = this._el['modal-classes-list'];
    if (!data.classes.length) {
      classesList.innerHTML = '<p class="text-sm text-slate-500 italic">Aucune classe créée pour le moment.</p>';
    } else {
      classesList.innerHTML = data.classes
        .map((cls, idx) => {
          const isActive = cls.id === activeClass?.id;
          const isEditing = this.editingClassId === cls.id;
          const isFirst = idx === 0;
          const isLast = idx === data.classes.length - 1;

          if (isEditing) {
            return `
              <div class="flex flex-wrap items-center gap-2 rounded-2xl border border-indigo-300 bg-indigo-50/40 p-3">
                <input
                  type="text"
                  data-rename-class-input="${escapeHtml(cls.id)}"
                  value="${escapeHtml(cls.name)}"
                  class="flex-1 min-w-[150px] touch-target px-3 py-1.5 rounded-xl border border-indigo-300 bg-white text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
                <button type="button" data-action="save-rename-class" data-class-id="${escapeHtml(cls.id)}" class="touch-target rounded-xl bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700">Enregistrer</button>
                <button type="button" data-action="cancel-rename-class" class="touch-target rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50">Annuler</button>
              </div>
            `;
          }

          const loggedSessionsCount = getLoggedSessionsDesc(cls.sessions).length;
          const uniqueSeqCount = new Set(cls.sessions.map((s) => String(s.chapter || '').trim().toLowerCase()).filter(Boolean)).size;

          return `
            <div class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border ${isActive ? 'border-indigo-300 bg-indigo-50/50' : 'border-slate-200 bg-white'} p-3">
              <div class="flex items-center gap-2.5 min-w-0">
                <button type="button" data-action="select-class-modal" data-class-id="${escapeHtml(cls.id)}" class="text-left min-w-0">
                  <span class="text-sm font-bold text-slate-900">${escapeHtml(cls.name)}</span>
                  ${isActive ? '<span class="ml-2 rounded-full bg-indigo-600 px-2 py-0.5 text-[10px] font-bold uppercase text-white">Active</span>' : ''}
                  <span class="block text-xs text-slate-500">${cls.students.length} élève${cls.students.length > 1 ? 's' : ''} • ${uniqueSeqCount} séquence${uniqueSeqCount > 1 ? 's' : ''} • ${loggedSessionsCount} séance${loggedSessionsCount > 1 ? 's' : ''}</span>
                </button>
              </div>
              <div class="flex items-center gap-1.5">
                <button type="button" data-action="move-class-up" data-class-id="${escapeHtml(cls.id)}" ${isFirst ? 'disabled' : ''} class="touch-target rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-35 disabled:cursor-not-allowed" title="Monter cette classe" aria-label="Monter cette classe">↑</button>
                <button type="button" data-action="move-class-down" data-class-id="${escapeHtml(cls.id)}" ${isLast ? 'disabled' : ''} class="touch-target rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-50 disabled:opacity-35 disabled:cursor-not-allowed" title="Descendre cette classe" aria-label="Descendre cette classe">↓</button>
                <button type="button" data-action="start-rename-class" data-class-id="${escapeHtml(cls.id)}" class="touch-target rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50">Renommer</button>
                <button type="button" data-action="delete-class" data-class-id="${escapeHtml(cls.id)}" class="touch-target rounded-xl border border-red-200 bg-white px-3 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50">Supprimer</button>
              </div>
            </div>
          `;
        })
        .join('');
    }

    // 2. Sélecteur de classe source pour la duplication annuelle
    const dupForm = this._el['duplicate-structure-form'];
    const dupSelect = this._el['duplicate-source-select'];
    dupForm.classList.toggle('hidden', data.classes.length === 0);
    if (data.classes.length > 0) {
      const prevVal = dupSelect.value;
      dupSelect.innerHTML = data.classes
        .map((cls) => {
          const seqCount = new Set(cls.sessions.map((s) => String(s.chapter || '').trim().toLowerCase()).filter(Boolean)).size;
          return `<option value="${escapeHtml(cls.id)}">${escapeHtml(cls.name)} (${seqCount} séquence${seqCount > 1 ? 's' : ''})</option>`;
        })
        .join('');
      if (data.classes.some((c) => c.id === prevVal)) {
        dupSelect.value = prevVal;
      } else if (activeClass) {
        dupSelect.value = activeClass.id;
      }
    }

    // 3. Sélecteurs de classe dans les sous-onglets Élèves & Séquences
    const classOptionsHtml = data.classes.length
      ? data.classes
          .map((cls) => `<option value="${escapeHtml(cls.id)}" ${cls.id === activeClass?.id ? 'selected' : ''}>${escapeHtml(cls.name)} (${cls.students.length} él.)</option>`)
          .join('')
      : '<option value="">Créez d\'abord une classe</option>';

    for (const selectId of ['modal-students-class-select', 'modal-sequences-class-select']) {
      const sel = this._el[selectId];
      sel.innerHTML = classOptionsHtml;
      sel.disabled = data.classes.length === 0;
    }

    // 4. Sous-onglet Élèves (ajout, import, renommage, changement de classe, suppression)
    const studentsList = this._el['modal-students-list'];
    const studentsCount = this._el['modal-students-count'];
    const otherClasses = data.classes.filter((c) => c.id !== activeClass?.id);

    if (!activeClass) {
      studentsCount.textContent = '0';
      studentsList.innerHTML = '<p class="text-sm text-slate-500 italic">Créez d\'abord une classe dans l\'onglet « 1. Classes &amp; Archivage ».</p>';
    } else {
      studentsCount.textContent = String(activeClass.students.length);

      if (!activeClass.students.length) {
        studentsList.innerHTML = '<p class="text-sm text-slate-500 italic">Aucun élève inscrit. Ajoutez un élève ou collez votre liste ci-dessus.</p>';
      } else {
        studentsList.innerHTML = activeClass.students
          .map((stu) => {
            if (this.editingStudentId === stu.id) {
              return `
                <div class="flex flex-wrap items-center gap-2 rounded-xl border border-indigo-300 bg-indigo-50/40 p-2">
                  <input
                    type="text"
                    data-rename-student-input="${escapeHtml(stu.id)}"
                    value="${escapeHtml(stu.name)}"
                    class="flex-1 min-w-[150px] touch-target px-3 py-1.5 rounded-lg border border-indigo-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <select data-rename-student-sexe="${escapeHtml(stu.id)}" aria-label="Sexe" class="touch-target rounded-lg border border-indigo-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700">
                    <option value="" ${!stu.sexe ? 'selected' : ''}>—</option>
                    <option value="F" ${stu.sexe === 'F' ? 'selected' : ''}>Fille (F)</option>
                    <option value="M" ${stu.sexe === 'M' ? 'selected' : ''}>Garçon (G)</option>
                  </select>
                  <button type="button" data-action="save-rename-student" data-student-id="${escapeHtml(stu.id)}" class="touch-target rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white">OK</button>
                  <button type="button" data-action="cancel-rename-student" class="touch-target rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600">Annuler</button>
                </div>
              `;
            }

            if (this.movingStudentId === stu.id && otherClasses.length > 0) {
              const targetOpts = otherClasses
                .map((c) => `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)}</option>`)
                .join('');
              return `
                <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-300 bg-amber-50/60 p-2.5">
                  <span class="text-sm font-semibold text-slate-900 truncate">Déplacer « ${escapeHtml(stu.name)} » vers :</span>
                  <div class="flex flex-wrap items-center gap-1.5">
                    <select data-move-student-select="${escapeHtml(stu.id)}" class="touch-target rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500">
                      ${targetOpts}
                    </select>
                    <button type="button" data-action="confirm-move-student" data-student-id="${escapeHtml(stu.id)}" class="touch-target rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700">Déplacer</button>
                    <button type="button" data-action="cancel-move-student" class="touch-target rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600">Annuler</button>
                  </div>
                </div>
              `;
            }

            const rowSexeBadge = stu.sexe === 'F'
              ? '<span class="ml-1.5 inline-flex items-center rounded bg-rose-50 border border-rose-200 px-1.5 py-0.5 text-[10px] font-bold text-rose-700">F</span>'
              : stu.sexe === 'M'
                ? '<span class="ml-1.5 inline-flex items-center rounded bg-sky-50 border border-sky-200 px-1.5 py-0.5 text-[10px] font-bold text-sky-700">G</span>'
                : '';

            return `
              <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
                <span class="text-sm font-medium text-slate-800 truncate">${escapeHtml(stu.name)}${rowSexeBadge}</span>
                <div class="flex flex-wrap items-center gap-1 shrink-0">
                  ${otherClasses.length > 0 ? `<button type="button" data-action="start-move-student" data-student-id="${escapeHtml(stu.id)}" class="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50" title="Transférer cet élève vers une autre classe">Changer de classe</button>` : ''}
                  <button type="button" data-action="start-rename-student" data-student-id="${escapeHtml(stu.id)}" class="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100">Renommer</button>
                  <button type="button" data-action="delete-student" data-student-id="${escapeHtml(stu.id)}" class="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50">Enlever</button>
                </div>
              </div>
            `;
          })
          .join('');
      }
    }

    // 5. Sous-onglet Séquences / Chapitres
    const seqList = this._el['modal-sequences-list'];
    const seqCount = this._el['modal-sequences-count'];

    if (!activeClass) {
      seqCount.textContent = '0';
      seqList.innerHTML = '<p class="text-sm text-slate-500 italic">Créez d\'abord une classe dans l\'onglet « 1. Classes &amp; Archivage ».</p>';
      return;
    }

    const sequences = store.getActiveClassSequences();
    seqCount.textContent = String(sequences.length);

    if (!sequences.length) {
      seqList.innerHTML = '<p class="text-sm text-slate-500 italic">Aucune séquence enregistrée pour cette classe. Ajoutez vos chapitres ci-dessus pour les avoir en accès rapide.</p>';
      return;
    }

    seqList.innerHTML = sequences
      .map((seq) => {
        if (this.editingSequenceName && this.editingSequenceName.toLowerCase() === seq.name.toLowerCase()) {
          return `
            <div class="flex flex-wrap items-center gap-2 rounded-xl border border-indigo-300 bg-indigo-50/40 p-2">
              <input
                type="text"
                data-rename-sequence-input="${escapeHtml(seq.name)}"
                value="${escapeHtml(seq.name)}"
                class="flex-1 min-w-[160px] touch-target px-3 py-1.5 rounded-lg border border-indigo-300 bg-white text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500"
              />
              <button type="button" data-action="save-rename-sequence" data-sequence-name="${escapeHtml(seq.name)}" class="touch-target rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white">OK</button>
              <button type="button" data-action="cancel-rename-sequence" class="touch-target rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-600">Annuler</button>
            </div>
          `;
        }

        const badge = seq.loggedCount > 0
          ? `<span class="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">${seq.loggedCount} séance${seq.loggedCount > 1 ? 's' : ''}</span>`
          : '<span class="rounded-full bg-slate-100 border border-slate-200 px-2 py-0.5 text-[11px] font-semibold text-slate-600">Planifiée</span>';

        return `
          <div class="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
            <div class="flex flex-wrap items-center gap-2 min-w-0">
              <span class="text-sm font-medium text-slate-800 break-words">${escapeHtml(seq.name)}</span>
              ${badge}
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <button type="button" data-action="start-rename-sequence" data-sequence-name="${escapeHtml(seq.name)}" class="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100">Renommer</button>
              <button type="button" data-action="delete-sequence" data-sequence-name="${escapeHtml(seq.name)}" class="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50">Retirer</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  _clearPronotePreview() {
    this._pendingPronoteImport = null;
    if (this._el['pronote-csv-preview']) {
      this._el['pronote-csv-preview'].classList.add('hidden');
    }
    if (this._el['pronote-csv-input']) {
      this._el['pronote-csv-input'].value = '';
    }
  }

  _renderPronotePreview(parsed) {
    const { records, detectedLabels, encoding, delimiter, hasClassColumn, classSummary } = parsed;
    const delimLabel = delimiter === ';' ? 'point-virgule' : delimiter === '\t' ? 'tabulation' : 'virgule';

    this._el['pronote-csv-summary'].textContent = `${records.length} élève${records.length > 1 ? 's' : ''} détecté${records.length > 1 ? 's' : ''}` +
      (classSummary.length > 0 ? ` dans ${classSummary.length} classe${classSummary.length > 1 ? 's' : ''}` : '');

    this._el['pronote-csv-meta'].textContent = `Colonnes : ${detectedLabels.join(', ')} • ${encoding} (${delimLabel})`;

    this._el['pronote-csv-classes-pills'].innerHTML = classSummary.length > 0
      ? classSummary
          .map((c) => `<span class="rounded-full bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 text-[11px] font-semibold text-indigo-800">${escapeHtml(c.name)} : ${c.count}</span>`)
          .join('')
      : '<span class="text-[11px] text-amber-700">Aucune colonne « Classe » détectée : les élèves seront ajoutés à la classe active.</span>';

    const sample = records.slice(0, 5);
    this._el['pronote-csv-sample-rows'].innerHTML = sample
      .map((r) => `
        <tr>
          <td class="px-2.5 py-1.5 font-semibold">${escapeHtml(r.lastName || r.name)}</td>
          <td class="px-2.5 py-1.5">${escapeHtml(r.firstName || '—')}</td>
          <td class="px-2.5 py-1.5">${escapeHtml(r.className || 'Classe active')}</td>
          <td class="px-2.5 py-1.5">${r.sexe === 'F' ? 'F' : r.sexe === 'M' ? 'G' : '—'}</td>
        </tr>
      `)
      .join('') + (records.length > 5
        ? `<tr><td colspan="4" class="px-2.5 py-1.5 text-center text-[11px] text-slate-400 italic">… et ${records.length - 5} autre${records.length - 5 > 1 ? 's' : ''} élève${records.length - 5 > 1 ? 's' : ''}</td></tr>`
        : '');

    this._el['pronote-use-classes-wrap'].classList.toggle('hidden', !hasClassColumn);
    this._el['pronote-use-classes-checkbox'].checked = hasClassColumn;
    this._el['pronote-csv-preview'].classList.remove('hidden');
  }

  // =========================================================================
  // MODALE NOTE INDIVIDUELLE & MODALE CONFIRMATION & TOASTS
  // =========================================================================

  openNoteModal(studentId) {
    const active = store.getActiveClass();
    const student = active?.students.find((s) => s.id === studentId);
    if (!student) return;

    this._el['note-modal-student-id'].value = student.id;
    this._el['note-modal-student-name'].textContent = `${student.name} — ${active.name}`;
    this._el['note-modal-textarea'].value = student.note || '';
    this._el['note-modal'].classList.remove('hidden');
    setTimeout(() => this._el['note-modal-textarea'].focus(), 50);
  }

  closeModal(modalId) {
    const el = this._el[modalId];
    if (el) el.classList.add('hidden');
    if (modalId === 'confirm-modal' && this._confirmResolver) {
      const resolve = this._confirmResolver;
      this._confirmResolver = null;
      resolve(false);
    }
  }

  closeAllModals() {
    this.closeModal('classes-modal');
    this.closeModal('note-modal');
    this.closeModal('confirm-modal');
  }

  /**
   * Boîte de confirmation personnalisée accessible (remplace window.confirm).
   * @returns {Promise<boolean>}
   */
  confirmDialog({ title, message, confirmLabel = 'Confirmer', variant = 'danger' }) {
    this._el['confirm-modal-title'].textContent = title;
    this._el['confirm-modal-message'].textContent = message;
    this._el['confirm-modal-ok-btn'].textContent = confirmLabel;

    const okBtn = this._el['confirm-modal-ok-btn'];
    const iconBox = this._el['confirm-modal-icon'];

    if (variant === 'warning') {
      okBtn.className = 'touch-target rounded-xl bg-amber-600 px-5 py-2 text-sm font-semibold text-white hover:bg-amber-700 transition';
      iconBox.className = 'w-10 h-10 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0';
    } else if (variant === 'primary') {
      okBtn.className = 'touch-target rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white hover:bg-indigo-700 transition';
      iconBox.className = 'w-10 h-10 rounded-2xl bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0';
    } else {
      okBtn.className = 'touch-target rounded-xl bg-red-600 px-5 py-2 text-sm font-semibold text-white hover:bg-red-700 transition';
      iconBox.className = 'w-10 h-10 rounded-2xl bg-red-100 text-red-700 flex items-center justify-center shrink-0';
    }

    this._el['confirm-modal'].classList.remove('hidden');

    return new Promise((resolve) => {
      this._confirmResolver = resolve;
    });
  }

  showToast(message, type = 'success') {
    const container = this._el['toast-container'];
    const palette = {
      success: 'bg-slate-900 text-white border-slate-700',
      error: 'bg-red-700 text-white border-red-800',
      info: 'bg-indigo-700 text-white border-indigo-800'
    };

    const toast = document.createElement('div');
    toast.className = `toast-item pointer-events-auto rounded-2xl border px-4 py-3 text-sm font-medium shadow-lg ${palette[type] || palette.success}`;
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transition = 'opacity 0.2s ease';
      setTimeout(() => toast.remove(), 220);
    }, 3200);
  }

  // =========================================================================
  // CHANGEMENT D'ONGLET & FORMULAIRE CAHIER DE BORD
  // =========================================================================

  switchTab(tab) {
    this.activeTab = tab;
    const isStudents = tab === 'students';
    const isLogbook = tab === 'logbook';
    const isTerm = tab === 'term';

    this._el['tab-btn-students'].setAttribute('aria-selected', String(isStudents));
    this._el['tab-btn-logbook'].setAttribute('aria-selected', String(isLogbook));
    this._el['tab-btn-term'].setAttribute('aria-selected', String(isTerm));

    this._el['tab-panel-students'].classList.toggle('hidden', !isStudents);
    this._el['tab-panel-logbook'].classList.toggle('hidden', !isLogbook);
    this._el['tab-panel-term'].classList.toggle('hidden', !isTerm);

    if (isTerm) {
      const active = store.getActiveClass();
      if (active) this._renderTermSummary(active, store.getActiveTerm());
    }
  }

  _resetSessionForm() {
    this._el['session-edit-id'].value = '';
    this._el['session-date'].value = getTodayISO();
    this._el['session-chapter'].value = '';
    this._el['session-stop'].value = '';
    this._el['session-homework'].value = '';
    this._el['session-form-title'].textContent = 'Enregistrer une séance';
    this._el['session-submit-btn'].textContent = 'Enregistrer la séance';
    this._el['session-cancel-edit-btn'].classList.add('hidden');
  }

  _startEditSession(sessionId) {
    const active = store.getActiveClass();
    const sess = active?.sessions.find((s) => s.id === sessionId);
    if (!sess) return;

    this._el['session-edit-id'].value = sess.id;
    this._el['session-date'].value = sess.date;
    this._el['session-chapter'].value = sess.chapter;
    this._el['session-stop'].value = sess.stop;
    this._el['session-homework'].value = sess.homework;
    this._el['session-form-title'].textContent = 'Modifier la séance';
    this._el['session-submit-btn'].textContent = 'Mettre à jour la séance';
    this._el['session-cancel-edit-btn'].classList.remove('hidden');

    this._el['session-form'].scrollIntoView({ behavior: 'smooth', block: 'center' });
    this._el['session-stop'].focus();
  }

  // =========================================================================
  // BRANCHEMENT DES ÉVÉNEMENTS
  // =========================================================================

  _bindAuthEvents() {
    this._el['auth-toggle-token-btn'].addEventListener('click', () => {
      const input = this._el['auth-gh-token'];
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      this._el['auth-toggle-token-btn'].textContent = showing ? 'Voir' : 'Masquer';
    });

    this._el['auth-form'].addEventListener('submit', async (event) => {
      event.preventDefault();
      this.clearAuthError();
      const owner = this._el['auth-gh-owner'].value.trim();
      const repo = this._el['auth-gh-repo'].value.trim();
      const token = this._el['auth-gh-token'].value.trim();

      if (!owner || !repo || !token) {
        this.showAuthError({
          title: 'Champs incomplets',
          detail: 'Veuillez renseigner votre compte GitHub, le nom de votre dépôt privé et votre jeton d\'accès personnel.'
        });
        return;
      }

      await this._handlers.onGitHubLogin({ owner, repo, token });
    });

    this._el['local-mode-btn'].addEventListener('click', () => {
      this.clearAuthError();
      this._handlers.onLocalMode();
    });
  }

  _bindHeaderEvents() {
    this._el['active-class-select'].addEventListener('change', (e) => {
      this.studentFilter = '';
      this.sessionFilter = '';
      this._el['student-search-input'].value = '';
      this._el['session-search-input'].value = '';
      this._resetSessionForm();
      store.selectClass(e.target.value);
    });

    this._el['manage-classes-btn'].addEventListener('click', () => this.openClassesModal('classes'));
    this._el['refresh-github-btn'].addEventListener('click', async () => {
      await this._handlers.onRefreshGitHub();
    });
    this._el['empty-create-class-btn'].addEventListener('click', () => this.openClassesModal('classes'));
    this._el['empty-import-pronote-btn'].addEventListener('click', () => {
      this.openClassesModal('students');
      setTimeout(() => this._el['pronote-csv-btn'].focus(), 100);
    });

    // Export JSON horodaté (avec sélecteur natif pour cibler le dossier sauvegardes/ sur PC)
    this._el['export-json-btn'].addEventListener('click', async () => {
      try {
        const jsonStr = store.exportJSON();
        const filename = `sauvegarde-suivi-classes_${getTimestampForFilename()}.json`;

        if (typeof window.showSaveFilePicker === 'function') {
          try {
            const handle = await window.showSaveFilePicker({
              id: 'suivi-classes-backups',
              suggestedName: filename,
              types: [
                {
                  description: 'Sauvegarde JSON (Tableau de Bord Enseignant)',
                  accept: { 'application/json': ['.json'] }
                }
              ]
            });
            const writable = await handle.createWritable();
            await writable.write(jsonStr);
            await writable.close();
            this.showToast(`Sauvegarde enregistrée : ${handle.name || filename}`);
            return;
          } catch (pickerErr) {
            if (pickerErr?.name === 'AbortError') return;
            // Repli transparent vers le téléchargement classique si le picker n'est pas autorisé (ex. file:// ou navigateur)
          }
        }

        const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
        this.showToast(`Sauvegarde téléchargée : ${filename}`);
      } catch (err) {
        this.showToast(err.message || 'Erreur lors de l\'export JSON.', 'error');
      }
    });

    // Import JSON
    this._el['import-json-btn'].addEventListener('click', () => {
      this._el['import-json-input'].value = '';
      this._el['import-json-input'].click();
    });

    this._el['import-json-input'].addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;

      try {
        const text = await file.text();
        const preview = validateAndNormalizeData(JSON.parse(text));
        const totalStudents = preview.classes.reduce((acc, c) => acc + c.students.length, 0);
        const totalSessions = preview.classes.reduce((acc, c) => acc + c.sessions.length, 0);

        const ok = await this.confirmDialog({
          title: 'Importer cette sauvegarde JSON ?',
          message: `Le fichier contient ${preview.classes.length} classe(s), ${totalStudents} élève(s) et ${totalSessions} séance(s). Cette action remplacera vos données actuelles.`,
          confirmLabel: 'Importer et remplacer',
          variant: 'warning'
        });

        if (!ok) return;

        store.importJSON(text);
        this._resetSessionForm();
        this.showToast(`Sauvegarde importée (${preview.classes.length} classes).`);
      } catch (err) {
        this.showToast(err.message || 'Fichier JSON invalide ou incompatible.', 'error');
      }
    });

    // Déconnexion
    this._el['signout-btn'].addEventListener('click', async () => {
      await this._handlers.onSignOut();
    });
  }

  _bindTabsAndBannerEvents() {
    this._el['tab-btn-students'].addEventListener('click', () => this.switchTab('students'));
    this._el['tab-btn-logbook'].addEventListener('click', () => this.switchTab('logbook'));
    this._el['tab-btn-term'].addEventListener('click', () => this.switchTab('term'));

    // Bouton rapide "+ Noter l'arrêt du jour" sur le bandeau permanent
    this._el['quick-add-stop-btn'].addEventListener('click', () => {
      this.switchTab('logbook');
      this._resetSessionForm();
      this._el['session-date'].value = getTodayISO();

      // Pré-propose le dernier chapitre connu en placeholder utile sans forcer
      const chapters = store.getActiveClassChapters();
      if (chapters.length > 0 && !this._el['session-chapter'].value) {
        this._el['session-chapter'].value = chapters[0];
      }

      this._el['session-form'].scrollIntoView({ behavior: 'smooth', block: 'center' });
      setTimeout(() => this._el['session-stop'].focus(), 180);
    });
  }

  _bindStudentsEvents() {
    this._el['student-search-input'].addEventListener('input', (e) => {
      this.studentFilter = e.target.value;
      const active = store.getActiveClass();
      if (active) this._renderStudentsGrid(active);
    });

    this._el['empty-add-students-btn'].addEventListener('click', () => {
      this.openClassesModal('students');
    });

    // Délégation d'événements pour tous les boutons de la grille élèves
    this._el['students-grid'].addEventListener('click', (e) => {
      const target = e.target.closest('[data-action]');
      if (!target) return;

      const { action, studentId, criterion, level } = target.dataset;
      if (action === 'toggle-criterion') {
        store.toggleStudentCriterion(studentId, criterion, Number(level));
      } else if (action === 'open-note') {
        this.openNoteModal(studentId);
      }
    });

    // Sélecteur de trimestre dans Suivi Rapide
    this._el['active-term-select'].addEventListener('change', (e) => {
      store.setActiveTerm(e.target.value);
    });

    // Archiver la séance dans le cumul du trimestre puis réinitialiser les pastilles du jour
    this._el['archive-session-term-btn'].addEventListener('click', async () => {
      const active = store.getActiveClass();
      if (!active || !active.students.length) {
        this.showToast('Aucun élève dans cette classe.', 'info');
        return;
      }

      const evaluatedCount = active.students.filter(
        (s) => s.participation > 0 || s.implication > 0 || s.comportement > 0
      ).length;

      if (evaluatedCount === 0) {
        this.showToast('Aucune pastille renseignée sur cette séance à archiver.', 'info');
        return;
      }

      const term = store.getActiveTerm();
      const termLabel = term === 'T1' ? 'Trimestre 1' : term === 'T2' ? 'Trimestre 2' : 'Trimestre 3';

      const ok = await this.confirmDialog({
        title: `Archiver cette séance dans le ${termLabel} ?`,
        message: `Les pastilles de ${evaluatedCount} élève(s) de ${active.name} seront cumulées dans le bilan du ${termLabel}, puis remises à zéro pour préparer le prochain cours. Les notes individuelles et le cahier de bord sont conservés.`,
        confirmLabel: `Archiver dans ${term}`,
        variant: 'primary'
      });

      if (!ok) return;
      const result = store.archiveActiveSessionToTerm(term);
      this.showToast(`Séance archivée dans ${result.term} (${result.archivedStudentsCount} élève(s)) et pastilles remises à zéro.`);
    });

    // Réinitialiser les pastilles de la séance (sans archiver)
    this._el['reset-session-criteria-btn'].addEventListener('click', async () => {
      const active = store.getActiveClass();
      if (!active || !active.students.length) {
        this.showToast('Aucun élève à réinitialiser dans cette classe.', 'info');
        return;
      }

      const ok = await this.confirmDialog({
        title: 'Réinitialiser sans archiver ?',
        message: `Les 3 critères (Participation, Implication, Bavardages) de tous les élèves de ${active.name} repasseront à zéro SANS être ajoutés au bilan trimestriel. Les notes individuelles et le cahier de bord seront conservés.`,
        confirmLabel: 'Réinitialiser sans archiver',
        variant: 'warning'
      });

      if (!ok) return;
      store.resetActiveClassCriteria();
      this.showToast(`Pastilles réinitialisées pour ${active.name}.`);
    });
  }

  _bindTermEvents() {
    this._el['term-panel-select'].addEventListener('change', (e) => {
      store.setActiveTerm(e.target.value);
    });

    this._el['term-include-current-checkbox'].addEventListener('change', () => {
      const active = store.getActiveClass();
      if (active) this._renderTermSummary(active, store.getActiveTerm());
    });

    // Clic sur une observation dans le tableau Bilan pour éditer la note directement
    this._el['term-summary-tbody'].addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action="open-note"]');
      if (!btn) return;
      this.openNoteModal(btn.dataset.studentId);
    });

    // Export Bulletins JSON (classe active)
    this._el['export-bulletins-class-json-btn'].addEventListener('click', async () => {
      const active = store.getActiveClass();
      if (!active) return;
      try {
        const term = store.getActiveTerm();
        const includeCurrentSession = this._el['term-include-current-checkbox'].checked;
        const safeClass = active.name.replace(/[^a-zA-Z0-9_-]+/g, '_');
        const content = store.exportBulletinsJSON({ term, scope: 'active', includeCurrentSession });
        await this._saveExportFile({
          content,
          filename: `suivi-bulletins_${term}_${safeClass}_${getTimestampForFilename()}.json`,
          mimeType: 'application/json;charset=utf-8',
          description: 'Export Bulletins JSON (Appréciations Collège • Pronote)',
          extension: '.json',
          pickerId: 'suivi-classes-bulletins'
        });
      } catch (err) {
        this.showToast(err.message || 'Erreur lors de l\'export Bulletins.', 'error');
      }
    });

    // Export Bulletins JSON (toutes les classes)
    this._el['export-bulletins-all-json-btn'].addEventListener('click', async () => {
      try {
        const term = store.getActiveTerm();
        const includeCurrentSession = this._el['term-include-current-checkbox'].checked;
        const content = store.exportBulletinsJSON({ term, scope: 'all', includeCurrentSession });
        await this._saveExportFile({
          content,
          filename: `suivi-bulletins_${term}_TOUTES-CLASSES_${getTimestampForFilename()}.json`,
          mimeType: 'application/json;charset=utf-8',
          description: 'Export Bulletins JSON (Toutes les classes)',
          extension: '.json',
          pickerId: 'suivi-classes-bulletins'
        });
      } catch (err) {
        this.showToast(err.message || 'Erreur lors de l\'export Bulletins.', 'error');
      }
    });

    // Export Bilan CSV Excel (classe active)
    this._el['export-bulletins-class-csv-btn'].addEventListener('click', async () => {
      const active = store.getActiveClass();
      if (!active) return;
      try {
        const term = store.getActiveTerm();
        const includeCurrentSession = this._el['term-include-current-checkbox'].checked;
        const safeClass = active.name.replace(/[^a-zA-Z0-9_-]+/g, '_');
        const content = store.exportBulletinsCSV({ term, scope: 'active', includeCurrentSession });
        await this._saveExportFile({
          content,
          filename: `bilan-trimestriel_${term}_${safeClass}_${getTimestampForFilename()}.csv`,
          mimeType: 'text/csv;charset=utf-8',
          description: 'Tableau CSV Bilan Trimestriel (Excel)',
          extension: '.csv',
          pickerId: 'suivi-classes-bulletins'
        });
      } catch (err) {
        this.showToast(err.message || 'Erreur lors de l\'export CSV.', 'error');
      }
    });

    // Réinitialiser les statistiques du trimestre pour la classe active
    this._el['reset-term-stats-btn'].addEventListener('click', async () => {
      const active = store.getActiveClass();
      if (!active) return;
      const term = store.getActiveTerm();
      const termLabel = term === 'T1' ? 'Trimestre 1' : term === 'T2' ? 'Trimestre 2' : 'Trimestre 3';

      const ok = await this.confirmDialog({
        title: `Réinitialiser le ${termLabel} de ${active.name} ?`,
        message: `Tous les cumuls de séances archivées du ${termLabel} pour ${active.name} seront remis à zéro. Les autres trimestres, les élèves et le cahier de bord ne seront pas touchés.`,
        confirmLabel: `Réinitialiser ${term}`,
        variant: 'danger'
      });

      if (!ok) return;
      store.resetTermStats(term, { allClasses: false });
      this.showToast(`Cumuls du ${termLabel} réinitialisés pour ${active.name}.`);
    });
  }

  _bindLogbookEvents() {
    this._el['session-form'].addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        const { isEdit } = store.saveSession({
          id: this._el['session-edit-id'].value,
          date: this._el['session-date'].value,
          chapter: this._el['session-chapter'].value,
          stop: this._el['session-stop'].value,
          homework: this._el['session-homework'].value
        });
        this._resetSessionForm();
        this.showToast(isEdit ? 'Séance mise à jour.' : 'Séance enregistrée dans le cahier de bord.');
      } catch (err) {
        this.showToast(err.message, 'error');
      }
    });

    this._el['session-cancel-edit-btn'].addEventListener('click', () => {
      this._resetSessionForm();
    });

    // Clic rapide sur une pastille de séquence dans le Cahier de bord
    this._el['chapters-quick-picks'].addEventListener('click', (e) => {
      const btn = e.target.closest('[data-action="pick-chapter"]');
      if (!btn) return;
      this._el['session-chapter'].value = btn.dataset.chapter || '';
      this._el['session-stop'].focus();
    });

    this._el['manage-sequences-shortcut-btn'].addEventListener('click', () => {
      this.openClassesModal('sequences');
    });

    this._el['session-search-input'].addEventListener('input', (e) => {
      this.sessionFilter = e.target.value;
      const active = store.getActiveClass();
      if (active) this._renderSessionsList(active);
    });

    this._el['sessions-list'].addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const { action, sessionId } = btn.dataset;

      if (action === 'edit-session') {
        this._startEditSession(sessionId);
      } else if (action === 'delete-session') {
        const ok = await this.confirmDialog({
          title: 'Supprimer cette séance ?',
          message: 'Cette entrée sera définitivement retirée de l\'historique du cahier de bord.',
          confirmLabel: 'Supprimer',
          variant: 'danger'
        });
        if (!ok) return;
        if (this._el['session-edit-id'].value === sessionId) {
          this._resetSessionForm();
        }
        store.deleteSession(sessionId);
        this.showToast('Séance supprimée.');
      }
    });
  }

  _bindModalEvents() {
    // Fermeture via boutons data-close-modal ou clic sur l'arrière-plan
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => this.closeModal(btn.dataset.closeModal));
    });

    ['classes-modal', 'note-modal', 'confirm-modal'].forEach((modalId) => {
      this._el[modalId].addEventListener('click', (e) => {
        if (e.target === this._el[modalId]) {
          this.closeModal(modalId);
        }
      });
    });

    // Touche Échap pour fermer la modale active
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (!this._el['confirm-modal'].classList.contains('hidden')) {
        this.closeModal('confirm-modal');
      } else if (!this._el['note-modal'].classList.contains('hidden')) {
        this.closeModal('note-modal');
      } else if (!this._el['classes-modal'].classList.contains('hidden')) {
        this.closeModal('classes-modal');
      }
    });

    // Sous-onglets modale classes / élèves / séquences
    this._el['modal-tab-classes'].addEventListener('click', () => this._switchModalSubTab('classes'));
    this._el['modal-tab-students'].addEventListener('click', () => {
      this._switchModalSubTab('students');
      this._renderClassesModalContent(store.getState());
    });
    this._el['modal-tab-sequences'].addEventListener('click', () => {
      this._switchModalSubTab('sequences');
      this._renderClassesModalContent(store.getState());
    });

    // Changement de classe directement depuis les sous-onglets Élèves / Séquences de la modale
    for (const selectId of ['modal-students-class-select', 'modal-sequences-class-select']) {
      this._el[selectId].addEventListener('change', (e) => {
        this.editingStudentId = null;
        this.movingStudentId = null;
        this.editingSequenceName = null;
        store.selectClass(e.target.value);
      });
    }

    // Ajout rapide d'un élève unique (avec sexe optionnel)
    this._el['add-single-student-form'].addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        const student = store.addStudent(
          this._el['single-student-name'].value,
          this._el['single-student-sexe'].value
        );
        this._el['single-student-name'].value = '';
        this._el['single-student-sexe'].value = '';
        this._el['single-student-name'].focus();
        this.showToast(`Élève « ${student.name} » ajouté.`);
      } catch (err) {
        this.showToast(err.message, 'error');
      }
    });

    // Import CSV Pronote (sélection du fichier + aperçu + confirmation)
    this._el['pronote-csv-btn'].addEventListener('click', () => {
      this._el['pronote-csv-input'].value = '';
      this._el['pronote-csv-input'].click();
    });

    this._el['pronote-csv-input'].addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const buffer = await file.arrayBuffer();
        const parsed = parsePronoteCsvBuffer(buffer);
        this._pendingPronoteImport = parsed;
        this._renderPronotePreview(parsed);
      } catch (err) {
        this._clearPronotePreview();
        this.showToast(err.message || 'Impossible de lire ce fichier CSV Pronote.', 'error');
      }
    });

    this._el['pronote-csv-cancel-btn'].addEventListener('click', () => {
      this._clearPronotePreview();
    });

    this._el['pronote-csv-confirm-btn'].addEventListener('click', () => {
      if (!this._pendingPronoteImport) return;
      try {
        const useCsvClasses = this._pendingPronoteImport.hasClassColumn
          ? this._el['pronote-use-classes-checkbox'].checked
          : false;
        const result = store.importPronoteStudents(this._pendingPronoteImport.records, {
          useCsvClasses,
          sortAlpha: true
        });
        this._clearPronotePreview();

        const parts = [`${result.studentsAdded} élève${result.studentsAdded > 1 ? 's' : ''} importé${result.studentsAdded > 1 ? 's' : ''}`];
        if (result.classesCreated > 0) {
          parts.push(`${result.classesCreated} classe${result.classesCreated > 1 ? 's' : ''} créée${result.classesCreated > 1 ? 's' : ''}`);
        }
        if (result.studentsUpdated > 0) {
          parts.push(`${result.studentsUpdated} mis à jour`);
        }
        if (result.studentsSkipped > 0) {
          parts.push(`${result.studentsSkipped} déjà présent${result.studentsSkipped > 1 ? 's' : ''}`);
        }
        this.showToast(`Import Pronote réussi : ${parts.join(', ')}.`);
      } catch (err) {
        this.showToast(err.message || 'Erreur lors de l\'import Pronote.', 'error');
      }
    });

    // Création de classe
    this._el['create-class-form'].addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        const created = store.createClass(this._el['new-class-name'].value);
        this._el['new-class-name'].value = '';
        this.showToast(`Classe « ${created.name} » créée et sélectionnée.`);
      } catch (err) {
        this.showToast(err.message, 'error');
      }
    });

    // Boutons de tri rapide des classes
    this._el['sort-classes-college-btn'].addEventListener('click', () => {
      store.sortClasses('college');
      this.showToast('Classes triées (6e → 3e).');
    });

    this._el['sort-classes-alpha-btn'].addEventListener('click', () => {
      store.sortClasses('alpha');
      this.showToast('Classes triées par ordre alphabétique.');
    });

    // Actions sur la liste des classes dans la modale
    this._el['modal-classes-list'].addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const { action, classId } = btn.dataset;

      if (action === 'select-class-modal') {
        store.selectClass(classId);
      } else if (action === 'move-class-up') {
        store.reorderClass(classId, -1);
      } else if (action === 'move-class-down') {
        store.reorderClass(classId, 1);
      } else if (action === 'start-rename-class') {
        this.editingClassId = classId;
        this._renderClassesModalContent(store.getState());
        const input = this._el['modal-classes-list'].querySelector(`[data-rename-class-input="${CSS.escape(classId)}"]`);
        if (input) {
          input.focus();
          input.select();
        }
      } else if (action === 'cancel-rename-class') {
        this.editingClassId = null;
        this._renderClassesModalContent(store.getState());
      } else if (action === 'save-rename-class') {
        const input = this._el['modal-classes-list'].querySelector(`[data-rename-class-input="${CSS.escape(classId)}"]`);
        try {
          store.renameClass(classId, input?.value || '');
          this.editingClassId = null;
          this.showToast('Classe renommée.');
        } catch (err) {
          this.showToast(err.message, 'error');
        }
      } else if (action === 'delete-class') {
        const cls = store.getState().data.classes.find((c) => c.id === classId);
        if (!cls) return;
        const ok = await this.confirmDialog({
          title: `Supprimer la classe « ${cls.name} » ?`,
          message: `Cette action supprimera définitivement les ${cls.students.length} élève(s) et les ${cls.sessions.length} séance(s) associés à cette classe.`,
          confirmLabel: 'Supprimer la classe',
          variant: 'danger'
        });
        if (!ok) return;
        store.deleteClass(classId);
        this.showToast(`Classe « ${cls.name} » supprimée.`);
      }
    });

    // Validation / Annulation au clavier (Entrée / Échap) lors du renommage inline d'une classe
    this._el['modal-classes-list'].addEventListener('keydown', (e) => {
      const input = e.target.closest('[data-rename-class-input]');
      if (!input) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        const classId = input.dataset.renameClassInput;
        try {
          store.renameClass(classId, input.value);
          this.editingClassId = null;
          this.showToast('Classe renommée.');
        } catch (err) {
          this.showToast(err.message, 'error');
        }
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        this.editingClassId = null;
        this._renderClassesModalContent(store.getState());
      }
    });

    // Duplication annuelle de la structure des séquences/chapitres
    this._el['duplicate-structure-form'].addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        const sourceId = this._el['duplicate-source-select'].value;
        const targetName = this._el['duplicate-target-name'].value;
        const keepDetails = this._el['duplicate-keep-details'].checked;
        const { newClass, copiedCount } = store.duplicateClassStructure(sourceId, targetName, keepDetails);
        this._el['duplicate-target-name'].value = '';
        this._el['duplicate-keep-details'].checked = false;
        this.showToast(`Classe « ${newClass.name} » créée (${copiedCount} trame(s) de séquence copiée(s), 0 élève).`);
      } catch (err) {
        this.showToast(err.message, 'error');
      }
    });

    // Aperçu temps réel du nombre d'élèves collés
    this._el['bulk-students-textarea'].addEventListener('input', (e) => {
      const count = e.target.value
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean).length;
      this._el['bulk-preview-count'].textContent = `${count} ligne${count > 1 ? 's' : ''} détectée${count > 1 ? 's' : ''}`;
    });

    // Import en masse des élèves
    this._el['bulk-import-students-form'].addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        const raw = this._el['bulk-students-textarea'].value;
        const { added, skipped } = store.addStudentsBulk(raw);
        if (added === 0 && skipped === 0) {
          this.showToast('Veuillez coller au moins un nom d\'élève.', 'info');
          return;
        }
        this._el['bulk-students-textarea'].value = '';
        this._el['bulk-preview-count'].textContent = '0 ligne détectée';
        const suffix = skipped > 0 ? ` (${skipped} doublon${skipped > 1 ? 's' : ''} ignoré${skipped > 1 ? 's' : ''})` : '';
        this.showToast(`${added} élève${added > 1 ? 's' : ''} ajouté${added > 1 ? 's' : ''}${suffix}.`);
      } catch (err) {
        this.showToast(err.message, 'error');
      }
    });

    // Tri alphabétique des élèves
    this._el['sort-students-alpha-btn'].addEventListener('click', () => {
      store.sortActiveStudentsAlphabetically();
      this.showToast('Liste des élèves triée de A à Z.');
    });

    // Actions sur les élèves dans la modale (renommer / changer de classe / supprimer)
    this._el['modal-students-list'].addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const { action, studentId } = btn.dataset;

      if (action === 'start-rename-student') {
        this.movingStudentId = null;
        this.editingStudentId = studentId;
        this._renderClassesModalContent(store.getState());
        const input = this._el['modal-students-list'].querySelector(`[data-rename-student-input="${CSS.escape(studentId)}"]`);
        if (input) {
          input.focus();
          input.select();
        }
      } else if (action === 'cancel-rename-student') {
        this.editingStudentId = null;
        this._renderClassesModalContent(store.getState());
      } else if (action === 'save-rename-student') {
        const input = this._el['modal-students-list'].querySelector(`[data-rename-student-input="${CSS.escape(studentId)}"]`);
        const sexeSel = this._el['modal-students-list'].querySelector(`[data-rename-student-sexe="${CSS.escape(studentId)}"]`);
        try {
          store.renameStudent(studentId, input?.value || '', sexeSel?.value ?? undefined);
          this.editingStudentId = null;
          this.showToast('Élève mis à jour.');
        } catch (err) {
          this.showToast(err.message, 'error');
        }
      } else if (action === 'start-move-student') {
        this.editingStudentId = null;
        this.movingStudentId = studentId;
        this._renderClassesModalContent(store.getState());
      } else if (action === 'cancel-move-student') {
        this.movingStudentId = null;
        this._renderClassesModalContent(store.getState());
      } else if (action === 'confirm-move-student') {
        const sel = this._el['modal-students-list'].querySelector(`[data-move-student-select="${CSS.escape(studentId)}"]`);
        try {
          const { studentName, targetClassName } = store.moveStudentToClass(studentId, sel?.value || '');
          this.movingStudentId = null;
          this.showToast(`${studentName} transféré vers ${targetClassName}.`);
        } catch (err) {
          this.showToast(err.message, 'error');
        }
      } else if (action === 'delete-student') {
        const stu = store.getActiveClass()?.students.find((s) => s.id === studentId);
        if (!stu) return;
        const ok = await this.confirmDialog({
          title: `Retirer « ${stu.name} » ?`,
          message: 'Cet élève et ses observations seront supprimés de la classe.',
          confirmLabel: 'Retirer',
          variant: 'danger'
        });
        if (!ok) return;
        store.deleteStudent(studentId);
        this.showToast(`${stu.name} retiré de la classe.`);
      }
    });

    // Aperçu temps réel du nombre de séquences collées
    this._el['bulk-sequences-textarea'].addEventListener('input', (e) => {
      const count = e.target.value
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean).length;
      this._el['sequences-preview-count'].textContent = `${count} séquence${count > 1 ? 's' : ''} détectée${count > 1 ? 's' : ''}`;
    });

    // Ajout en masse des séquences / chapitres
    this._el['bulk-sequences-form'].addEventListener('submit', (e) => {
      e.preventDefault();
      try {
        const { added, skipped } = store.addSequencesBulk(this._el['bulk-sequences-textarea'].value);
        if (added === 0 && skipped === 0) {
          this.showToast('Saisissez au moins un intitulé de séquence.', 'info');
          return;
        }
        this._el['bulk-sequences-textarea'].value = '';
        this._el['sequences-preview-count'].textContent = '0 séquence détectée';
        const suffix = skipped > 0 ? ` (${skipped} déjà présente${skipped > 1 ? 's' : ''})` : '';
        this.showToast(`${added} séquence${added > 1 ? 's' : ''} ajoutée${added > 1 ? 's' : ''}${suffix}.`);
      } catch (err) {
        this.showToast(err.message, 'error');
      }
    });

    // Actions sur la liste des séquences (renommer / retirer)
    this._el['modal-sequences-list'].addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-action]');
      if (!btn) return;
      const { action, sequenceName } = btn.dataset;

      if (action === 'start-rename-sequence') {
        this.editingSequenceName = sequenceName;
        this._renderClassesModalContent(store.getState());
        const input = this._el['modal-sequences-list'].querySelector('[data-rename-sequence-input]');
        if (input) {
          input.focus();
          input.select();
        }
      } else if (action === 'cancel-rename-sequence') {
        this.editingSequenceName = null;
        this._renderClassesModalContent(store.getState());
      } else if (action === 'save-rename-sequence') {
        const input = this._el['modal-sequences-list'].querySelector('[data-rename-sequence-input]');
        try {
          store.renameSequence(sequenceName, input?.value || '');
          this.editingSequenceName = null;
          this.showToast('Séquence renommée.');
        } catch (err) {
          this.showToast(err.message, 'error');
        }
      } else if (action === 'delete-sequence') {
        const ok = await this.confirmDialog({
          title: `Retirer la séquence « ${sequenceName} » ?`,
          message: 'Cette séquence sera retirée des suggestions de la classe (les arrêts de cours déjà notés dans l\'historique resteront conservés).',
          confirmLabel: 'Retirer',
          variant: 'warning'
        });
        if (!ok) return;
        store.deleteSequence(sequenceName);
        this.showToast('Séquence retirée.');
      }
    });

    // Validation / Annulation au clavier pour le renommage inline d'une séquence
    this._el['modal-sequences-list'].addEventListener('keydown', (e) => {
      const input = e.target.closest('[data-rename-sequence-input]');
      if (!input) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        try {
          store.renameSequence(input.dataset.renameSequenceInput, input.value);
          this.editingSequenceName = null;
          this.showToast('Séquence renommée.');
        } catch (err) {
          this.showToast(err.message, 'error');
        }
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        this.editingSequenceName = null;
        this._renderClassesModalContent(store.getState());
      }
    });

    // Validation / Annulation au clavier (Entrée / Échap) lors du renommage inline d'un élève
    this._el['modal-students-list'].addEventListener('keydown', (e) => {
      const input = e.target.closest('[data-rename-student-input]');
      if (!input) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        const studentId = input.dataset.renameStudentInput;
        const sexeSel = this._el['modal-students-list'].querySelector(`[data-rename-student-sexe="${CSS.escape(studentId)}"]`);
        try {
          store.renameStudent(studentId, input.value, sexeSel?.value ?? undefined);
          this.editingStudentId = null;
          this.showToast('Élève mis à jour.');
        } catch (err) {
          this.showToast(err.message, 'error');
        }
      } else if (e.key === 'Escape') {
        e.stopPropagation();
        this.editingStudentId = null;
        this._renderClassesModalContent(store.getState());
      }
    });

    // Modale Note individuelle
    this._el['note-modal-form'].addEventListener('submit', (e) => {
      e.preventDefault();
      const studentId = this._el['note-modal-student-id'].value;
      const noteText = this._el['note-modal-textarea'].value;
      store.updateStudentNote(studentId, noteText);
      this.closeModal('note-modal');
      this.showToast('Observation enregistrée.');
    });

    this._el['note-modal-clear-btn'].addEventListener('click', () => {
      const studentId = this._el['note-modal-student-id'].value;
      store.updateStudentNote(studentId, '');
      this.closeModal('note-modal');
      this.showToast('Note effacée.');
    });

    // Modale Confirmation
    this._el['confirm-modal-cancel-btn'].addEventListener('click', () => {
      this.closeModal('confirm-modal');
    });

    this._el['confirm-modal-ok-btn'].addEventListener('click', () => {
      const resolve = this._confirmResolver;
      this._confirmResolver = null;
      this._el['confirm-modal'].classList.add('hidden');
      if (resolve) resolve(true);
    });
  }
}

  const ui = new DashboardUI();

  window.SuiviApp = window.SuiviApp || {};
  window.SuiviApp.uiModule = {
    ui,
    escapeHtml
  };
})();
