const { contextBridge, ipcRenderer } = require('electron');

// Expose only the view preference, rather than arbitrary IPC or Node capabilities.
contextBridge.exposeInMainWorld('eaDesktop', {
  getAIVisibility: () => ipcRenderer.invoke('ea:ai-visibility:get'),
  onAIVisibilityChange: listener => {
    if (typeof listener !== 'function') throw new TypeError('A view listener is required.');
    const receive = (_event, visible) => { if (typeof visible === 'boolean') listener(visible); };
    ipcRenderer.on('ea:ai-visibility-changed', receive);
    return () => ipcRenderer.removeListener('ea:ai-visibility-changed', receive);
  }
});
