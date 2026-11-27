import { app, BrowserWindow, dialog, ipcMain, Menu, shell, Tray } from 'electron';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { access, copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import WebTorrent from 'webtorrent';

const here = path.dirname(fileURLToPath(import.meta.url));
const indexPath = path.join(here, 'index.html');
const entryUrl = pathToFileURL(indexPath).href;
const gameMagnet = 'magnet:?xt=urn:btih:465d6a0eac381e68ca77115f44f19f0c968b9590&tr=udp%3A%2F%2Fopen.tracker.cl%3A1337%2Fannounce';
const portWatchDataUrl = 'https://raw.githubusercontent.com/4lwayz/portwatch-vi/main/data/tracker.json';
const getDefaultDownloadPath = () => path.join(app.getPath('downloads'), 'Forkstar Games Launcher', 'Claude Theft Auto XI');
let selectedDownloadPath;
const getDownloadPath = () => selectedDownloadPath || getDefaultDownloadPath();
const getProvidedBuildPath = () => app.isPackaged
  ? path.join(process.resourcesPath, 'app.asar.unpacked', 'downloads', 'game_scarlett_master.exe')
  : path.join(here, 'downloads', 'game_scarlett_master.exe');

let mainWindow;
let torrentClient;
let activeTorrent;
let downloadStatus = 'idle';
let downloadError = '';
let lastTorrentStats = { progress: 0, downloaded: 0, length: 0, downloadSpeed: 0, numPeers: 0 };
let isQuitting = false;
let tray;
let minimizeOnClose = true;
const preferencesPath = () => path.join(app.getPath('userData'), 'preferences.json');
const defaultPreferences = { minimizeOnClose: true, autoLaunch: false, limitBandwidth: false };
async function readPreferences() {
  try { return { ...defaultPreferences, ...JSON.parse(await readFile(preferencesPath(), 'utf8')) }; }
  catch { return { ...defaultPreferences }; }
}
async function savePreferences(patch) {
  const preferences = { ...await readPreferences(), ...patch };
  await mkdir(path.dirname(preferencesPath()), { recursive: true });
  await writeFile(preferencesPath(), JSON.stringify(preferences, null, 2));
  minimizeOnClose = Boolean(preferences.minimizeOnClose);
  app.setLoginItemSettings({ openAtLogin: Boolean(preferences.autoLaunch) });
  torrentClient?.throttleDownload(preferences.limitBandwidth ? 2 * 1024 * 1024 : -1);
  return preferences;
}

function stateSnapshot() {
  const torrent = activeTorrent;
  if (torrent) {
    if (torrent.done) downloadStatus = 'complete';
    lastTorrentStats = {
      progress: torrent.progress || 0,
      downloaded: torrent.downloaded || 0,
      length: torrent.length || 0,
      downloadSpeed: torrent.downloadSpeed || 0,
      numPeers: torrent.numPeers || 0
    };
  }
  const stats = lastTorrentStats;
  return {
    status: downloadStatus,
    progress: downloadStatus === 'complete' ? 1 : stats.progress,
    downloaded: stats.downloaded,
    length: stats.length,
    downloadSpeed: stats.downloadSpeed,
    numPeers: stats.numPeers,
    path: getDownloadPath(),
    error: downloadError
  };
}

function publishTorrentState() {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('torrent:state-changed', stateSnapshot());
  }
}

function isTrusted(event) {
  return Boolean(mainWindow && event.sender === mainWindow.webContents);
}

function handleTrusted(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrusted(event)) throw new Error('Untrusted launcher request.');
    return handler(...args);
  });
}

function clamp01(value) {
  const number = Number(value);
  return Number.isFinite(number) ? Math.min(1, Math.max(0, number)) : 0;
}

function scoreFork(effort) {
  const groundwork = effort.groundwork || {};
  let score = 10 * (
    .2 * clamp01(groundwork.loader) +
    .28 * clamp01(groundwork.shaders) +
    .32 * clamp01(groundwork.graphics) +
    .2 * clamp01(groundwork.proven)
  );
  const gta = effort.gta || {};
  const ticks = { loads: 10, boots: 20, menu: 30, world: 40, playable: 50 };
  let previous = score;
  let reachedPlayable = false;
  for (const key of Object.keys(ticks)) {
    const raw = gta[key];
    const step = raw === true ? 1 : raw === false || raw == null ? 0 : clamp01(raw);
    if (step >= 1) {
      score = ticks[key];
      previous = score;
      if (key === 'playable') reachedPlayable = true;
      continue;
    }
    if (step > 0) score = Math.max(score, previous + step * (ticks[key] - previous));
    break;
  }
  if (reachedPlayable) {
    const stabilityMap = { unknown: 0, constant: 0, often: .25, sometimes: .55, rarely: .8, stable: 1 };
    const stability = typeof gta.stability === 'number' ? clamp01(gta.stability) : (stabilityMap[gta.stability] || 0);
    const quality = .35 * clamp01(gta.story) + .25 * clamp01(gta.render) + .2 * clamp01((Number(gta.fps) || 0) / 30) + .2 * stability;
    score = 50 + quality * 50;
  }
  if (Number.isFinite(effort.manualScore)) score = Math.min(100, Math.max(0, effort.manualScore));
  return Math.round(score * 10) / 10;
}

