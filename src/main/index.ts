import { app, BrowserWindow, Menu, nativeTheme, powerMonitor, screen, session, shell } from 'electron'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Store } from './store.ts'
import { Vault } from './vault.ts'
import { Prefs } from './prefs.ts'
import { registerIpc, startAutoLock, lockApp, type Runtime } from './ipc.ts'
import { registerDeepLinks, onBringForward } from './deepLinks.ts'
import { ConnectionManager } from './connections/index.ts'
import { openConnector } from './connections/hiddenBrowser.ts'
import { disposeProviders } from './rpc.ts'
import { Updater, detectThisInstall, updateArch } from './updater.ts'
import { backgroundFor, placeWindow } from './windowState.ts'
import { externalUrl, isAppUrl as isRendererUrl } from './navigation.ts'
import { menuTemplate } from './menu.ts'

const __dirname = fileURLToPath(new URL('.', import.meta.url))
const isDev = !app.isPackaged
const isMac = process.platform === 'darwin'
const devServer = isDev ? process.env.ELECTRON_RENDERER_URL : undefined

// Every renderer sandboxed, whatever a window's own options say. Skipped only
// when Chromium's own sandbox is switched off on the command line (CI and
// containers running as root), which would otherwise stop child processes
// starting at all; each window still sets sandbox: true regardless.
if (!app.commandLine.hasSwitch('no-sandbox')) app.enableSandbox()

// One store, one process. A second instance would race on the encrypted file,
// so it exits at once; the running one gets its argv (and any link in it)
// through 'second-instance' and comes to the front.
if (!app.requestSingleInstanceLock()) {
  app.quit()
  process.exit(0)
}

app.setName('Goldfelty Portfolio Manager')
// Before ready: macOS can send a launch link as soon as the app starts.
registerDeepLinks()

const rendererFile = join(__dirname, '../renderer/index.html')
const rendererUrl = devServer ?? pathToFileURL(rendererFile).href

let runtime: Runtime | undefined
let prefs: Prefs | undefined
let autoLockTimer: NodeJS.Timeout | undefined
let mainWindow: BrowserWindow | null = null

const isAppUrl = (url: string): boolean => isRendererUrl(url, rendererUrl)

/** Open a link in the user's browser, if it is an https page. */
function openOutside(url: string): void {
  const safe = externalUrl(url)
  if (safe) void shell.openExternal(safe)
}

/**
 * Applies to every web contents the app ever creates, not just the main
 * window: no new windows, no navigation away, no webviews, no redirects.
 */
app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    openOutside(url)
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event, url) => {
    if (isAppUrl(url)) return
    event.preventDefault()
    openOutside(url)
  })
  // Subframes too (the CSP already allows none); the main frame is handled above.
  contents.on('will-frame-navigate', (event) => {
    if (!event.isMainFrame && !isAppUrl(event.url)) event.preventDefault()
  })
  contents.on('will-redirect', (event, url) => {
    if (!isAppUrl(url)) event.preventDefault()
  })
  contents.on('will-attach-webview', (event) => event.preventDefault())
})

function createWindow(): BrowserWindow {
  const workAreas = [screen.getPrimaryDisplay(), ...screen.getAllDisplays()].map((d) => d.workArea)
  const place = placeWindow(prefs?.windowState ?? null, workAreas)
  const window = new BrowserWindow({
    ...place.bounds,
    minWidth: place.minWidth,
    minHeight: place.minHeight,
    // Shown once the first frame is painted, over the page's own background
    // colour, so there's no white flash in dark mode.
    show: false,
    backgroundColor: backgroundFor(nativeTheme.shouldUseDarkColors),
    title: 'Goldfelty',
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: { x: 16, y: 16 },
    autoHideMenuBar: !isMac,
    icon: process.platform === 'linux' ? join(__dirname, '../../resources/icon.png') : undefined,
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      experimentalFeatures: false,
      navigateOnDragDrop: false,
      spellcheck: false,
      devTools: isDev,
      safeDialogs: true
    }
  })

  window.once('ready-to-show', () => {
    if (place.maximized) window.maximize()
    window.show()
  })
  rememberPlacement(window)
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null
  })
  if (devServer) void window.loadURL(devServer)
  else void window.loadFile(rendererFile)
  return window
}

/** Save the window's size and position as they change, so it reopens there. */
function rememberPlacement(window: BrowserWindow): void {
  let timer: NodeJS.Timeout | undefined
  const save = (): void => {
    clearTimeout(timer)
    timer = undefined
    // Full screen and minimised aren't places to come back to; the last normal one stays.
    if (!prefs || window.isDestroyed() || window.isFullScreen() || window.isMinimized()) return
    const b = window.getNormalBounds()
    prefs.setWindowState({
      bounds: { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) },
      maximized: window.isMaximized()
    })
  }
  const later = (): void => {
    clearTimeout(timer)
    timer = setTimeout(save, 500)
  }
  window.on('resize', later)
  window.on('move', later)
  window.on('maximize', later)
  window.on('unmaximize', later)
  window.on('close', save)
}

