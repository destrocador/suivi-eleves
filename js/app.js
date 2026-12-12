/**
 * Point d'entrée principal — Orchestration GitHub (Dépôt Privé), Mode Local, Store, UI & PWA
 */
(() => {
  'use strict';

  const githubSync = window.SuiviApp.githubSync;
  const { store } = window.SuiviApp.storeModule;
  const { ui } = window.SuiviApp.uiModule;

  /**
   * Traduit de manière explicite et pédagogique les erreurs de l'API GitHub.
   * @param {any} error
   * @returns {{ title: string, detail: string, code: string }}
   */
  function formatGitHubError(error) {
    const code = error?.code || 'github/unknown';

    switch (code) {
      case 'github/unauthorized':
        return {
          title: 'Jeton GitHub invalide ou expiré',
          detail: 'Vérifiez que vous avez collé le jeton complet (commençant généralement par github_pat_ ou ghp_) sans espace superflu, et qu\'il n\'est pas expiré.',
          code
        };

      case 'github/forbidden':
        return {
          title: 'Permissions insuffisantes sur le dépôt',
          detail: 'Dans GitHub → Settings → Developer settings → Fine-grained tokens, vérifiez que votre jeton a bien accès à ce dépôt avec la permission « Contents : Read and write ».',
          code
        };

      case 'github/repo-not-found':
        return {
          title: 'Dépôt privé introuvable',
          detail: error?.message || 'Vérifiez l\'orthographe du compte GitHub et du nom du dépôt privé, ainsi que la liste des dépôts autorisés pour votre jeton.',
          code
        };

      case 'github/network':
        return {
          title: 'Erreur réseau',
          detail: 'Impossible de contacter api.github.com. Vérifiez votre connexion Internet (ou un éventuel pare-feu d\'établissement), ou utilisez le mode local ci-dessous.',
          code
        };

      case 'github/conflict':
        return {
          title: 'Modification concurrente détectée',
          detail: 'Le fichier sur GitHub a été modifié depuis un autre appareil. Utilisez le bouton « Actualiser » pour charger la dernière version.',
          code
        };

      default:
        return {
          title: 'Échec de la connexion GitHub',
          detail: error?.message || 'Une erreur inattendue est survenue lors de la communication avec GitHub.',
          code
        };
    }
  }

  /**
   * Enregistre le Service Worker pour l'installation PWA (iPadOS & Desktop).
   */
  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    const isSecureContext =
      window.location.protocol === 'https:' ||
      window.location.hostname === 'localhost' ||
      window.location.hostname === '127.0.0.1';
    if (!isSecureContext) return;

    const register = () => {
      navigator.serviceWorker.register('./sw.js', { scope: './' }).catch((err) => {
        console.info('[PWA] Enregistrement Service Worker ignoré :', err?.message || err);
      });
    };

    if (document.readyState === 'complete') {
      register();
    } else {
      window.addEventListener('load', register);
    }
  }

  /**
   * Démarrage asynchrone de l'application.
   */
  async function bootstrap() {
    // Signale au watchdog HTML que l'initialisation JS a bien démarré
    window.__SUIVI_APP_BOOTED__ = true;

    // Abonnement réactif de la couche UI aux changements d'état du Store
    store.subscribe((snapshot, meta) => {
      ui.render(snapshot, meta);
    });

    // Initialisation des écouteurs UI
    ui.init({
      onGitHubLogin: async ({ owner, repo, token }) => {
        ui.setAuthSubmitting(true);
        try {
          const config = githubSync.normalizeConfig({ owner, repo, token });
          const repoInfo = await githubSync.verifyRepositoryAccess(config);

          if (!repoInfo.isPrivate) {
            const proceedPublic = await ui.confirmDialog({
              title: 'Attention : ce dépôt GitHub est public !',
              message: `Le dépôt « ${repoInfo.repoName} » est actuellement PUBLIC. Pour protéger les données nominatives des élèves (RGPD), il est fortement recommandé de le passer en Privé (Settings → Danger Zone → Change visibility). Souhaitez-vous quand même continuer ?`,
              confirmLabel: 'Continuer malgré tout',
              variant: 'danger'
            });
            if (!proceedPublic) {
              ui.setAuthSubmitting(false);
              return;
            }
          }

          // Vérifie si le fichier distant existe déjà ; s'il est vide et qu'il y a des données locales, propose de les migrer !
          const remoteCheck = await githubSync.fetchRemoteData(config);
          let seedData = null;

          if (!remoteCheck.exists) {
            const localData = store.getSavedLocalData();
            if (localData) {
              const totalStudents = localData.classes.reduce((acc, c) => acc + c.students.length, 0);
              const uploadLocal = await ui.confirmDialog({
                title: 'Importer vos données locales vers GitHub ?',
                message: `Votre dépôt privé est vierge, mais vous avez déjà ${localData.classes.length} classe(s) et ${totalStudents} élève(s) en mode local sur cet appareil. Voulez-vous les envoyer directement sur votre dépôt GitHub ?`,
                confirmLabel: 'Envoyer vers GitHub',
                variant: 'primary'
              });
              if (uploadLocal) {
                seedData = localData;
              }
            }
          }

          githubSync.saveConfig(config);
          await store.startGitHubMode(config, { seedData });
          ui.showAppView();
          ui.showToast(`Connecté au dépôt privé ${repoInfo.repoName}.`);
        } catch (error) {
          ui.showAuthError(formatGitHubError(error));
        } finally {
          ui.setAuthSubmitting(false);
        }
      },

      onRefreshGitHub: async () => {
        const state = store.getState();
        if (state.mode !== 'github') return;

        // Si un conflit de modification concurrente a été détecté, proposer un choix clair
        if (state.syncStatus === 'conflict') {
          const keepRemote = await ui.confirmDialog({
            title: 'Résoudre le conflit de synchronisation',
            message: 'Le fichier sur GitHub a été modifié depuis un autre appareil. Cliquez sur « Charger la version GitHub » pour récupérer les dernières données distantes (recommandé), ou sur « Annuler » puis cliquez à nouveau si vous souhaitez conserver votre version locale.',
            confirmLabel: 'Charger la version GitHub',
            variant: 'warning'
          });
          if (!keepRemote) {
            const forceLocal = await ui.confirmDialog({
              title: 'Envoyer votre version locale ?',
              message: 'Votre version actuelle remplacera celle présente sur GitHub (l\'ancienne version restera accessible dans l\'historique Git de GitHub).',
              confirmLabel: 'Envoyer ma version',
              variant: 'danger'
            });
            if (!forceLocal) return;
            ui.setRefreshLoading(true);
            try {
              await store.forcePushToGitHub();
              ui.showToast('Votre version locale a été synchronisée sur GitHub.');
            } catch (err) {
              ui.showToast(err.message || 'Échec de l\'envoi vers GitHub.', 'error');
            } finally {
              ui.setRefreshLoading(false);
            }
            return;
          }
        }

        ui.setRefreshLoading(true);
        try {
          await store.refreshFromGitHub();
          ui.showToast('Données actualisées depuis GitHub.');
        } catch (err) {
          ui.showToast(err.message || 'Impossible d\'actualiser depuis GitHub.', 'error');
        } finally {
          ui.setRefreshLoading(false);
        }
      },

      onLocalMode: () => {
        store.startLocalMode();
        ui.showAppView();
        ui.showToast('Mode local activé (données enregistrées dans ce navigateur).', 'info');
      },

      onSignOut: async () => {
        const currentMode = store.getState().mode;
        await store.detach({ clearLocalFlag: true });

        if (currentMode === 'github') {
          const saved = githubSync.loadSavedConfig();
          githubSync.clearSavedConfig();
          ui.prefillGitHubForm({
            owner: saved?.owner || 'destrocador',
            repo: saved?.repo || 'suivi-eleves-data',
            token: ''
          });
        }

        ui.showAuthView();
        ui.showToast('Vous êtes déconnecté.', 'info');
      }
    });

    registerServiceWorker();

    // Restauration automatique de la session GitHub mémorisée sur cet appareil
    const savedGitHubConfig = githubSync.loadSavedConfig();
    if (savedGitHubConfig) {
      ui.showAppView();
      try {
        await store.startGitHubMode(savedGitHubConfig);
      } catch (err) {
        if (err?.code === 'github/unauthorized' || err?.code === 'github/forbidden' || err?.code === 'github/repo-not-found') {
          ui.prefillGitHubForm({
            owner: savedGitHubConfig.owner,
            repo: savedGitHubConfig.repo,
            token: ''
          });
          ui.showAuthView();
          ui.showAuthError(formatGitHubError(err));
        }
      }
      return;
    }

    // Sinon, restauration éventuelle du mode local ou affichage de l'écran de connexion
    if (store.isLocalModeSaved()) {
      store.startLocalMode();
      ui.showAppView();
    } else {
      ui.showAuthView();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})();
