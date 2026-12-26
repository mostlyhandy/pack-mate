import { contextBridge, ipcRenderer } from 'electron';
import { connectApi, unwrapApiResult } from '../shared/api';

contextBridge.exposeInMainWorld('packMate', connectApi((method, args) => ipcRenderer.invoke('pack-mate', method, args).then(unwrapApiResult)));
