// Persisted user preferences: language (EN/FR/ES) and theme
// (system/light/dark). Node-safe: no localStorage/document access at
// import time — every read is guarded, so utils.js / session.js can use
// t() in the node test suite (default language 'en').
// English strings here must stay byte-identical to the strings the UI
// used before i18n: the browser smoke suite asserts on them.
export const LANGS = ['en', 'fr', 'es'];
export const LANG_NAMES = { en: 'English', fr: 'Français', es: 'Español' };
export const LOCALES = { en: 'en-GB', fr: 'fr-FR', es: 'es-ES' };

const LANG_KEY = 'practiae:lang';
const THEME_KEY = 'practiae:theme';

let lang = null;
function readStored(key) {
  try { return typeof localStorage === 'undefined' ? null : localStorage.getItem(key); } catch { return null; }
}
function writeStored(key, value) {
  try { if (typeof localStorage !== 'undefined') localStorage.setItem(key, value); } catch {}
}

export function getLang() {
  if (!lang) { const stored = readStored(LANG_KEY); lang = LANGS.includes(stored) ? stored : 'en'; }
  return lang;
}
export function setLang(l) {
  if (!LANGS.includes(l)) l = 'en';
  lang = l; writeStored(LANG_KEY, l);
  if (typeof document !== 'undefined') { document.documentElement.lang = l; applyStaticI18n(); }
}
export function getTheme() {
  const stored = readStored(THEME_KEY);
  return ['light', 'dark', 'system'].includes(stored) ? stored : 'system';
}
export function setTheme(t) {
  if (!['light', 'dark', 'system'].includes(t)) t = 'system';
  writeStored(THEME_KEY, t); applyTheme(t);
}
export function applyTheme(t = getTheme()) {
  if (typeof document === 'undefined') return;
  if (t === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
}

// Weekday/month names for formatDayLabel (session.js) — 'Fri 20 Nov'
// shape in every language, from these tables, not Intl (which inserts a
// comma in en-GB and varies by runtime).
export const DAY_PARTS = {
  en: { weekdays: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    months: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] },
  fr: { weekdays: ['dim.', 'lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.'],
    months: ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'] },
  es: { weekdays: ['dom.', 'lun.', 'mar.', 'mié.', 'jue.', 'vie.', 'sáb.'],
    months: ['ene.', 'feb.', 'mar.', 'abr.', 'may.', 'jun.', 'jul.', 'ago.', 'sept.', 'oct.', 'nov.', 'dic.'] },
};
export function dayParts() { return DAY_PARTS[getLang()] || DAY_PARTS.en; }

export function t(key, vars) {
  const entry = STRINGS[key];
  let s = entry?.[getLang()] ?? entry?.en ?? key;
  if (vars) s = s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));
  return s;
}

// Static HTML: data-i18n="key" -> textContent, data-i18n-placeholder ->
// placeholder, data-i18n-aria-label -> aria-label, data-i18n-title -> title.
export function applyStaticI18n(root = typeof document === 'undefined' ? null : document) {
  if (!root) return;
  root.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((el) => { el.placeholder = t(el.dataset.i18nPlaceholder); });
  root.querySelectorAll('[data-i18n-aria-label]').forEach((el) => { el.setAttribute('aria-label', t(el.dataset.i18nAriaLabel)); });
  root.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = t(el.dataset.i18nTitle); });
}