async function fetchForkStatus() {
  const response = await fetch(portWatchDataUrl, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error(`PortWatch returned HTTP ${response.status}.`);
  const raw = await response.text();
  if (Buffer.byteLength(raw, 'utf8') > 5_000_000) throw new Error('The public tracker response was too large.');
  const tracker = JSON.parse(raw);
  if (!Array.isArray(tracker.efforts) || tracker.efforts.length > 200) throw new Error('The public tracker data has an unexpected format.');
  const projects = tracker.efforts.map(effort => {
    const repo = typeof effort.repo === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(effort.repo) ? effort.repo : null;
    const name = typeof effort.name === 'string' ? effort.name.slice(0, 100) : 'Unnamed project';
    const owner = repo ? repo.split('/')[0] : name;
    return {
      name,
      owner,
      repo,
      percent: scoreFork(effort),
      status: effort.nuked ? 'Offline / unavailable' : repo ? 'Public repository' : 'Private or unlisted',
      gpu: Array.isArray(effort.gpu) ? effort.gpu.filter(item => typeof item === 'string').slice(0, 4).map(item => item.slice(0, 40)) : [],
      approach: typeof effort.approach === 'string' ? effort.approach.slice(0, 80) : '',
      summary: typeof effort.summary === 'string' ? effort.summary.slice(0, 360) : ''
    };
  });
  return { updated: typeof tracker.updated === 'string' ? tracker.updated : '', projects };
}

async function startTorrent(options = {}) {
  if (activeTorrent && ['starting', 'metadata', 'downloading'].includes(downloadStatus)) return stateSnapshot();
  const wasPaused = downloadStatus === 'paused';
  const downloadPath = getDownloadPath();
  await mkdir(downloadPath, { recursive: true });
  if (options.includeExe === true) {
    await copyFile(getProvidedBuildPath(), path.join(downloadPath, 'CTAXI-Installer.exe'));
  }
  downloadError = '';
  downloadStatus = 'starting';
  if (!wasPaused) lastTorrentStats = { progress: 0, downloaded: 0, length: 0, downloadSpeed: 0, numPeers: 0 };
  publishTorrentState();

  try {
    const torrent = torrentClient.add(gameMagnet, { path: downloadPath });
    activeTorrent = torrent;
    torrent.on('metadata', () => {
      if (activeTorrent === torrent && downloadStatus === 'starting') downloadStatus = 'downloading';
      publishTorrentState();
    });
    torrent.on('download', publishTorrentState);
    torrent.on('done', () => {
      if (activeTorrent === torrent) downloadStatus = 'complete';
      publishTorrentState();
    });
    torrent.on('error', error => {
      if (activeTorrent !== torrent) return;
      downloadStatus = 'error';
      downloadError = error?.message || 'The torrent failed.';
      publishTorrentState();
    });
  } catch (error) {
    activeTorrent = undefined;
    downloadStatus = 'error';
    downloadError = error?.message || 'The torrent could not be started.';
  }
  publishTorrentState();
  return stateSnapshot();
}

async function pauseTorrent() {
  const torrent = activeTorrent;
  if (!torrent) return stateSnapshot();
  stateSnapshot();
  activeTorrent = undefined;
  downloadStatus = 'paused';
  publishTorrentState();
  await new Promise((resolve, reject) => {
    torrent.destroy({ destroyStore: false }, error => error ? reject(error) : resolve());
  });
  return stateSnapshot();
}

async function cancelTorrent() {
  const torrent = activeTorrent;
  if (torrent) {
    activeTorrent = undefined;
    await new Promise(resolve => torrent.destroy({ destroyStore: true }, () => resolve()));
  }
  downloadStatus = 'idle';
  downloadError = '';
  lastTorrentStats = { progress: 0, downloaded: 0, length: 0, downloadSpeed: 0, numPeers: 0 };
  publishTorrentState();
  return stateSnapshot();
}

async function uninstallGame() {
  const folder = getDownloadPath();
  const answer = await dialog.showMessageBox(mainWindow, {
    type: 'warning', buttons: ['Uninstall game files', 'Keep files'], defaultId: 1, cancelId: 1,
    title: 'Uninstall Claude Theft Auto XI',
    message: 'Remove the downloaded game files?',
    detail: `This permanently deletes the contents of:\n${folder}`
  });
  if (answer.response !== 0) return { canceled: true };
  if (activeTorrent) await cancelTorrent();
  const entries = await readdir(folder).catch(error => error.code === 'ENOENT' ? [] : Promise.reject(error));
  await Promise.all(entries.map(entry => rm(path.join(folder, entry), { recursive: true, force: true })));
  downloadStatus = 'idle';
  downloadError = '';
  lastTorrentStats = { progress: 0, downloaded: 0, length: 0, downloadSpeed: 0, numPeers: 0 };
  publishTorrentState();
  return { canceled: false, path: folder };
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 940,
    minHeight: 640,
    show: false,
    frame: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#11121400', symbolColor: '#f4f4f5', height: 40 },
    icon: path.join(here, 'assets', 'forkstar-app.ico'),
    backgroundColor: '#111214',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.webContents.setZoomFactor(1.2);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== entryUrl) event.preventDefault();
  });
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.on('close', event => {
    if (isQuitting) return;
    if (minimizeOnClose) { event.preventDefault(); mainWindow.hide(); }
  });
  mainWindow.on('closed', () => { mainWindow = undefined; });
  mainWindow.loadFile(indexPath);
}