/** Bring the main window to the front, opening it again if it was closed. */
function showMainWindow(): BrowserWindow | null {
  if (!app.isReady()) return null
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createWindow()
    return mainWindow
  }
  if (mainWindow.isMinimized()) mainWindow.restore()
  if (!mainWindow.isVisible()) mainWindow.show()
  mainWindow.focus()
  return mainWindow
}

/** Press Cmd/Ctrl+key in the page, which handles its own shortcuts (and ignores them while locked). */
function pressShortcut(key: string): void {
  const window = showMainWindow()
  if (!window || window.isDestroyed()) return
  const modifiers: Array<'meta' | 'control'> = [isMac ? 'meta' : 'control']
  window.webContents.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers })
  window.webContents.sendInputEvent({ type: 'keyUp', keyCode: key, modifiers })
}

function lockSession(): void {
  const ses = session.defaultSession

  // The renderer never needs the network: prices, balances and wallets all
  // go through the main process. Any request it makes elsewhere is refused,
  // which backs up the page's own CSP.
  ses.webRequest.onBeforeRequest((details, callback) => {
    const url = details.url
    const allowed =
      url.startsWith('file:') ||
      url.startsWith('devtools:') ||
      url.startsWith('data:') ||
      (devServer !== undefined && (url.startsWith(devServer) || url.startsWith(devServer.replace(/^http/, 'ws'))))
    callback({ cancel: !allowed })
  })

  // No camera, microphone, notifications, clipboard reads, HID, serial...
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  ses.setPermissionCheckHandler(() => false)
  ses.setDevicePermissionHandler(() => false)
  ses.on('will-download', (event) => event.preventDefault())
}

function buildMenu(): void {
  app.setAboutPanelOptions({
    applicationName: app.name,
    applicationVersion: app.getVersion(),
    website: 'https://goldfelty.com'
  })
  const template = menuTemplate(
    { isMac, isDev, appName: app.name },
    {
      lock: () => runtime && lockApp(runtime),
      shortcut: pressShortcut,
      openUrl: openOutside
    }
  )
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

void app.whenReady().then(() => {
  const dataDir = app.getPath('userData')
  prefs = new Prefs(dataDir)
  const store = new Store(dataDir)
  const vault = new Vault(dataDir)
  // Browser wallets are reached through a small connector window, kept out of the way.
  const connections = new ConnectionManager(dataDir, async (url) => {
    await openConnector(url, screen.getPrimaryDisplay().workArea, (u) => shell.openExternal(u))
  })
  const p = prefs
  const updater = new Updater({
    currentVersion: app.getVersion(),
    dataDir,
    install: detectThisInstall(app.isPackaged),
    arch: updateArch(app.runningUnderARM64Translation),
    autoUpdate: () => p.autoUpdate,
    setAutoUpdate: (on) => p.setAutoUpdate(on),
    quit: () => app.quit(),
    onChange: (status) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('updates:changed', status)
    },
    openPath: (path) => shell.openPath(path)
  })

  runtime = {
    store,
    vault,
    prefs,
    connections,
    updater,
    window: () => mainWindow,
    rendererUrl,
    lastBalances: [],
    lastActivity: Date.now()
  }
  const rt = runtime

  // A wallet appearing or dropping must show at once: the user needs to know
  // whether they can still send.
  connections.onChange(() => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('connections:changed')
  })

  nativeTheme.themeSource = prefs.theme
  lockSession()
  registerIpc(rt)
  autoLockTimer = startAutoLock(rt)

  // Walking away from the computer locks Goldfelty too.
  powerMonitor.on('lock-screen', () => lockApp(rt))
  powerMonitor.on('suspend', () => lockApp(rt))

  // Everything the page asks for on load is registered above, in this same
  // tick, so the window can start loading now.
  mainWindow = createWindow()
  buildMenu()

  // Nothing that can wait runs before the window is on screen.
  let deferred = false
  const afterFirstPaint = (): void => {
    if (deferred) return
    deferred = true
    setTimeout(() => updater.start(), 1500).unref()
  }
  mainWindow.once('ready-to-show', afterFirstPaint)
  setTimeout(afterFirstPaint, 10_000).unref()

  // A deep link or a second launch only brings Goldfelty forward.
  onBringForward(() => showMainWindow())

  // Clicking the Dock icon with no window open.
  app.on('activate', () => {
    if (!mainWindow) showMainWindow()
  })

  // Keep the colour behind the page in step with the theme.
  nativeTheme.on('updated', () => {
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.setBackgroundColor(backgroundFor(nativeTheme.shouldUseDarkColors))
  })
})

app.on('window-all-closed', () => {
  // With no window there is nothing to approve sends in; lock regardless.
  if (runtime) lockApp(runtime)
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  if (autoLockTimer) clearInterval(autoLockTimer)
  if (runtime) {
    lockApp(runtime)
    // The bridge holds a listening socket; it must not outlive the app.
    void runtime.connections.shutdown()
  }
  disposeProviders()
})

// A downloaded update goes in as the app quits, if the user hasn't restarted for it already.
app.on('will-quit', () => runtime?.updater.installOnQuit())

// A crashed renderer must not leave Goldfelty unlocked behind it.
app.on('render-process-gone', () => runtime && lockApp(runtime))
