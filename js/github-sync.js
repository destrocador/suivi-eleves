/**
 * Synchronisation Cloud via Dépôt GitHub Privé (REST API Contents)
 * -------------------------------------------------------------------
 * - 100 % statique (aucun SDK tiers, fonctionne en HTTPS GitHub Pages et en file://)
 * - Stocke un unique fichier JSON (`data/suivi-classes.json`) dans un dépôt privé GitHub
 * - Encodage/décodage Base64 UTF-8 sûr (accents français et emojis préservés)
 * - Gestion des conflits par SHA + messages d'erreur pédagogiques
 */
(() => {
  'use strict';

  const CREDENTIALS_STORAGE_KEY = 'suivi_enseignant_github_config_v1';
  const DEFAULT_DATA_PATH = 'data/suivi-classes.json';
  const API_BASE = 'https://api.github.com';

  /**
   * Encode une chaîne UTF-8 en Base64 sans corrompre les caractères accentués.
   * @param {string} str
   * @returns {string}
   */
  function utf8ToBase64(str) {
    const bytes = new TextEncoder().encode(str);
    let binary = '';
    const chunkSize = 0x8000;
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  /**
   * Décode une chaîne Base64 (avec éventuels retours à la ligne GitHub) en UTF-8.
   * @param {string} b64
   * @returns {string}
   */
  function base64ToUtf8(b64) {
    const clean = String(b64 || '').replace(/\s+/g, '');
    const binary = atob(clean);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  }

  /**
   * Construit les en-têtes HTTP standards pour l'API GitHub.
   * @param {string} token
   */
  function buildHeaders(token, withJsonBody = false) {
    const headers = {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28'
    };
    if (withJsonBody) {
      headers['Content-Type'] = 'application/json';
    }
    return headers;
  }

  /**
   * Normalise et valide une configuration GitHub saisie par l'utilisateur.
   */
  function normalizeConfig({ owner, repo, token, path = DEFAULT_DATA_PATH }) {
    return {
      owner: String(owner || '').trim(),
      repo: String(repo || '').trim(),
      token: String(token || '').trim(),
      path: String(path || DEFAULT_DATA_PATH).trim() || DEFAULT_DATA_PATH
    };
  }

  function loadSavedConfig() {
    try {
      const raw = localStorage.getItem(CREDENTIALS_STORAGE_KEY);
      if (!raw) return null;
      const parsed = normalizeConfig(JSON.parse(raw));
      if (!parsed.owner || !parsed.repo || !parsed.token) return null;
      return parsed;
    } catch {
      return null;
    }
  }

  function saveConfig(config) {
    const clean = normalizeConfig(config);
    localStorage.setItem(CREDENTIALS_STORAGE_KEY, JSON.stringify(clean));
    return clean;
  }

  function clearSavedConfig() {
    try {
      localStorage.removeItem(CREDENTIALS_STORAGE_KEY);
    } catch {
      // Ignorer
    }
  }

  /**
   * Crée une erreur typée avec code lisible pour affichage pédagogique.
   */
  function makeGitHubError(code, message, status = 0) {
    const err = new Error(message);
    err.code = code;
    err.status = status;
    return err;
  }

  /**
   * Vérifie que le jeton est valide et que le dépôt privé existe et est accessible.
   * @param {{ owner: string, repo: string, token: string, path?: string }} rawConfig
   * @returns {Promise<{ repoName: string, isPrivate: boolean, defaultBranch: string }>}
   */
  async function verifyRepositoryAccess(rawConfig) {
    const cfg = normalizeConfig(rawConfig);
    if (!cfg.owner || !cfg.repo || !cfg.token) {
      throw makeGitHubError('github/missing-fields', 'Veuillez renseigner votre nom d\'utilisateur, le nom du dépôt et votre jeton GitHub.');
    }

    let res;
    try {
      res = await fetch(`${API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}?t=${Date.now()}`, {
        method: 'GET',
        headers: buildHeaders(cfg.token),
        cache: 'no-store'
      });
    } catch {
      throw makeGitHubError('github/network', 'Impossible de contacter api.github.com. Vérifiez votre connexion ou un éventuel pare-feu réseau.');
    }

    if (res.status === 401) {
      throw makeGitHubError('github/unauthorized', 'Jeton GitHub invalide ou expiré.', 401);
    }
    if (res.status === 403) {
      throw makeGitHubError('github/forbidden', 'Accès refusé par GitHub. Vérifiez que votre jeton dispose bien de la permission Contents : Read and write.', 403);
    }
    if (res.status === 404) {
      throw makeGitHubError('github/repo-not-found', `Le dépôt « ${cfg.owner}/${cfg.repo} » est introuvable (ou votre jeton n'a pas accès à ce dépôt privé).`, 404);
    }
    if (!res.ok) {
      throw makeGitHubError('github/api-error', `Erreur GitHub (HTTP ${res.status}).`, res.status);
    }

    const repoData = await res.json();
    return {
      repoName: repoData.full_name || `${cfg.owner}/${cfg.repo}`,
      isPrivate: Boolean(repoData.private),
      defaultBranch: repoData.default_branch || 'main'
    };
  }

  /**
   * Lit le fichier JSON distant sur le dépôt privé GitHub.
   * Retourne `{ exists: false, sha: null, data: null }` si le fichier n'a pas encore été créé.
   */
  async function fetchRemoteData(rawConfig) {
    const cfg = normalizeConfig(rawConfig);
    const encodedPath = cfg.path.split('/').map(encodeURIComponent).join('/');
    const url = `${API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodedPath}?t=${Date.now()}`;

    let res;
    try {
      res = await fetch(url, {
        method: 'GET',
        headers: buildHeaders(cfg.token),
        cache: 'no-store'
      });
    } catch {
      throw makeGitHubError('github/network', 'Impossible de joindre api.github.com.');
    }

    if (res.status === 404) {
      return { exists: false, sha: null, data: null };
    }
    if (res.status === 401) {
      throw makeGitHubError('github/unauthorized', 'Jeton GitHub invalide ou expiré.', 401);
    }
    if (res.status === 403) {
      throw makeGitHubError('github/forbidden', 'Permissions insuffisantes sur le dépôt GitHub.', 403);
    }
    if (!res.ok) {
      throw makeGitHubError('github/api-error', `Impossible de lire les données sur GitHub (HTTP ${res.status}).`, res.status);
    }

    const payload = await res.json();
    let rawJsonText = '';

    if (payload.content) {
      rawJsonText = base64ToUtf8(payload.content);
    } else if (payload.download_url) {
      // Pour les fichiers dépassant 1 Mo (GitHub omet `content`)
      const rawRes = await fetch(payload.download_url, { cache: 'no-store' });
      rawJsonText = await rawRes.text();
    }

    let parsed = null;
    try {
      parsed = JSON.parse(rawJsonText);
    } catch {
      throw makeGitHubError('github/corrupted-json', `Le fichier ${cfg.path} sur GitHub ne contient pas un JSON valide.`);
    }

    return {
      exists: true,
      sha: payload.sha || null,
      data: parsed
    };
  }

  /**
   * Écrit (crée ou met à jour) le fichier JSON sur le dépôt privé GitHub.
   * Retourne le nouveau `sha` du commit.
   */
  async function saveRemoteData(rawConfig, dataObject, sha = null, commitMessage = '') {
    const cfg = normalizeConfig(rawConfig);
    const encodedPath = cfg.path.split('/').map(encodeURIComponent).join('/');
    const url = `${API_BASE}/repos/${encodeURIComponent(cfg.owner)}/${encodeURIComponent(cfg.repo)}/contents/${encodedPath}`;

    const prettyJson = JSON.stringify(dataObject, null, 2);
    const body = {
      message: commitMessage || `Mise à jour suivi classes (${new Date().toLocaleString('fr-FR')})`,
      content: utf8ToBase64(prettyJson)
    };
    if (sha) {
      body.sha = sha;
    }

    let res;
    try {
      res = await fetch(url, {
        method: 'PUT',
        headers: buildHeaders(cfg.token, true),
        body: JSON.stringify(body)
      });
    } catch {
      throw makeGitHubError('github/network', 'Connexion perdue lors de la sauvegarde sur GitHub.');
    }

    if (res.status === 409 || res.status === 422) {
      throw makeGitHubError(
        'github/conflict',
        'Les données sur GitHub ont été modifiées depuis un autre appareil. Cliquez sur « Actualiser » pour récupérer la dernière version.',
        res.status
      );
    }
    if (res.status === 401) {
      throw makeGitHubError('github/unauthorized', 'Jeton GitHub invalide ou expiré.', 401);
    }
    if (res.status === 403) {
      throw makeGitHubError('github/forbidden', 'Votre jeton n\'a pas le droit d\'écriture (Contents : Read and write) sur ce dépôt.', 403);
    }
    if (!res.ok) {
      let detail = '';
      try {
        const errJson = await res.json();
        detail = errJson?.message ? ` : ${errJson.message}` : '';
      } catch {
        // Ignorer
      }
      throw makeGitHubError('github/api-error', `Échec de l'enregistrement GitHub (HTTP ${res.status})${detail}`, res.status);
    }

    const result = await res.json();
    return {
      sha: result?.content?.sha || sha
    };
  }

  window.SuiviApp = window.SuiviApp || {};
  window.SuiviApp.githubSync = {
    DEFAULT_DATA_PATH,
    normalizeConfig,
    loadSavedConfig,
    saveConfig,
    clearSavedConfig,
    verifyRepositoryAccess,
    fetchRemoteData,
    saveRemoteData
  };
})();