export const STRINGS = {
  statusSaved: { en: 'Saved', fr: 'Enregistré', es: 'Guardado' },
  statusSaving: { en: 'Saving…', fr: 'Enregistrement…', es: 'Guardando…' },
  saveFailed: { en: 'Save failed: {detail}', fr: 'Échec de l’enregistrement : {detail}', es: 'Error al guardar: {detail}' },
  statusSavedLocally: { en: 'Saved locally', fr: 'Enregistré localement', es: 'Guardado localmente' },
  statusSavedToDrive: { en: 'Saved to Google Drive', fr: 'Enregistré dans Google Drive', es: 'Guardado en Google Drive' },
  statusSignedOut: { en: 'Signed out of Drive', fr: 'Déconnecté de Drive', es: 'Sesión de Drive cerrada' },
  statusSigningIn: { en: 'Signing in to Google Drive…', fr: 'Connexion à Google Drive…', es: 'Iniciando sesión en Google Drive…' },
  statusUpdatedFromDrive: { en: 'Updated from Drive', fr: 'Mis à jour depuis Drive', es: 'Actualizado desde Drive' },
  statusCreatedInDrive: { en: 'Created practiae.json in Drive', fr: 'practiae.json créé dans Drive', es: 'practiae.json creado en Drive' },
  statusLoadedFromDrive: { en: 'Loaded from Google Drive', fr: 'Chargé depuis Google Drive', es: 'Cargado desde Google Drive' },
  statusDemo: { en: 'Demo data, saved in this browser only', fr: 'Données de démo, enregistrées dans ce navigateur uniquement', es: 'Datos de demostración, guardados solo en este navegador' },
  badgeDemo: { en: 'Demo · local only, no sign-in', fr: 'Démo · local uniquement, sans connexion', es: 'Demo · solo local, sin inicio de sesión' },
  badgeDrive: { en: 'Google Drive', fr: 'Google Drive', es: 'Google Drive' },
  badgeLocal: { en: 'Local · this browser', fr: 'Local · ce navigateur', es: 'Local · este navegador' },
  programMeta: { en: '{n} pieces · {d} days', fr: '{n} pièces · {d} jours', es: '{n} piezas · {d} días' },
  currentProgramLabel: { en: 'Current program', fr: 'Programme actuel', es: 'Programa actual' },
  gapEveryDay: { en: 'every day', fr: 'tous les jours', es: 'cada día' },
  gapEveryNDays: { en: 'every {n} days', fr: 'tous les {n} jours', es: 'cada {n} días' },
  daysFixed: { en: 'Days {list}', fr: 'Jours {list}', es: 'Días {list}' },
  daysAny: { en: 'Any day', fr: 'N’importe quel jour', es: 'Cualquier día' },
  untitled: { en: 'Untitled', fr: 'Sans titre', es: 'Sin título' },
  pieceWord: { en: 'piece', fr: 'pièce', es: 'pieza' },
  notesBtn: { en: 'Notes…', fr: 'Notes…', es: 'Notas…' },
  addNoteBtn: { en: 'Add note', fr: 'Ajouter une note', es: 'Añadir nota' },
  deleteBtn: { en: 'Delete', fr: 'Supprimer', es: 'Eliminar' },
  deletePieceAria: { en: 'Delete piece', fr: 'Supprimer la pièce', es: 'Eliminar pieza' },
  freqAria: { en: 'Frequency in days', fr: 'Fréquence en jours', es: 'Frecuencia en días' },
  gapAria: { en: 'Gap in days', fr: 'Écart en jours', es: 'Intervalo en días' },
  editTitle: { en: 'Double-click to edit', fr: 'Double-cliquer pour modifier', es: 'Doble clic para editar' },
  editTagsTitle: { en: 'Double-click to edit tags', fr: 'Double-cliquer pour modifier les étiquettes', es: 'Doble clic para editar etiquetas' },
  noComposer: { en: 'No composer', fr: 'Sans compositeur', es: 'Sin compositor' },
  addTags: { en: 'Add tags', fr: 'Ajouter des étiquettes', es: 'Añadir etiquetas' },
  addDuration: { en: 'Add duration', fr: 'Ajouter une durée', es: 'Añadir duración' },
  daysHint: { en: 'days', fr: 'jours', es: 'días' },
  noPiecesMatch: { en: 'No pieces match. Add one below, or clear the filter.', fr: 'Aucune pièce ne correspond. Ajoutez-en une ci-dessous, ou effacez le filtre.', es: 'Ninguna pieza coincide. Añade una abajo o quita el filtro.' },
  perDayApprox: { en: '≈ {x} pieces / day', fr: '≈ {x} pièces / jour', es: '≈ {x} piezas / día' },
  sessionSummary: { en: '{n} pieces · {m} min / session', fr: '{n} pièces · {m} min / séance', es: '{n} piezas · {m} min / sesión' },
  mobileSummary: { en: '{n} pieces · ≈ {x}/day', fr: '{n} pièces · ≈ {x}/jour', es: '{n} piezas · ≈ {x}/día' },
  piecesOf: { en: '{a} of {b} pieces', fr: '{a} sur {b} pièces', es: '{a} de {b} piezas' },
  piecesShown: { en: '{a} of {b} pieces shown', fr: '{a} sur {b} pièces affichées', es: '{a} de {b} piezas mostradas' },
  freqHeader: { en: 'Frequency', fr: 'Fréquence', es: 'Frecuencia' },
  gapHeader: { en: 'Gap', fr: 'Écart', es: 'Intervalo' },
  hintFrequency: { en: 'Double-click a cell — or tap it on a phone — to edit it (Enter saves, Esc cancels). Drag the frequency slider to set how often a piece appears: 100% = every day, 50% = every other day. Press and hold a row, then drag, to reorder pieces.', fr: 'Double-cliquez sur une cellule — ou touchez-la sur téléphone — pour la modifier (Entrée pour enregistrer, Échap pour annuler). Glissez le curseur de fréquence pour régler la fréquence d’une pièce : 100 % = tous les jours, 50 % = un jour sur deux. Maintenez une ligne enfoncée, puis glissez, pour réordonner les pièces.', es: 'Haz doble clic en una celda — o tócala en el móvil — para editarla (Intro guarda, Esc cancela). Arrastra el control de frecuencia para ajustar cada cuánto aparece una pieza: 100 % = cada día, 50 % = un día de cada dos. Mantén pulsada una fila y arrastra para reordenar las piezas.' },
  hintGap: { en: 'Set the gap for each piece: 0 = every day, 1 = every other day. Generate builds today\'s session from the gaps and the play history, within the session cap.', fr: 'Réglez l’écart pour chaque pièce : 0 = tous les jours, 1 = un jour sur deux. Générer construit la séance du jour à partir des écarts et de l’historique, dans la limite de la séance.', es: 'Ajusta el intervalo de cada pieza: 0 = cada día, 1 = un día de cada dos. Generar crea la sesión de hoy a partir de los intervalos y el historial, dentro del límite de la sesión.' },
  generateRoutine: { en: 'Generate routine', fr: 'Générer la routine', es: 'Generar rutina' },
  gotoRoutine: { en: 'Go to routine', fr: 'Aller à la routine', es: 'Ir a la rutina' },
  generateSession: { en: 'Generate today\'s session', fr: 'Générer la séance du jour', es: 'Generar la sesión de hoy' },
  noSessionGap: { en: 'No session generated yet for this program. Set the gaps, then Generate today\'s session.', fr: 'Aucune séance générée pour ce programme. Réglez les écarts, puis générez la séance du jour.', es: 'Aún no hay sesión generada para este programa. Ajusta los intervalos y genera la sesión de hoy.' },
  noRoutineFreq: { en: 'No routine generated yet for this program. Set frequencies, then Generate.', fr: 'Aucune routine générée pour ce programme. Réglez les fréquences, puis générez.', es: 'Aún no hay rutina generada para este programa. Ajusta las frecuencias y genera.' },
  noSessionGapMobile: { en: 'No session generated yet. Set the gaps, then tap Generate below.', fr: 'Aucune séance générée. Réglez les écarts, puis touchez Générer ci-dessous.', es: 'Aún no hay sesión generada. Ajusta los intervalos y toca Generar abajo.' },
  noRoutineFreqMobile: { en: 'No routine generated yet. Set frequencies, then tap Generate below.', fr: 'Aucune routine générée. Réglez les fréquences, puis touchez Générer ci-dessous.', es: 'Aún no hay rutina generada. Ajusta las frecuencias y toca Generar abajo.' },
  staleSession: { en: 'This session was generated for {date}. Generate a new session for today.', fr: 'Cette séance a été générée pour le {date}. Générez une nouvelle séance pour aujourd’hui.', es: 'Esta sesión se generó para el {date}. Genera una sesión nueva para hoy.' },
  daySummaryOne: { en: '1 piece · {day}{minutes}', fr: '1 pièce · {day}{minutes}', es: '1 pieza · {day}{minutes}' },
  daySummaryN: { en: '{n} pieces · {day}{minutes}', fr: '{n} pièces · {day}{minutes}', es: '{n} piezas · {day}{minutes}' },
  tapToMarkDone: { en: 'Tap an item to mark it done; tap again to undo.', fr: 'Touchez un élément pour le marquer fait ; touchez à nouveau pour annuler.', es: 'Toca un elemento para marcarlo como hecho; toca de nuevo para deshacer.' },
  untickAll: { en: 'Untick all', fr: 'Tout décocher', es: 'Desmarcar todo' },
  routineFooterFreq: { en: '{n} rows · pinned {pinned} · hover a piece to see it across all days (click to pin)', fr: '{n} lignes · épinglé {pinned} · survolez une pièce pour la voir sur tous les jours (cliquer pour épingler)', es: '{n} filas · fijada {pinned} · pasa el cursor sobre una pieza para verla todos los días (clic para fijar)' },
  routineFooterGapOne: { en: '1 piece · {m} min · {day}', fr: '1 pièce · {m} min · {day}', es: '1 pieza · {m} min · {day}' },
  routineFooterGapN: { en: '{n} pieces · {m} min · {day}', fr: '{n} pièces · {m} min · {day}', es: '{n} piezas · {m} min · {day}' },
  tagDistribution: { en: 'Tag distribution', fr: 'Répartition par étiquette', es: 'Distribución por etiqueta' },
  chartPieces: { en: 'Pieces', fr: 'Pièces', es: 'Piezas' },
  chartDuration: { en: 'Duration', fr: 'Durée', es: 'Duración' },
  chartDurationsAria: { en: 'Show durations instead of piece counts', fr: 'Afficher les durées au lieu du nombre de pièces', es: 'Mostrar duraciones en lugar del número de piezas' },
  prevDayAria: { en: 'Previous day', fr: 'Jour précédent', es: 'Día anterior' },
  nextDayAria: { en: 'Next day', fr: 'Jour suivant', es: 'Día siguiente' },
  groupsExclusion: { en: 'Exclusion groups', fr: 'Groupes d’exclusion', es: 'Grupos de exclusión' },
  groupsInclusion: { en: 'Inclusion groups', fr: 'Groupes d’inclusion', es: 'Grupos de inclusión' },
  groupsNone: { en: 'None yet.', fr: 'Aucun pour l’instant.', es: 'Ninguno todavía.' },
  addExclusion: { en: 'Add exclusion groups', fr: 'Ajouter un groupe d’exclusion', es: 'Añadir grupo de exclusión' },
  addInclusion: { en: 'Add inclusion groups', fr: 'Ajouter un groupe d’inclusion', es: 'Añadir grupo de inclusión' },
  newExclusionGroup: { en: 'New exclusion group — tick at least 2 pieces, then Save', fr: 'Nouveau groupe d’exclusion — cochez au moins 2 pièces, puis Enregistrer', es: 'Nuevo grupo de exclusión: marca al menos 2 piezas y luego Guarda' },
  newInclusionGroup: { en: 'New inclusion group — tick at least 2 pieces, then Save', fr: 'Nouveau groupe d’inclusion — cochez au moins 2 pièces, puis Enregistrer', es: 'Nuevo grupo de inclusión: marca al menos 2 piezas y luego Guarda' },
  saveGroup: { en: 'Save group', fr: 'Enregistrer le groupe', es: 'Guardar grupo' },
  cancelBtn: { en: 'Cancel', fr: 'Annuler', es: 'Cancelar' },
  tagsFor: { en: 'Tags for {title}', fr: 'Étiquettes de {title}', es: 'Etiquetas de {title}' },
  noTagsYet: { en: 'No tags yet.', fr: 'Aucune étiquette pour l’instant.', es: 'Sin etiquetas todavía.' },
  createTag: { en: 'Create “{name}”', fr: 'Créer « {name} »', es: 'Crear «{name}»' },
  noMatchingTag: { en: 'No matching tag.', fr: 'Aucune étiquette correspondante.', es: 'Ninguna etiqueta coincide.' },
  removeTagAria: { en: 'Remove {tag}', fr: 'Retirer {tag}', es: 'Quitar {tag}' },
  editTagAria: { en: 'Rename the tag {tag}', fr: 'Renommer l’étiquette {tag}', es: 'Renombrar la etiqueta {tag}' },
  tagColorAria: { en: 'Colour of the tag {tag}', fr: 'Couleur de l’étiquette {tag}', es: 'Color de la etiqueta {tag}' },
  tagNameAria: { en: 'Tag name', fr: 'Nom de l’étiquette', es: 'Nombre de la etiqueta' },
  confirmRenameAria: { en: 'Confirm the rename', fr: 'Confirmer le renommage', es: 'Confirmar el cambio de nombre' },
  resetTagColor: { en: 'Reset colour', fr: 'Réinitialiser la couleur', es: 'Restablecer el color' },
  footerPrograms: { en: '{n} programs', fr: '{n} programmes', es: '{n} programas' },
  footerProgramOne: { en: '1 program', fr: '1 programme', es: '1 programa' },
  footerPieces: { en: '{n} pieces', fr: '{n} pièces', es: '{n} piezas' },
  footerPieceOne: { en: '1 piece', fr: '1 pièce', es: '1 pieza' },
  footerBackendDrive: { en: 'Google Drive', fr: 'Google Drive', es: 'Google Drive' },
  footerData: { en: 'Data {v}', fr: 'Données {v}', es: 'Datos {v}' },
  footerBackendLocal: { en: 'This browser', fr: 'Ce navigateur', es: 'Este navegador' },
  footerBackendDemo: { en: 'Demo data', fr: 'Données de démo', es: 'Datos de demostración' },
  daysFor: { en: 'Days for {title} (1–{n})', fr: 'Jours pour {title} (1–{n})', es: 'Días para {title} (1–{n})' },
  dayFallback: { en: 'Day {n}', fr: 'Jour {n}', es: 'Día {n}' },
  programNamePrompt: { en: 'Program name', fr: 'Nom du programme', es: 'Nombre del programa' },
  programN: { en: 'Program {n}', fr: 'Programme {n}', es: 'Programa {n}' },
  programCopy: { en: '{name} (copy)', fr: '{name} (copie)', es: '{name} (copia)' },
  newPieceTitle: { en: 'New piece', fr: 'Nouvelle pièce', es: 'Nueva pieza' },
  deleteProgramConfirm: { en: 'Delete program “{name}” and its {n} pieces?', fr: 'Supprimer le programme « {name} » et ses {n} pièces ?', es: '¿Eliminar el programa «{name}» y sus {n} piezas?' },
  deletePieceConfirm: { en: 'Delete this piece?', fr: 'Supprimer cette pièce ?', es: '¿Eliminar esta pieza?' },
  copiedBtn: { en: 'Copied', fr: 'Copié', es: 'Copiado' },
  pickTwoPieces: { en: 'Pick at least 2 pieces.', fr: 'Choisissez au moins 2 pièces.', es: 'Elige al menos 2 piezas.' },
  invalidImport: { en: 'That file is not valid Practiae / Flask routine JSON.', fr: 'Ce fichier n’est pas un JSON valide de Practiae / routine Flask.', es: 'Ese archivo no es un JSON válido de Practiae / rutina Flask.' },
  settingsTitle: { en: 'Settings', fr: 'Réglages', es: 'Ajustes' },
  themeLabel: { en: 'Theme', fr: 'Thème', es: 'Tema' },
  themeSystem: { en: 'System', fr: 'Système', es: 'Sistema' },
  themeLight: { en: 'Light', fr: 'Clair', es: 'Claro' },
  themeDark: { en: 'Dark', fr: 'Sombre', es: 'Oscuro' },
  languageLabel: { en: 'Language', fr: 'Langue', es: 'Idioma' },
  clientIdLabel: { en: 'Google OAuth client id', fr: 'Identifiant client OAuth Google', es: 'ID de cliente OAuth de Google' },
  driveAccountLabel: { en: 'Google Drive account', fr: 'Compte Google Drive', es: 'Cuenta de Google Drive' },
  clientIdHelp: { en: 'Default is DeLaClaw\'s client. If Google rejects this origin, create a Web OAuth client for Practiae in Google Cloud Console, add this origin as an authorised JavaScript origin, enable the Drive API, and paste its client id here.', fr: 'Par défaut, celui de DeLaClaw. Si Google rejette cette origine, créez un client OAuth Web pour Practiae dans Google Cloud Console, ajoutez cette origine aux origines JavaScript autorisées, activez l’API Drive, puis collez son identifiant ici.', es: 'Por defecto, el cliente de DeLaClaw. Si Google rechaza este origen, crea un cliente OAuth web para Practiae en Google Cloud Console, añade este origen a los orígenes JavaScript autorizados, activa la API de Drive y pega su ID de cliente aquí.' },
  saveBtn: { en: 'Save', fr: 'Enregistrer', es: 'Guardar' },
  closeBtn: { en: 'Close', fr: 'Fermer', es: 'Cerrar' },
  signOutDrive: { en: 'Sign out of Drive', fr: 'Se déconnecter de Drive', es: 'Cerrar sesión de Drive' },
  deleteDataTitle: { en: 'Delete my data', fr: 'Supprimer mes données', es: 'Eliminar mis datos' },
  deleteDataHelp: { en: 'Deletes all your Practiae data — the files in the Practiae folder of your Drive (if connected) and the copy in this browser — then returns to the welcome page. This cannot be undone.', fr: 'Supprime toutes vos données Practiae — les fichiers du dossier Practiae de votre Drive (si connecté) et la copie dans ce navigateur — puis revient à la page d’accueil. Irréversible.', es: 'Elimina todos tus datos de Practiae: los archivos de la carpeta Practiae en tu Drive (si está conectado) y la copia en este navegador, y vuelve a la página de bienvenida. No se puede deshacer.' },
  deleteDataBtn: { en: 'Delete my data', fr: 'Supprimer mes données', es: 'Eliminar mis datos' },
  deleteDataConfirm: { en: 'Delete all your Practiae data? The practiae.json file in your Drive (if connected) and the copy in this browser will be deleted. This cannot be undone.', fr: 'Supprimer toutes vos données Practiae ? Le fichier practiae.json dans votre Drive (si connecté) et la copie dans ce navigateur seront supprimés. Irréversible.', es: '¿Eliminar todos tus datos de Practiae? Se eliminarán el archivo practiae.json en tu Drive (si está conectado) y la copia en este navegador. No se puede deshacer.' },
  deleteFailed: { en: 'Could not delete your data: {detail}', fr: 'Impossible de supprimer vos données : {detail}', es: 'No se pudieron eliminar tus datos: {detail}' },
  settingsGearAria: { en: 'Settings', fr: 'Réglages', es: 'Ajustes' },
  toggleProgramsAria: { en: 'Toggle the programs panel', fr: 'Afficher ou masquer le panneau des programmes', es: 'Mostrar u ocultar el panel de programas' },
  appHome: { en: 'Practiae app', fr: 'Application Practiae', es: 'Aplicación Practiae' },
  freqDays0: { en: '0 days', fr: '0 jour', es: '0 días' },
  freqDays1: { en: '1 day', fr: '1 jour', es: '1 día' },
  freqDaysN: { en: '{n} days', fr: '{n} jours', es: '{n} días' },
  dueNever: { en: 'never played', fr: 'jamais jouée', es: 'nunca tocada' },
  dueToday: { en: 'due today', fr: 'à jouer aujourd’hui', es: 'toca hoy' },
  dueOverdue: { en: 'overdue {n}d', fr: 'en retard de {n} j', es: '{n} d de retraso' },
  dueIn: { en: 'due in {n}d', fr: 'dans {n} j', es: 'en {n} d' },
  yes: { en: 'yes', fr: 'oui', es: 'sí' },
  no: { en: 'no', fr: 'non', es: 'no' },
  searchPlaceholder: { en: 'Search pieces…', fr: 'Rechercher des pièces…', es: 'Buscar piezas…' },
  hideZero: { en: 'Hide 0%', fr: 'Masquer les 0 %', es: 'Ocultar 0 %' },
  tagsToggle: { en: 'Tags', fr: 'Étiquettes', es: 'Etiquetas' },
  addPiece: { en: 'Add piece', fr: 'Ajouter une pièce', es: 'Añadir pieza' },
  balanceBy: { en: 'Balance by', fr: 'Équilibrer par', es: 'Equilibrar por' },
  copyRoutine: { en: 'Copy routine', fr: 'Copier la routine', es: 'Copiar rutina' },
  clearRoutine: { en: 'Clear routine', fr: 'Effacer la routine', es: 'Borrar rutina' },
  exportJson: { en: 'Export JSON', fr: 'Exporter JSON', es: 'Exportar JSON' },
  importJson: { en: 'Import JSON', fr: 'Importer JSON', es: 'Importar JSON' },
  groupsTitle: { en: 'Groups', fr: 'Groupes', es: 'Grupos' },
  groupsHelp: { en: 'Exclusion: pieces that must never share a day. Inclusion: pieces that must always share the same days. Fixed-day pieces are never moved to satisfy a group.', fr: 'Exclusion : pièces qui ne doivent jamais partager un jour. Inclusion : pièces qui doivent toujours partager les mêmes jours. Les pièces à jours fixes ne sont jamais déplacées pour satisfaire un groupe.', es: 'Exclusión: piezas que nunca deben compartir un día. Inclusión: piezas que siempre deben compartir los mismos días. Las piezas con días fijos nunca se mueven para satisfacer un grupo.' },
  generatedRoutine: { en: 'Generated routine', fr: 'Routine générée', es: 'Rutina generada' },
  daysDialogTitle: { en: 'Days', fr: 'Jours', es: 'Días' },
  daysDialogHelp: { en: 'No day ticked = the piece is placed by frequency, not on fixed days.', fr: 'Aucun jour coché = la pièce est placée selon sa fréquence, pas à jours fixes.', es: 'Sin días marcados, la pieza se coloca por frecuencia, no en días fijos.' },
  notesDialogTitle: { en: 'Notes', fr: 'Notes', es: 'Notas' },
  tagsDialogTitle: { en: 'Tags', fr: 'Étiquettes', es: 'Etiquetas' },
  tagsSearchPlaceholder: { en: 'Search or create a tag', fr: 'Rechercher ou créer une étiquette', es: 'Buscar o crear una etiqueta' },
  doneBtn: { en: 'Done', fr: 'Terminé', es: 'Listo' },
  programsTitle: { en: 'Programs', fr: 'Programmes', es: 'Programas' },
  newProgram: { en: 'New program', fr: 'Nouveau programme', es: 'Nuevo programa' },
  renameProgram: { en: 'Rename', fr: 'Renommer', es: 'Renombrar' },
  duplicateProgram: { en: 'Duplicate', fr: 'Dupliquer', es: 'Duplicar' },
  deleteProgram: { en: 'Delete', fr: 'Supprimer', es: 'Eliminar' },
  modeNote: { en: 'Drive stores your data as a few small files in a Practiae folder of your Drive — the rest of your Drive is never touched.', fr: 'Drive stocke vos données dans quelques petits fichiers, dans un dossier Practiae de votre Drive — le reste de votre Drive n’est jamais touché.', es: 'Drive guarda tus datos en unos pocos archivos pequeños, en una carpeta Practiae de tu Drive; el resto de tu Drive nunca se toca.' },
  modeLabel: { en: 'Mode:', fr: 'Mode :', es: 'Modo:' },
  subtitle: { en: 'Spaced practice routines', fr: 'Routines de pratique espacée', es: 'Rutinas de práctica espaciada' },
  thTitle: { en: 'Title', fr: 'Titre', es: 'Título' },
  thComposer: { en: 'Composer / author', fr: 'Compositeur / auteur', es: 'Compositor / autor' },
  thFrequency: { en: 'Frequency', fr: 'Fréquence', es: 'Frecuencia' },
  thTags: { en: 'Tags', fr: 'Étiquettes', es: 'Etiquetas' },
  thDuration: { en: 'Duration', fr: 'Durée', es: 'Duración' },
  thDays: { en: 'Days', fr: 'Jours', es: 'Días' },
  thNotes: { en: 'Notes', fr: 'Notes', es: 'Notas' },
  scheduleBy: { en: 'Schedule by', fr: 'Planifier par', es: 'Planificar por' },
  daysInCycle: { en: 'Days in cycle', fr: 'Jours par cycle', es: 'Días por ciclo' },
  dayNames: { en: 'Day names (comma-separated)', fr: 'Noms des jours (séparés par des virgules)', es: 'Nombres de los días (separados por comas)' },
  sessionMin: { en: 'Session (min)', fr: 'Séance (min)', es: 'Sesión (min)' },
  freqOption: { en: 'Frequency', fr: 'Fréquence', es: 'Frecuencia' },
  gapOption: { en: 'Gap', fr: 'Écart', es: 'Intervalo' },
  balancePieces: { en: 'Pieces', fr: 'Pièces', es: 'Piezas' },
  balanceDuration: { en: 'Duration', fr: 'Durée', es: 'Duración' },
  piecesView: { en: 'Pieces', fr: 'Pièces', es: 'Piezas' },
  routineView: { en: 'Routine', fr: 'Routine', es: 'Rutina' },
  routineTableView: { en: 'Table', fr: 'Tableau', es: 'Tabla' },
  routineDayView: { en: 'Day by day', fr: 'Jour par jour', es: 'Día a día' },
  modeDemoSuffix: { en: 'demo (local only)', fr: 'démo (local uniquement)', es: 'demo (solo local)' },
  tagline: { en: 'Build a spaced practice routine — music, sport, cooking, anything you practise.', fr: 'Composez une routine de pratique espacée — musique, sport, cuisine, tout ce que vous pratiquez.', es: 'Crea una rutina de práctica espaciada: música, deporte, cocina, lo que practiques.' },
  heroSub: { en: 'Set how often each piece comes up. Practiae builds your day, every day. No account, no server: your data lives in your Google Drive, in one file.', fr: 'Réglez la fréquence de chaque pièce. Practiae construit votre journée, chaque jour. Aucun compte, aucun serveur : vos données sont dans votre Google Drive, dans un seul fichier.', es: 'Ajusta cada cuánto aparece cada pieza. Practiae construye tu día, cada día. Sin cuenta ni servidor: tus datos viven en tu Google Drive, en un solo archivo.' },
  demoCardTitle: { en: 'Try the demo', fr: 'Essayer la démo', es: 'Probar la demo' },
  demoCardBody: { en: 'No sign-in. Explore the full app with the 98-piece piano program — everything stays in this browser, nothing is uploaded.', fr: 'Sans connexion. Explorez l’application complète avec le programme de piano de 98 pièces — tout reste dans ce navigateur, rien n’est envoyé.', es: 'Sin inicio de sesión. Explora la app completa con el programa de piano de 98 piezas: todo queda en este navegador, nada se sube.' },
  demoCardCta: { en: 'Open the demo', fr: 'Ouvrir la démo', es: 'Abrir la demo' },
  driveCardTitle: { en: 'Connect Google Drive', fr: 'Connecter Google Drive', es: 'Conectar Google Drive' },
  driveCardBodyA: { en: 'Your routines live in one', fr: 'Vos routines sont dans un seul fichier', es: 'Tus rutinas viven en un solo archivo' },
  driveCardBodyB: { en: 'file in your Drive. Sign in with Google — only the', fr: 'dans votre Drive. Connectez-vous avec Google — seul le champ d’application', es: 'en tu Drive. Inicia sesión con Google: solo el ámbito' },
  driveCardBodyC: { en: 'scope, nothing else is touched.', fr: ', rien d’autre n’est touché.', es: ', nada más se toca.' },
  driveCardCta: { en: 'Connect Drive', fr: 'Connecter Drive', es: 'Conectar Drive' },
  localCardTitle: { en: 'Keep it in this browser', fr: 'Garder dans ce navigateur', es: 'Guardarlo en este navegador' },
  localCardBody: { en: 'Your routines stay on this device only, in this browser. No sign-in, no Drive file — you can connect Drive later from the welcome page.', fr: 'Vos routines restent uniquement sur cet appareil, dans ce navigateur. Sans connexion, sans fichier Drive — vous pourrez connecter Drive plus tard depuis la page d’accueil.', es: 'Tus rutinas quedan solo en este dispositivo, en este navegador. Sin inicio de sesión ni archivo en Drive; podrás conectar Drive más tarde desde la página de bienvenida.' },
  localCardCta: { en: 'Open in local mode', fr: 'Ouvrir en mode local', es: 'Abrir en modo local' },
  howItWorks: { en: 'How it works', fr: 'Comment ça marche', es: 'Cómo funciona' },
  step1Title: { en: 'Set frequencies', fr: 'Réglez les fréquences', es: 'Ajusta las frecuencias' },
  step1Body: { en: 'How often should each piece come up? 100% means every day, 50% every other day. Fix some to specific days if they must fall there.', fr: 'À quelle fréquence chaque pièce doit-elle revenir ? 100 % signifie tous les jours, 50 % un jour sur deux. Fixez-en certaines à des jours précis si nécessaire.', es: '¿Cada cuánto debe aparecer cada pieza? 100 % significa cada día, 50 % un día de cada dos. Fija algunas en días concretos si deben caer ahí.' },
  step2Title: { en: 'Generate', fr: 'Générez', es: 'Genera' },
  step2Body: { en: 'Practiae spreads the pieces evenly across your cycle, keeps fixed days fixed, and respects your exclusion and inclusion groups.', fr: 'Practiae répartit les pièces uniformément sur votre cycle, garde les jours fixes fixes, et respecte vos groupes d’exclusion et d’inclusion.', es: 'Practiae reparte las piezas de forma uniforme en tu ciclo, mantiene fijos los días fijos y respeta tus grupos de exclusión e inclusión.' },
  step3Title: { en: 'Practise', fr: 'Pratiquez', es: 'Practica' },
  step3Body: { en: 'Follow the day\'s list. The tag chart shows the mix at a glance, so no day is all scales and no day is all repertoire.', fr: 'Suivez la liste du jour. Le graphique des étiquettes montre le mélange d’un coup d’œil, pour qu’aucun jour ne soit que des gammes ni que du répertoire.', es: 'Sigue la lista del día. El gráfico de etiquetas muestra la mezcla de un vistazo, para que ningún día sea solo escalas ni solo repertorio.' },
  footerNote: { en: 'Practiae is front-only: no account, no server, no tracking. Icons: Lucide. Typeface: DM Sans.', fr: 'Practiae est 100 % local : aucun compte, aucun serveur, aucun suivi. Icônes : Lucide. Police : DM Sans.', es: 'Practiae es solo front-end: sin cuenta, sin servidor, sin seguimiento. Iconos: Lucide. Tipografía: DM Sans.' },
  welcomeChartTitle: { en: 'What a generated week looks like', fr: 'À quoi ressemble une semaine générée', es: 'Cómo es una semana generada' },
  welcomeChartSub: { en: 'Tag mix per day, from the demo program — generated live just now.', fr: 'Mélange des étiquettes par jour, à partir du programme de démo — généré en direct à l’instant.', es: 'Mezcla de etiquetas por día, del programa de demostración, generada en directo ahora mismo.' },
  statPieces: { en: 'pieces in the demo program', fr: 'pièces dans le programme de démo', es: 'piezas en el programa de demostración' },
  statDays: { en: 'days per cycle', fr: 'jours par cycle', es: 'días por ciclo' },
  statPerDay: { en: 'pieces a day, on average', fr: 'pièces par jour, en moyenne', es: 'piezas al día, de media' },
  statFile: { en: 'file in your Google Drive', fr: 'fichier dans votre Google Drive', es: 'archivo en tu Google Drive' },
  attributions: { en: 'Third-party attributions', fr: 'Attributions tierces', es: 'Atribuciones de terceros' },
  gisLoadFailed: { en: 'Could not load Google Identity Services — check network / content blocker', fr: 'Impossible de charger Google Identity Services — vérifiez le réseau / le bloqueur de contenu', es: 'No se pudo cargar Google Identity Services: comprueba la red o el bloqueador de contenido' },
  signInFailed: { en: 'Google sign-in failed: {err}. If this mentions origin, add this origin as an authorised JavaScript origin on the OAuth client.', fr: 'Échec de la connexion Google : {err}. Si cela mentionne l’origine, ajoutez cette origine aux origines JavaScript autorisées sur le client OAuth.', es: 'Error al iniciar sesión con Google: {err}. Si menciona el origen, añade este origen a los orígenes JavaScript autorizados del cliente OAuth.' },
  signInPopupBlocked: { en: 'The Google sign-in window could not open — your browser blocked the popup. Allow popups for this site and try again.', fr: 'La fenêtre de connexion Google n’a pas pu s’ouvrir — votre navigateur a bloqué la fenêtre surgissante. Autorisez les fenêtres surgissantes pour ce site et réessayez.', es: 'No se pudo abrir la ventana de inicio de sesión de Google: el navegador bloqueó la ventana emergente. Permite las ventanas emergentes para este sitio e inténtalo de nuevo.' },
  signInPopupClosed: { en: 'The Google sign-in window was closed before finishing. Try again and choose your Google account in the popup.', fr: 'La fenêtre de connexion Google a été fermée avant la fin. Réessayez et choisissez votre compte Google dans la fenêtre.', es: 'La ventana de inicio de sesión de Google se cerró antes de terminar. Inténtalo de nuevo y elige tu cuenta de Google en la ventana.' },
  signInDenied: { en: 'Google sign-in was declined. Try again and allow access to continue.', fr: 'La connexion Google a été refusée. Réessayez et autorisez l’accès pour continuer.', es: 'Se denegó el inicio de sesión con Google. Inténtalo de nuevo y permite el acceso para continuar.' },
  signInFailedGeneric: { en: 'Google sign-in failed: {err}. Try again — if it keeps failing, check that popups are allowed for this site.', fr: 'Échec de la connexion Google : {err}. Réessayez — si l’échec persiste, vérifiez que les fenêtres surgissantes sont autorisées pour ce site.', es: 'Error al iniciar sesión con Google: {err}. Inténtalo de nuevo; si sigue fallando, comprueba que las ventanas emergentes están permitidas para este sitio.' },
  tokenExpired: { en: 'Google token expired — sign in again', fr: 'Jeton Google expiré — reconnectez-vous', es: 'Token de Google caducado: inicia sesión de nuevo' },
  offlineReadOnly: { en: 'You’re offline — showing your last synced data, read-only. Changes are disabled until you’re back online', fr: 'Vous êtes hors ligne — affichage de vos dernières données synchronisées, en lecture seule. Les modifications sont désactivées jusqu’au retour de la connexion', es: 'Sin conexión — se muestran los últimos datos sincronizados, en solo lectura. Los cambios están desactivados hasta que vuelva la conexión' },
  sessionExpiredReadOnly: { en: 'Your Google session expired — showing your last synced data, read-only. Use Retry to reconnect', fr: 'Votre session Google a expiré — affichage de vos dernières données synchronisées, en lecture seule. Utilisez Réessayer pour vous reconnecter', es: 'Tu sesión de Google caducó — se muestran los últimos datos sincronizados, en solo lectura. Usa Reintentar para volver a conectar' },
  lastSynced: { en: 'Last synced {time}.', fr: 'Dernière synchronisation : {time}.', es: 'Última sincronización: {time}.' },
  pendingKept: { en: 'Your unsaved change is kept on this device and will sync when Drive is reachable again.', fr: 'Votre modification non enregistrée est conservée sur cet appareil et sera synchronisée dès que Drive sera de nouveau accessible.', es: 'Tu cambio sin guardar se conserva en este dispositivo y se sincronizará cuando Drive vuelva a estar accesible.' },
  driveRequestFailed: { en: 'Drive request failed ({status}) {detail}', fr: 'Échec de la requête Drive ({status}) {detail}', es: 'Error en la petición a Drive ({status}) {detail}' },
  driveConflict: { en: 'Conflict: practiae.json changed in Drive (another tab/device?) since it was last read. Reload to see the remote version before saving.', fr: 'Conflit : practiae.json a changé dans Drive (autre onglet / appareil ?) depuis sa dernière lecture. Rechargez pour voir la version distante avant d’enregistrer.', es: 'Conflicto: practiae.json cambió en Drive (¿otra pestaña o dispositivo?) desde la última lectura. Recarga para ver la versión remota antes de guardar.' },
  driveFileStatus: { en: 'Drive folder {folder}/ (split data files)', fr: 'Dossier Drive {folder}/ (fichiers de données séparés)', es: 'Carpeta de Drive {folder}/ (archivos de datos separados)' },
  driveNoFile: { en: 'Drive connected, no file yet', fr: 'Drive connecté, aucun fichier pour l’instant', es: 'Drive conectado, aún sin archivo' },
  driveUnavailableTitle: { en: 'Google Drive unavailable', fr: 'Google Drive indisponible', es: 'Google Drive no disponible' },
  retryDrive: { en: 'Retry Google Drive', fr: 'Réessayer Google Drive', es: 'Reintentar Google Drive' },
};
