const toast = document.querySelector('#toast');
document.querySelectorAll('img').forEach(image => { image.draggable = false; });
document.addEventListener('dragstart', event => {
  if (event.target.closest('img, button, a, select, option')) event.preventDefault();
});
const launcherSplash = document.querySelector('#launcher-splash');
const splashVideo = document.querySelector('#splash-video');
const splashProgress = document.querySelector('#splash-progress-fill');
let splashFinished = false;
let splashStarted = false;
function finishSplash() {
  if (splashFinished) return;
  splashFinished = true;
  launcherSplash.classList.add('splash-dismissed');
  window.setTimeout(() => launcherSplash.remove(), 520);
}
function startSplashVideo() {
  if (splashStarted || splashFinished) return;
  splashStarted = true;
  splashVideo.playbackRate = .35;
  splashVideo.play().catch(finishSplash);
}
splashVideo.addEventListener('loadedmetadata', startSplashVideo, { once: true });
if (splashVideo.readyState >= HTMLMediaElement.HAVE_METADATA) startSplashVideo();
splashVideo.addEventListener('timeupdate', () => {
  const progress = splashVideo.duration ? Math.min(1, splashVideo.currentTime / splashVideo.duration) : 0;
  splashVideo.playbackRate = .35 + progress * 1.65;
  splashVideo.style.filter = `grayscale(${1 - progress}) brightness(${.58 + progress * .28}) saturate(${.5 + progress * .7})`;
  splashProgress.style.width = `${progress * 100}%`;
});
splashVideo.addEventListener('ended', finishSplash, { once: true });
splashVideo.addEventListener('error', finishSplash, { once: true });
window.setTimeout(finishSplash, 7200);
let toastTimer;
function notify(message) {
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2300);
}

const views = ['games', 'forks', 'store', 'downloads', 'settings', 'support'];
function showView(name) {
  if (!views.includes(name)) return;
  document.querySelector('.app-shell').dataset.activeView = name;
  document.querySelectorAll('.view').forEach(view => view.classList.toggle('active-view', view.id === `view-${name}`));
  document.querySelectorAll('.top-link').forEach(link => link.classList.toggle('selected', link.dataset.view === name));
  if (name === 'forks') loadForks();
}
document.querySelectorAll('[data-view]').forEach(button => button.addEventListener('click', () => showView(button.dataset.view)));

