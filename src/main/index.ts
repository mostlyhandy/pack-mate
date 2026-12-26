import { app, BrowserWindow, dialog, ipcMain } from 'electron';
import { Cause, Effect, Exit } from 'effect';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { legacyPaths } from './legacyPaths';
import { dispatch, ipcResult, makeAppRuntime } from './appLive';
import { IpcContractError } from '../shared/errors';

app.setName('Pack Mate');

const here = dirname(fileURLToPath(import.meta.url));
const renderer = join(here, '../renderer/index.html');
const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL;
const rendererUrl = devUrl ? new URL(devUrl).href : pathToFileURL(renderer).href;
const rendererDocument = rendererUrl.split(/[?#]/, 1)[0];
const isRenderer = (url: string) => url.split(/[?#]/, 1)[0] === rendererDocument;

async function start() {
  await app.whenReady();
  const legacy = legacyPaths(process.platform, app.getPath('home'), app.getPath('appData'), process.env.XDG_DATA_HOME);
  const runtime = makeAppRuntime(join(app.getPath('userData'), 'packmate.db'), legacy);
  let closing = false;
  let disposed = false;
  app.on('before-quit', event => {
    if (disposed) return;
    event.preventDefault();
    if (closing) return;
    closing = true;
    ipcMain.removeHandler('pack-mate');
    void runtime.dispose().then(
      () => { disposed = true; app.quit(); },
      error => {
        console.error('Pack Mate shutdown failed', error);
        app.exit(1);
      },
    );
  });
  const ready = await runtime.runPromiseExit(Effect.void);
  if (Exit.isFailure(ready)) {
    if (closing && Cause.hasInterruptsOnly(ready.cause)) return;
    throw Cause.squash(ready.cause);
  }
  if (closing) return;
  ipcMain.handle('pack-mate', (event, method: unknown, args: unknown) => {
    const frame = event.senderFrame;
    const request = frame && frame === event.sender.mainFrame && isRenderer(frame.url)
      ? dispatch(method, args)
      : Effect.fail(new IpcContractError({ message: 'This window cannot access Pack Mate data.' }));
    return runtime.runPromise(ipcResult(request));
  });

  function window() {
    const win = new BrowserWindow({
      title: 'Pack Mate', width: 1220, height: 820, minWidth: 760, minHeight: 560, show: false,
      backgroundColor: '#17171a',
      webPreferences: {
        preload: join(here, '../preload/index.cjs'),
        contextIsolation: true, nodeIntegration: false, sandbox: true,
      },
    });
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('will-navigate', event => { if (!isRenderer(event.url)) event.preventDefault(); });
    win.once('ready-to-show', () => win.show());
    const loading = devUrl ? win.loadURL(rendererUrl) : win.loadFile(renderer);
    void loading.catch(error => {
      dialog.showErrorBox('Pack Mate could not open', String(error));
      app.quit();
    });
  }

  window();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) window(); });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}

if (app.requestSingleInstanceLock()) {
  app.on('second-instance', () => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  void start().catch(error => {
    dialog.showErrorBox('Pack Mate could not open', String(error));
    app.quit();
  });
} else {
  app.quit();
}
