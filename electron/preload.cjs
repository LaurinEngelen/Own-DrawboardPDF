const { contextBridge, ipcRenderer, webUtils } = require('electron');
contextBridge.exposeInMainWorld('native', {
  open: (opts) => ipcRenderer.invoke('open', opts),
  openDropped: (file) => ipcRenderer.invoke('open-dropped', webUtils.getPathForFile(file)),
  openListed: (path) => ipcRenderer.invoke('open-listed', path),
  libraryLoad: () => ipcRenderer.invoke('library-load'),
  librarySave: (lib) => ipcRenderer.invoke('library-save', lib),
  libraryPick: (kind) => ipcRenderer.invoke('library-pick', kind),
  libraryDropped: (files) => ipcRenderer.invoke('library-dropped', files.map((f) => webUtils.getPathForFile(f))),
  save: (args) => ipcRenderer.invoke('save', args),
  ocrRecognize: (args) => ipcRenderer.invoke('ocr-recognize', args),
  ocrLanguages: () => ipcRenderer.invoke('ocr-languages'),
  initial: () => ipcRenderer.invoke('initial'),
  onOpenFile: (cb) => ipcRenderer.on('open-file', (_e, f) => cb(f)),
  onCloseRequest: (cb) => ipcRenderer.on('close-request', () => cb()),
  confirmClose: () => ipcRenderer.send('close-confirmed'),
  fullscreen: () => ipcRenderer.send('fullscreen'),
});
