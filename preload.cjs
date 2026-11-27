const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('forkstarAPI', {
  startTorrent: options => ipcRenderer.invoke('torrent:start', options),
  pauseTorrent: () => ipcRenderer.invoke('torrent:pause'),
  cancelTorrent: () => ipcRenderer.invoke('torrent:cancel'),
  getTorrentState: () => ipcRenderer.invoke('torrent:state'),
  openDownloadFolder: () => ipcRenderer.invoke('downloads:open-folder'),
  saveProvidedBuild: () => ipcRenderer.invoke('downloads:save-provided-build'),
  uninstallGame: () => ipcRenderer.invoke('game:uninstall'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSetting: (key, value) => ipcRenderer.invoke('settings:update', key, value),
  openExternal: url => ipcRenderer.invoke('links:open', url),
  fetchForks: () => ipcRenderer.invoke('forks:fetch-status'),
  getInstallLocation: () => ipcRenderer.invoke('install:get-location'),
  resetInstallLocation: () => ipcRenderer.invoke('install:reset-location'),
  chooseInstallLocation: () => ipcRenderer.invoke('install:choose-location'),
  chooseLibraryFolder: () => ipcRenderer.invoke('library:choose-folder'),
  scanLibraryFolder: folder => ipcRenderer.invoke('library:scan', folder),
  onTorrentState: callback => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('torrent:state-changed', listener);
    return () => ipcRenderer.removeListener('torrent:state-changed', listener);
  }
});
