/**
 * Parseur CSV dédié aux exports Pronote (Index Éducation)
 * -------------------------------------------------------------------
 * - Détection automatique de l'encodage : UTF-8 (avec/sans BOM) ou Windows-1252 (Latin-1)
 * - Détection automatique du séparateur : ';', '\t' ou ','
 * - Reconnaissance tolérante des colonnes Pronote : Nom, Prénom, Classe, Sexe
 * - Gestion de la colonne fusionnée « Élève » (format « NOM Prénom » ou « NOM, Prénom »)
 */
(() => {
  'use strict';

  /**
   * Décode un ArrayBuffer en gérant UTF-8 puis repli Windows-1252 (très courant sur Pronote).
   * @param {ArrayBuffer} buffer
   * @returns {{ text: string, encoding: string }}
   */
  function decodeCsvBuffer(buffer) {
    try {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer);
      return { text: text.replace(/^\uFEFF/, ''), encoding: 'UTF-8' };
    } catch {
      const text = new TextDecoder('windows-1252').decode(buffer);
      return { text: text.replace(/^\uFEFF/, ''), encoding: 'Windows-1252' };
    }
  }

  /**
   * Normalise un libellé de colonne pour comparaison insensible aux accents et à la ponctuation.
   * @param {string} header
   * @returns {string}
   */
  function normalizeHeader(header) {
    return String(header || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  /**
   * Normalise le sexe vers 'F', 'M' ou ''.
   * @param {unknown} raw
   * @returns {'F' | 'M' | ''}
   */
  function normalizeSexe(raw) {
    const val = normalizeHeader(raw);
    if (!val) return '';
    if (['f', 'fille', 'feminin', 'femme', 'mlle', 'mme', 'female', 'w'].includes(val) || val.startsWith('fem') || val.startsWith('fill')) {
      return 'F';
    }
    if (['m', 'g', 'h', 'garcon', 'masculin', 'homme', 'mr', 'male'].includes(val) || val.startsWith('masc') || val.startsWith('garc')) {
      return 'M';
    }
    return '';
  }

  /**
   * Détecte automatiquement le séparateur CSV le plus probable (';', '\t', ',').
   * @param {string} text
   * @returns {string}
   */
  function detectDelimiter(text) {
    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0).slice(0, 6);
    const candidates = [';', '\t', ','];
    let best = ';';
    let bestScore = -1;

    for (const delim of candidates) {
      let score = 0;
      for (const line of lines) {
        let inQuotes = false;
        let count = 0;
        for (let i = 0; i < line.length; i += 1) {
          const ch = line[i];
          if (ch === '"') {
            inQuotes = !inQuotes;
          } else if (ch === delim && !inQuotes) {
            count += 1;
          }
        }
        score += count;
      }
      // Légère priorité au point-virgule (format standard Pronote France)
      if (score > bestScore || (score === bestScore && delim === ';')) {
        bestScore = score;
        best = delim;
      }
    }
    return bestScore > 0 ? best : ';';
  }

  /**
   * Parse un texte CSV conforme RFC-4180 en tableau de lignes de cellules.
   * @param {string} text
   * @param {string} delimiter
   * @returns {string[][]}
   */
  function parseCsvRows(text, delimiter) {
    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      const next = text[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          cell += '"';
          i += 1;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(cell.trim());
        cell = '';
      } else if (ch === '\r' && next === '\n') {
        row.push(cell.trim());
        rows.push(row);
        row = [];
        cell = '';
        i += 1;
      } else if (ch === '\n' || ch === '\r') {
        row.push(cell.trim());
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }

    if (cell.length > 0 || row.length > 0) {
      row.push(cell.trim());
      rows.push(row);
    }

    return rows.filter((r) => r.some((c) => c.length > 0));
  }

  /**
   * Identifie les indices des colonnes Nom, Prénom, Élève, Classe et Sexe dans une ligne d'en-tête.
   * @param {string[]} headerRow
   */
  function matchColumns(headerRow) {
    const cols = {
      lastName: -1,
      firstName: -1,
      fullName: -1,
      className: -1,
      sexe: -1
    };

    headerRow.forEach((rawHeader, idx) => {
      const h = normalizeHeader(rawHeader);
      if (!h) return;

      // Sexe / Genre / Civilité
      if (
        cols.sexe === -1 &&
        (h === 'sexe' || h === 'genre' || h === 'civilite' || h === 'civ' || h === 'm f' || h === 'f g' || h === 'f m' || h.startsWith('sexe '))
      ) {
        cols.sexe = idx;
        return;
      }

      // Classe / Division
      if (
        cols.className === -1 &&
        (h === 'classe' || h === 'classes' || h === 'classe s' || h === 'division' || h === 'classe actuelle' || h.startsWith('classe ')) &&
        !h.includes('classement') &&
        !h.includes('prof')
      ) {
        cols.className = idx;
        return;
      }

      // Prénom
      if (
        cols.firstName === -1 &&
        (h === 'prenom' || h === 'prenoms' || h === 'prenom eleve' || h === 'prenom de l eleve' || h === 'prenom usuel' || h.startsWith('prenom '))
      ) {
        cols.firstName = idx;
        return;
      }

      // Nom seul (éviter "nom prenom" ou "nom du responsable")
      if (
        cols.lastName === -1 &&
        (h === 'nom' || h === 'nom de famille' || h === 'nom eleve' || h === 'nom de l eleve' || h === 'nom d usage' || h === 'nom usage' || h === 'patronyme') &&
        !h.includes('prenom') &&
        !h.includes('responsable') &&
        !h.includes('parent')
      ) {
        cols.lastName = idx;
        return;
      }

      // Colonne fusionnée Élève / Nom Prénom
      if (
        cols.fullName === -1 &&
        (h === 'eleve' || h === 'eleves' || h === 'nom prenom' || h === 'nom et prenom' || h === 'identite' || h === 'apprenant' || h === 'nom complet')
      ) {
        cols.fullName = idx;
      }
    });

    const matchedCount = [cols.lastName, cols.firstName, cols.fullName, cols.className, cols.sexe]
      .filter((idx) => idx !== -1).length;

    return { cols, matchedCount };
  }

  /**
   * Sépare un nom complet Pronote (« DUPONT Chloé » ou « DUPONT, Chloé ») en { lastName, firstName }.
   * @param {string} full
   * @returns {{ lastName: string, firstName: string }}
   */
  function splitFullName(full) {
    const clean = String(full || '').replace(/\s+/g, ' ').trim();
    if (!clean) return { lastName: '', firstName: '' };

    if (clean.includes(',')) {
      const [left, ...rest] = clean.split(',');
      return {
        lastName: left.trim(),
        firstName: rest.join(',').trim()
      };
    }

    const parts = clean.split(' ');
    if (parts.length === 1) {
      return { lastName: parts[0], firstName: '' };
    }

    // Pronote met généralement le NOM DE FAMILLE en MAJUSCULES en début de chaîne
    const upperTokens = [];
    let i = 0;
    while (i < parts.length - 1) {
      const token = parts[i];
      const hasLetters = /[A-Za-zÀ-ÖØ-öø-ÿ]/.test(token);
      const isUpper = hasLetters && token === token.toUpperCase() && token !== token.toLowerCase();
      if (isUpper) {
        upperTokens.push(token);
        i += 1;
      } else {
        break;
      }
    }

    if (upperTokens.length > 0 && i < parts.length) {
      return {
        lastName: upperTokens.join(' '),
        firstName: parts.slice(i).join(' ')
      };
    }

    return {
      lastName: parts[0],
      firstName: parts.slice(1).join(' ')
    };
  }

  /**
   * Analyse un fichier CSV Pronote (ArrayBuffer) et renvoie les élèves structurés.
   * @param {ArrayBuffer} buffer
   */
  function parsePronoteCsvBuffer(buffer) {
    const { text, encoding } = decodeCsvBuffer(buffer);
    const delimiter = detectDelimiter(text);
    const rows = parseCsvRows(text, delimiter);

    if (rows.length < 2) {
      throw new Error('Le fichier CSV semble vide ou ne contient pas de lignes d\'élèves.');
    }

    // Recherche de la véritable ligne d'en-tête parmi les 5 premières lignes
    let headerRowIndex = 0;
    let bestMatch = matchColumns(rows[0]);
    const maxScan = Math.min(5, rows.length - 1);

    for (let i = 1; i < maxScan; i += 1) {
      const candidate = matchColumns(rows[i]);
      if (candidate.matchedCount > bestMatch.matchedCount) {
        bestMatch = candidate;
        headerRowIndex = i;
      }
    }

    const { cols } = bestMatch;
    const hasNameColumn = cols.lastName !== -1 || cols.firstName !== -1 || cols.fullName !== -1;

    if (!hasNameColumn) {
      throw new Error(
        'Aucune colonne « Nom », « Prénom » ou « Élève » n\'a été détectée dans ce CSV. Vérifiez qu\'il s\'agit bien d\'un export Pronote (avec ligne d\'en-têtes).'
      );
    }

    const records = [];
    const classCounts = new Map();
    let skippedRows = 0;

    for (let r = headerRowIndex + 1; r < rows.length; r += 1) {
      const row = rows[r];
      let lastName = cols.lastName !== -1 ? String(row[cols.lastName] || '').replace(/\s+/g, ' ').trim() : '';
      let firstName = cols.firstName !== -1 ? String(row[cols.firstName] || '').replace(/\s+/g, ' ').trim() : '';

      if (!lastName && !firstName && cols.fullName !== -1) {
        const split = splitFullName(row[cols.fullName]);
        lastName = split.lastName;
        firstName = split.firstName;
      }

      const fullName = `${lastName} ${firstName}`.replace(/\s+/g, ' ').trim();
      if (!fullName) {
        skippedRows += 1;
        continue;
      }

      const className = cols.className !== -1
        ? String(row[cols.className] || '').replace(/\s+/g, ' ').trim()
        : '';
      const sexe = cols.sexe !== -1 ? normalizeSexe(row[cols.sexe]) : '';

      records.push({
        lastName,
        firstName,
        name: fullName,
        className,
        sexe
      });

      if (className) {
        classCounts.set(className, (classCounts.get(className) || 0) + 1);
      }
    }

    if (!records.length) {
      throw new Error('Aucun élève exploitable n\'a été trouvé après la ligne d\'en-têtes.');
    }

    const detectedLabels = [];
    if (cols.lastName !== -1) detectedLabels.push('Nom');
    if (cols.firstName !== -1) detectedLabels.push('Prénom');
    if (cols.lastName === -1 && cols.firstName === -1 && cols.fullName !== -1) detectedLabels.push('Élève (Nom/Prénom)');
    if (cols.className !== -1) detectedLabels.push('Classe');
    if (cols.sexe !== -1) detectedLabels.push('Sexe');

    const classSummary = Array.from(classCounts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => a.name.localeCompare(b.name, 'fr', { numeric: true, sensitivity: 'base' }));

    return {
      encoding,
      delimiter,
      hasClassColumn: cols.className !== -1,
      hasSexeColumn: cols.sexe !== -1,
      detectedLabels,
      records,
      classSummary,
      skippedRows
    };
  }

  window.SuiviApp = window.SuiviApp || {};
  window.SuiviApp.pronoteCsv = {
    parsePronoteCsvBuffer,
    normalizeSexe,
    splitFullName
  };
})();
