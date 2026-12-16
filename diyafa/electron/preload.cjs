const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('diyafaDisk', {
  path: () => ipcRenderer.invoke('disk:path'),
  load: () => ipcRenderer.invoke('disk:load'),
  save: (json) => ipcRenderer.invoke('disk:save', json),
  backupDay: (json, day) => ipcRenderer.invoke('disk:backupDay', json, day),
  fetchIcal: (url) => ipcRenderer.invoke('ical:fetch', url),
  syncIps: () => ipcRenderer.invoke('sync:ips'),
  syncStartHub: (code) => ipcRenderer.invoke('sync:startHub', code),
  syncStopHub: () => ipcRenderer.invoke('sync:stopHub'),
  syncStatus: () => ipcRenderer.invoke('sync:status'),
  syncPull: (host, code) => ipcRenderer.invoke('sync:pull', host, code),
  syncPush: (host, code, json) => ipcRenderer.invoke('sync:push', host, code, json),
  openMail: (msg) => ipcRenderer.invoke('mail:open', msg),
})