const forksGrid = document.querySelector('#forks-grid');
const forksMessage = document.querySelector('#forks-message');
const forksUpdated = document.querySelector('#forks-updated');
let forksLoaded = false;
let latestForkPayload = null;
function scoreForkCard(effort) {
  const clamp = value => Number.isFinite(Number(value)) ? Math.min(1, Math.max(0, Number(value))) : 0;
  const groundwork = effort.groundwork || {};
  let score = 10 * (.2 * clamp(groundwork.loader) + .28 * clamp(groundwork.shaders) + .32 * clamp(groundwork.graphics) + .2 * clamp(groundwork.proven));
  const gta = effort.gta || {};
  const ticks = { loads: 10, boots: 20, menu: 30, world: 40, playable: 50 };
  let previous = score;
  let playable = false;
  for (const key of Object.keys(ticks)) {
    const step = gta[key] === true ? 1 : gta[key] === false || gta[key] == null ? 0 : clamp(gta[key]);
    if (step >= 1) { score = ticks[key]; previous = score; if (key === 'playable') playable = true; continue; }
    if (step > 0) score = Math.max(score, previous + step * (ticks[key] - previous));
    break;
  }
  if (playable) {
    const stabilityMap = { unknown: 0, constant: 0, often: .25, sometimes: .55, rarely: .8, stable: 1 };
    const stability = typeof gta.stability === 'number' ? clamp(gta.stability) : (stabilityMap[gta.stability] || 0);
    score = 50 + (.35 * clamp(gta.story) + .25 * clamp(gta.render) + .2 * clamp((Number(gta.fps) || 0) / 30) + .2 * stability) * 50;
  }
  return Math.round((Number.isFinite(effort.manualScore) ? Math.min(100, Math.max(0, effort.manualScore)) : score) * 10) / 10;
}
async function fetchForksData() {
  if (torrentApi?.fetchForks) {
    try { return await torrentApi.fetchForks(); }
    catch (error) { if (!String(error.message).includes('No handler registered')) throw error; }
  }
  const response = await fetch('https://raw.githubusercontent.com/4lwayz/portwatch-vi/main/data/tracker.json', { headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`PortWatch returned HTTP ${response.status}.`);
  const text = await response.text();
  if (new TextEncoder().encode(text).length > 5_000_000) throw new Error('The public tracker response was too large.');
  const tracker = JSON.parse(text);
  if (!Array.isArray(tracker.efforts) || tracker.efforts.length > 200) throw new Error('The public tracker data has an unexpected format.');
  return { updated: typeof tracker.updated === 'string' ? tracker.updated : '', projects: tracker.efforts.map(effort => {
    const repo = typeof effort.repo === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(effort.repo) ? effort.repo : null;
    const name = typeof effort.name === 'string' ? effort.name.slice(0, 100) : 'Unnamed project';
    return {
      name, owner: repo ? repo.split('/')[0] : name, repo, percent: scoreForkCard(effort),
      status: effort.nuked ? 'Offline / unavailable' : repo ? 'Public repository' : 'Private or unlisted',
      gpu: Array.isArray(effort.gpu) ? effort.gpu.filter(item => typeof item === 'string').slice(0, 4).map(item => item.slice(0, 40)) : [],
      approach: typeof effort.approach === 'string' ? effort.approach.slice(0, 80) : '',
      summary: typeof effort.summary === 'string' ? effort.summary.slice(0, 360) : ''
    };
  }) };
}
function renderForks(payload) {
  latestForkPayload = payload;
  forksGrid.replaceChildren();
  forksMessage.hidden = true;
  const filter = document.querySelector('#forks-search').value.trim().toLowerCase();
  const projects = payload.projects.filter(project => `${project.name} ${project.owner} ${project.repo || ''}`.toLowerCase().includes(filter)).sort((a, b) => b.percent - a.percent);
  for (const project of projects) {
    const card = document.createElement('article');
    card.className = 'fork-card';
    const header = document.createElement('div');
    header.className = 'fork-card-heading';
    const titleBlock = document.createElement('div');
    const title = document.createElement('h2');
    title.textContent = project.name;
    const owner = document.createElement('p');
    owner.textContent = project.repo ? `${project.owner} · ${project.repo}` : `${project.owner} · no public repo listed`;
    titleBlock.append(title, owner);
    const percent = document.createElement('strong');
    percent.className = 'fork-percent';
    percent.textContent = `${project.percent.toFixed(1)}%`;
    header.append(titleBlock, percent);
    const track = document.createElement('div');
    track.className = 'fork-progress-track';
    const fill = document.createElement('span');
    fill.style.width = `${project.percent}%`;
    track.append(fill);
    const details = document.createElement('div');
    details.className = 'fork-card-meta';
    const status = document.createElement('span');
    status.textContent = project.status;
    const hardware = document.createElement('span');
    hardware.textContent = project.gpu.length ? project.gpu.join(' / ') : (project.approach || 'Community project');
    details.append(status, hardware);
    const summary = document.createElement('p');
    summary.className = 'fork-summary';
    summary.textContent = project.summary || 'No project summary provided.';
    card.append(header, track, details, summary);
    if (project.repo) {
      const repoLink = document.createElement('a');
      repoLink.className = 'fork-repo-link';
      repoLink.href = `https://github.com/${project.repo}`;
      repoLink.textContent = 'VIEW REPOSITORY ↗';
      repoLink.dataset.externalLink = '';
      card.append(repoLink);
    }
    forksGrid.append(card);
  }
  forksUpdated.textContent = `PortWatch data updated ${payload.updated ? new Date(payload.updated).toLocaleString() : 'time unavailable'} · ${projects.length} shown`;
  if (!projects.length) {
    forksMessage.hidden = false;
    forksMessage.textContent = filter ? 'No projects match that search.' : 'The tracker has no projects to show.';
  }
}
async function loadForks(force = false) {
  if (forksLoaded && !force) return;
  forksUpdated.textContent = 'Refreshing public tracker…';
  document.querySelector('#refresh-forks').disabled = true;
  try {
    latestForkPayload = await fetchForksData();
    renderForks(latestForkPayload);
    forksLoaded = true;
  } catch (error) {
    forksMessage.hidden = false;
    forksMessage.textContent = error.message || 'Could not refresh the PortWatch tracker.';
    forksUpdated.textContent = 'Tracker unavailable';
  } finally {
    document.querySelector('#refresh-forks').disabled = false;
  }
}
document.querySelector('#forks-search').addEventListener('input', () => { if (latestForkPayload) renderForks(latestForkPayload); });
document.querySelector('#refresh-forks').addEventListener('click', () => loadForks(true));
window.setInterval(() => {
  if (document.querySelector('.app-shell').dataset.activeView === 'forks') loadForks(true);
}, 15 * 60 * 1000);
const sidebarToggle = document.querySelector('#collapse-sidebar');
sidebarToggle.setAttribute('aria-expanded', 'true');
sidebarToggle.addEventListener('click', () => {
  const collapsed = document.body.classList.toggle('sidebar-collapsed');
  sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
  sidebarToggle.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
});

const languages = [
  ['English','ENGLISH'],['Español','ESPAÑOL'],['Français','FRANÇAIS'],['Deutsch','DEUTSCH'],['Русский','РУССКИЙ'],['Português','PORTUGUÊS']
];
let selectedLanguage = languages.some(([value]) => value === localStorage.getItem('forkstar-language')) ? localStorage.getItem('forkstar-language') : 'English';
let previousLanguage = selectedLanguage;
const languageScreen = document.querySelector('#language-screen');
const languageOptions = document.querySelector('#language-options');
languageOptions.innerHTML = languages.map(([value,label]) => `<button class="language-option${value === selectedLanguage ? ' selected' : ''}" data-language="${value}">${label}</button>`).join('');
const translations = {
  English: {},
  Español: { games:'JUEGOS', forks:'FORKS', store:'TIENDA', downloads:'DESCARGAS', settings:'AJUSTES', support:'AYUDA', ready:'CLAUDE THEFT AUTO XI · LISTO PARA DESCARGAR', download_game:'DESCARGAR JUEGO', get_started:'CÓMO EMPEZAR', step_location:'Elige dónde guardar los archivos del juego.', step_continue:'Pulsa Continuar para conectarte al torrent.', step_pause:'Pausa o reanuda cuando quieras en Descargas.', step_finish:'Al terminar, descarga un fork desde la página Forks y sigue sus pasos para activar la emulación.', about_forkstar:'ACERCA DE FORKSTAR', about_copy:'Forkstar facilita y hace más segura la descarga del torrent. Creado por Kiki y Ahti.' },
  Français: { games:'JEUX', forks:'FORKS', store:'BOUTIQUE', downloads:'TÉLÉCHARGEMENTS', settings:'PARAMÈTRES', support:'AIDE', ready:'CLAUDE THEFT AUTO XI · PRÊT À TÉLÉCHARGER', download_game:'TÉLÉCHARGER LE JEU', get_started:'POUR COMMENCER', step_location:'Choisissez où enregistrer les fichiers du jeu.', step_continue:'Cliquez sur Continuer pour vous connecter au torrent.', step_pause:'Mettez en pause ou reprenez dans Téléchargements.', step_finish:'Une fois le téléchargement terminé, téléchargez un fork depuis la page Forks et suivez ses étapes pour lancer l’émulation.', about_forkstar:'À PROPOS DE FORKSTAR', about_copy:'Forkstar facilite le téléchargement du torrent et le rend plus sûr. Créé par Kiki et Ahti.' },
  Deutsch: { games:'SPIELE', forks:'FORKS', store:'SHOP', downloads:'DOWNLOADS', settings:'EINSTELLUNGEN', support:'HILFE', ready:'CLAUDE THEFT AUTO XI · BEREIT ZUM DOWNLOAD', download_game:'SPIEL HERUNTERLADEN', get_started:'ERSTE SCHRITTE', step_location:'Wähle einen Speicherort für die Spieldateien.', step_continue:'Klicke auf Weiter, um dich mit dem Torrent zu verbinden.', step_pause:'Pausiere oder setze den Download unter Downloads fort.', step_finish:'Lade danach einen Fork von der Forks-Seite herunter und folge den Schritten, um die Emulation einzurichten.', about_forkstar:'ÜBER FORKSTAR', about_copy:'Forkstar macht Torrent-Downloads einfacher und sicherer. Von Kiki und Ahti.' },
  Русский: { games:'ИГРЫ', forks:'ФОРКИ', store:'МАГАЗИН', downloads:'ЗАГРУЗКИ', settings:'НАСТРОЙКИ', support:'ПОМОЩЬ', ready:'CLAUDE THEFT AUTO XI · ГОТОВА К ЗАГРУЗКЕ', download_game:'СКАЧАТЬ ИГРУ', get_started:'НАЧАЛО РАБОТЫ', step_location:'Выберите папку для файлов игры.', step_continue:'Нажмите «Продолжить», чтобы подключиться к торренту.', step_pause:'Приостанавливайте и возобновляйте загрузку в разделе «Загрузки».', step_finish:'После загрузки скачайте форк со страницы Forks и следуйте его инструкциям, чтобы запустить эмуляцию.', about_forkstar:'О FORKSTAR', about_copy:'Forkstar упрощает и делает безопаснее загрузку торрентов. Создано Kiki и Ahti.' },
  Português: { games:'JOGOS', forks:'FORKS', store:'LOJA', downloads:'DOWNLOADS', settings:'CONFIGURAÇÕES', support:'SUPORTE', ready:'CLAUDE THEFT AUTO XI · PRONTO PARA BAIXAR', download_game:'BAIXAR JOGO', get_started:'COMO COMEÇAR', step_location:'Escolha onde salvar os arquivos do jogo.', step_continue:'Clique em Continuar para conectar ao torrent.', step_pause:'Pause ou retome quando quiser em Downloads.', step_finish:'Quando terminar, baixe um fork na página Forks e siga as etapas para fazer a emulação funcionar.', about_forkstar:'SOBRE A FORKSTAR', about_copy:'A Forkstar facilita e torna mais seguro baixar torrents. Feito por Kiki e Ahti.' }
};
function applyLanguage() {
  const dictionary = translations[selectedLanguage] || translations.English;
  document.querySelectorAll('[data-i18n]').forEach(element => {
    const translated = dictionary[element.dataset.i18n];
    if (!translated) return;
    const span = element.querySelector('span');
    if (span) element.firstChild.textContent = `${translated} `;
    else element.textContent = translated;
  });
  document.querySelector('#current-language').textContent = selectedLanguage;
}
applyLanguage();
function openLanguages() { previousLanguage = selectedLanguage; languageScreen.classList.add('open'); }
function closeLanguages(save) {
  if (!save) selectedLanguage = previousLanguage;
  document.querySelector('#current-language').textContent = selectedLanguage;
  languageOptions.querySelectorAll('.language-option').forEach(button => button.classList.toggle('selected', button.dataset.language === selectedLanguage));
  languageScreen.classList.remove('open');
}
document.querySelector('#language-setting').addEventListener('click', openLanguages);
languageOptions.addEventListener('click', event => {
  const option = event.target.closest('[data-language]');
  if (!option) return;
  selectedLanguage = option.dataset.language;
  languageOptions.querySelectorAll('.language-option').forEach(button => button.classList.toggle('selected', button === option));
});
document.querySelector('#continue-language').addEventListener('click', () => { localStorage.setItem('forkstar-language', selectedLanguage); closeLanguages(true); applyLanguage(); });
document.querySelector('#cancel-language').addEventListener('click', () => closeLanguages(false));
document.querySelector('#language-close').addEventListener('click', () => closeLanguages(false));
document.addEventListener('keydown', event => { if (event.key === 'Escape' && languageScreen.classList.contains('open')) closeLanguages(false); });

let libraryFolders = JSON.parse(localStorage.getItem('forkstar-library-folders') || '[]');
async function scanLibrary(button) {
  if (!torrentApi) { notify('Folder scanning is available in the desktop launcher.'); return; }
  button.disabled = true;
  const oldLabel = button.textContent;
  button.textContent = 'SCANNING…';
  try {
    let found = [];
    for (const folder of libraryFolders) found.push(...await torrentApi.scanLibraryFolder(folder));
    notify(found.length ? `Found game files: ${found.join(', ')}` : 'Scan complete. No supported game installer found in your selected folders.');
  } catch (error) { notify(error.message || 'Could not scan the selected folders.'); }
  finally { button.textContent = oldLabel; button.disabled = false; }
}
document.querySelector('#scan-button').addEventListener('click', event => scanLibrary(event.currentTarget));
document.querySelectorAll('.setting-tab').forEach(tab => tab.addEventListener('click', () => {
  document.querySelectorAll('.setting-tab').forEach(item => item.classList.toggle('active', item === tab));
  document.querySelectorAll('.settings-panel').forEach(panel => panel.classList.toggle('active', panel.dataset.panel === tab.dataset.setting));
}));
document.querySelector('#scan-local').addEventListener('click', event => scanLibrary(event.currentTarget));
document.querySelector('#download-location').addEventListener('click', () => openInstallModal());
document.querySelector('#add-folder').addEventListener('click', async () => {
  if (!torrentApi) { notify('Add library folders in the desktop launcher.'); return; }
  try {
    const result = await torrentApi.chooseLibraryFolder();
    if (!result.canceled && !libraryFolders.includes(result.path)) {
      libraryFolders.push(result.path);
      localStorage.setItem('forkstar-library-folders', JSON.stringify(libraryFolders));
      document.querySelector('#library-folders-label').textContent = `${libraryFolders.length} folder${libraryFolders.length === 1 ? '' : 's'} selected`;
      notify('Library folder added.');
    }
  } catch (error) { notify(error.message || 'Could not add that folder.'); }
});
document.querySelector('#library-folders-label').textContent = libraryFolders.length ? `${libraryFolders.length} folder${libraryFolders.length === 1 ? '' : 's'} selected` : 'Choose folders to scan for supported game files';

document.addEventListener('click', event => {
  const link = event.target.closest('[data-external-link]');
  if (!link) return;
  event.preventDefault();
  if (torrentApi?.openExternal) torrentApi.openExternal(link.href).catch(error => notify(error.message));
  else notify('Open this link in your browser: ' + link.href);
});

const torrentApi = window.forkstarAPI;
const installModal = document.querySelector('#install-modal');
const installPath = document.querySelector('#install-path');
async function openInstallModal() {
  if (['starting', 'metadata', 'downloading'].includes(lastTorrentState.status)) return;
  if (!torrentApi) { notify('Open Forkstar Games Launcher to choose an install folder.'); return; }
  try {
    const location = await torrentApi.getInstallLocation();
    installPath.value = location.path;
    installPath.dataset.defaultPath = location.defaultPath;
    installModal.classList.add('open');
    document.querySelector('#install-browse').focus();
  } catch (error) { notify(error.message || 'Could not open the install location picker.'); }
}
function closeInstallModal() { installModal.classList.remove('open'); }
document.querySelectorAll('[data-install-open]').forEach(button => {
  if (button.id !== 'home-download') button.addEventListener('click', openInstallModal);
});
document.querySelector('#install-close').addEventListener('click', closeInstallModal);
document.querySelector('#install-cancel').addEventListener('click', closeInstallModal);
document.querySelector('#install-browse').addEventListener('click', async () => {
  try {
    const location = await torrentApi.chooseInstallLocation();
    if (!location.canceled) installPath.value = location.path;
  } catch (error) { notify(error.message || 'Could not choose that folder.'); }
});
document.querySelector('#install-reset').addEventListener('click', async () => {
  try {
    const location = await torrentApi.resetInstallLocation();
    installPath.value = location.path;
    installPath.dataset.defaultPath = location.defaultPath;
  } catch (error) { notify(error.message || 'Could not reset the install folder.'); }
});
document.querySelector('#install-continue').addEventListener('click', async () => {
  const button = document.querySelector('#install-continue');
  button.disabled = true;
  button.textContent = 'STARTING…';
  const state = await startTorrent({ includeExe: document.querySelector('#include-installer-exe').checked });
  button.disabled = false;
  button.textContent = 'CONTINUE';
  if (state) closeInstallModal();
});
installModal.addEventListener('click', event => { if (event.target === installModal) closeInstallModal(); });
document.addEventListener('keydown', event => { if (event.key === 'Escape' && installModal.classList.contains('open')) closeInstallModal(); });
const torrentStatus = document.querySelector('#torrent-status');
const torrentPercent = document.querySelector('#torrent-percent');
const torrentProgress = document.querySelector('#torrent-progress');
const torrentDetails = document.querySelector('#torrent-details');
const torrentSummary = document.querySelector('#torrent-summary');
const pauseDownload = document.querySelector('#pause-download');
const resumeDownload = document.querySelector('#resume-download');
const cancelDownload = document.querySelector('#cancel-download');
const homeDownloadButton = document.querySelector('#home-download');
let lastTorrentState = { status:'idle', progress:0 };

function formatBytes(bytes = 0) {
  if (!bytes) return '0 B';
  const units = ['B','KB','MB','GB','TB'];
  const place = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / (1024 ** place)).toFixed(place ? 1 : 0)} ${units[place]}`;
}
function updateHomeDownloadButton(state = lastTorrentState) {
  const hovered = homeDownloadButton.matches(':hover');
  const percent = Math.round((state.progress || 0) * 100);
  const active = ['starting', 'metadata', 'downloading'].includes(state.status);
  if (active) homeDownloadButton.textContent = hovered ? 'PAUSE DOWNLOAD' : `DOWNLOADING ${percent}%`;
  else if (state.status === 'paused') homeDownloadButton.textContent = hovered ? 'RESUME DOWNLOAD' : 'PAUSED';
  else if (state.status === 'complete') homeDownloadButton.textContent = hovered ? 'OPEN DOWNLOAD FOLDER' : 'DOWNLOAD COMPLETE';
  else if (state.status === 'error') homeDownloadButton.textContent = 'RETRY DOWNLOAD';
  else homeDownloadButton.textContent = 'DOWNLOAD GAME';
  homeDownloadButton.disabled = false;
  homeDownloadButton.setAttribute('aria-label', homeDownloadButton.textContent);
}
function renderTorrentState(state) {
  lastTorrentState = state;
  const percent = Math.max(0, Math.min(100, Math.round((state.progress || 0) * 100)));
  const labels = {idle:'Ready to download',starting:'Connecting to torrent',metadata:'Reading torrent info',downloading:'Downloading Claude Theft Auto XI',paused:'Download paused',complete:'Download complete',error:'Download error'};
  torrentStatus.textContent = labels[state.status] || 'Ready to download';
  torrentPercent.textContent = `${percent}%`;
  torrentProgress.style.width = `${percent}%`;
  if (state.status === 'error') torrentDetails.textContent = state.error || 'The torrent could not be started.';
  else if (state.status === 'complete') torrentDetails.textContent = `Saved to ${state.path || 'your Forkstar downloads folder'}`;
  else if (state.status === 'paused') torrentDetails.textContent = 'Partial data is kept so you can resume later.';
  else torrentDetails.textContent = `${formatBytes(state.downloaded)} of ${formatBytes(state.length)} · ${formatBytes(state.downloadSpeed || 0)}/s · ${state.numPeers || 0} peers`;
  torrentSummary.textContent = state.status === 'complete' ? 'The game files are ready in your Forkstar downloads folder.' : 'Download directly into Forkstar.';
  pauseDownload.hidden = !['starting','metadata','downloading'].includes(state.status);
  resumeDownload.hidden = state.status !== 'paused';
  cancelDownload.hidden = !['starting','metadata','downloading','paused','error'].includes(state.status);
  document.querySelectorAll('[data-install-open]').forEach(button => {
    if (button.id === 'home-download') return;
    button.disabled = ['starting','metadata','downloading'].includes(state.status);
    button.textContent = state.status === 'complete' ? 'DOWNLOAD COMPLETE' : (button.disabled ? 'DOWNLOADING…' : 'START DOWNLOAD');
  });
  updateHomeDownloadButton(state);
}
async function startTorrent(options = {}) {
  if (!torrentApi) { notify('Open Forkstar Games Launcher with npm start to use the in-app torrent engine.'); return null; }
  if (lastTorrentState.status === 'complete') { await torrentApi.openDownloadFolder(); return lastTorrentState; }
  try {
    const state = await torrentApi.startTorrent(options);
    renderTorrentState(state);
    return state;
  } catch (error) { notify(error.message || 'Could not start the torrent.'); return null; }
}
homeDownloadButton.addEventListener('pointerenter', () => updateHomeDownloadButton());
homeDownloadButton.addEventListener('pointerleave', () => updateHomeDownloadButton());
homeDownloadButton.addEventListener('click', async () => {
  const status = lastTorrentState.status;
  if (['starting', 'metadata', 'downloading'].includes(status)) {
    if (!torrentApi) return;
    homeDownloadButton.disabled = true;
    try { renderTorrentState(await torrentApi.pauseTorrent()); }
    catch (error) { notify(error.message || 'Could not pause the download.'); }
    finally { homeDownloadButton.disabled = false; }
  } else if (status === 'paused') {
    const state = await startTorrent();
    if (state) renderTorrentState(state);
  } else if (status === 'complete') {
    if (torrentApi) await torrentApi.openDownloadFolder();
  } else {
    openInstallModal();
  }
});
pauseDownload.addEventListener('click', async () => { if (torrentApi) renderTorrentState(await torrentApi.pauseTorrent()); });
resumeDownload.addEventListener('click', async () => { const state = await startTorrent(); if (state) renderTorrentState(state); });
cancelDownload.addEventListener('click', async () => {
  if (!torrentApi) return;
  try { renderTorrentState(await torrentApi.cancelTorrent()); notify('Download canceled. Partial files were removed.'); }
  catch (error) { notify(error.message || 'Could not cancel the download.'); }
});
document.querySelector('#open-downloads-folder').addEventListener('click', async () => {
  if (torrentApi) await torrentApi.openDownloadFolder();
  else notify('Open Forkstar Games Launcher with npm start to access its download folder.');
});
document.querySelector('#save-provided-build').addEventListener('click', async () => {
  if (!torrentApi) { notify('Open Forkstar Games Launcher with npm start to save the game build.'); return; }
  try { notify(`Saved to ${await torrentApi.saveProvidedBuild()}`); }
  catch (error) { notify(error.message || 'Could not save the game build.'); }
});
if (torrentApi) {
  torrentApi.getTorrentState().then(renderTorrentState).catch(() => {});
  torrentApi.onTorrentState(renderTorrentState);
  torrentApi.getSettings().then(settings => {
    document.querySelectorAll('[data-preference]').forEach(input => {
      input.checked = Boolean(settings[input.dataset.preference]);
      input.addEventListener('change', async () => {
        input.disabled = true;
        try { await torrentApi.updateSetting(input.dataset.preference, input.checked); }
        catch (error) { input.checked = !input.checked; notify(error.message || 'Could not save this setting.'); }
        finally { input.disabled = false; }
      });
    });
  }).catch(() => {});
}
document.querySelector('#uninstall-game').addEventListener('click', async () => {
  if (!torrentApi) { notify('Open Forkstar Games Launcher to uninstall game files.'); return; }
  try { const result = await torrentApi.uninstallGame(); if (!result.canceled) notify('Game files removed.'); }
  catch (error) { notify(error.message || 'Could not uninstall the game files.'); }
});