handleTrusted('torrent:start', options => startTorrent(options));
handleTrusted('torrent:pause', pauseTorrent);
handleTrusted('torrent:cancel', cancelTorrent);
handleTrusted('torrent:state', () => stateSnapshot());
handleTrusted('forks:fetch-status', fetchForkStatus);
handleTrusted('install:get-location', () => ({ path: getDownloadPath(), defaultPath: getDefaultDownloadPath() }));
handleTrusted('install:reset-location', () => {
  selectedDownloadPath = undefined;
  return { path: getDefaultDownloadPath(), defaultPath: getDefaultDownloadPath() };
});
handleTrusted('install:choose-location', async () => {
  await mkdir(getDownloadPath(), { recursive: true });
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose CTAXI install location',
    defaultPath: getDownloadPath(),
    properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled || !result.filePaths[0]) return { canceled: true, path: getDownloadPath(), defaultPath: getDefaultDownloadPath() };
  selectedDownloadPath = result.filePaths[0];
  return { canceled: false, path: getDownloadPath(), defaultPath: getDefaultDownloadPath() };
});
handleTrusted('library:choose-folder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, { title: 'Add a game library folder', properties: ['openDirectory', 'createDirectory'] });
  return result.canceled ? { canceled: true } : { canceled: false, path: result.filePaths[0] };
});
handleTrusted('library:scan', async folder => {
  const candidates = [path.join(folder, 'CTAXI-Installer.exe'), path.join(folder, 'game_scarlett_master.exe')];
  const found = [];
  for (const candidate of candidates) {
    try { await access(candidate); found.push(candidate); } catch {}
  }
  return found;
});
handleTrusted('downloads:open-folder', async () => {
  const downloadPath = getDownloadPath();
  await mkdir(downloadPath, { recursive: true });
  return shell.openPath(downloadPath);
});
handleTrusted('downloads:save-provided-build', async () => {
  const downloadPath = getDownloadPath();
  await mkdir(downloadPath, { recursive: true });
  const targetPath = path.join(downloadPath, 'CTAXI-Installer.exe');
  await copyFile(getProvidedBuildPath(), targetPath);
  return targetPath;
});
handleTrusted('game:uninstall', uninstallGame);
handleTrusted('settings:get', readPreferences);
handleTrusted('settings:update', async (key, value) => {
  if (!['minimizeOnClose', 'autoLaunch', 'limitBandwidth'].includes(key) || typeof value !== 'boolean') throw new Error('Unsupported launcher setting.');
  return savePreferences({ [key]: value });
});
handleTrusted('links:open', async url => {
  const allowed = ['https://keys.ahti.lol/', 'https://ahti.lol/', 'https://portwatch-vi.xyz/', 'https://www.reddit.com/user/EdgeDelicious2799/'];
  if (!allowed.includes(url) && !(typeof url === 'string' && /^https:\/\/github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(url))) throw new Error('This link is not allowed.');
  await shell.openExternal(url);
});
app.whenReady().then(() => {
  app.setAppUserModelId('com.forkstar.games-launcher');
  torrentClient = new WebTorrent();
  readPreferences().then(preferences => {
    minimizeOnClose = Boolean(preferences.minimizeOnClose);
    app.setLoginItemSettings({ openAtLogin: Boolean(preferences.autoLaunch) });
    torrentClient.throttleDownload(preferences.limitBandwidth ? 2 * 1024 * 1024 : -1);
  });
  torrentClient.on('error', error => {
    downloadStatus = 'error';
    downloadError = error?.message || 'Torrent client error.';
    publishTorrentState();
  });
  setInterval(publishTorrentState, 700).unref();
  tray = new Tray(path.join(here, 'assets', 'forkstar-app.ico'));
  tray.setToolTip('Forkstar Games Launcher');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Forkstar', click: () => { if (!mainWindow) createWindow(); else { mainWindow.show(); mainWindow.focus(); } } },
    { type: 'separator' },
    { label: 'Quit Forkstar', click: () => app.quit() }
  ]));
  tray.on('click', () => { if (!mainWindow) createWindow(); else { mainWindow.show(); mainWindow.focus(); } });
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('window-all-closed', () => { if (!minimizeOnClose && process.platform !== 'darwin') app.quit(); });
app.on('before-quit', event => {
  if (!torrentClient || isQuitting) return;
  event.preventDefault();
  isQuitting = true;
  torrentClient.destroy(() => app.quit());
});
