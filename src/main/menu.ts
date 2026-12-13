import type { MenuItemConstructorOptions } from 'electron'

/**
 * The application menu. Built from plain data so it can be tested without
 * Electron; index.ts supplies the actions.
 */

export const REPO_URL = 'https://github.com/gceoale/goldfelty-portfolio-manager'
export const HELP_LINKS = {
  help: 'https://goldfelty.com/help/',
  releaseNotes: `${REPO_URL}/releases`,
  reportProblem: `${REPO_URL}/issues/new`,
  security: 'https://goldfelty.com/security/'
} as const

/**
 * Pages the menu can go to, with the shortcut the page already listens for
 * (App.tsx). The numbers follow the sidebar's order.
 */
export const MENU_PAGES = [
  { id: 'go-overview', label: 'Overview', key: '1' },
  { id: 'go-send', label: 'Send', key: '2' },
  { id: 'go-receive', label: 'Receive', key: '3' },
  { id: 'go-activity', label: 'Activity', key: '4' }
] as const

export interface MenuOptions {
  isMac: boolean
  isDev: boolean
  appName: string
}

export interface MenuActions {
  lock: () => void
  /** Press a shortcut the page handles itself: "," for Settings, "1" to "4" for pages, "k" for the command palette. */
  shortcut: (key: string) => void
  openUrl: (url: string) => void
}

type Item = MenuItemConstructorOptions
const sep: Item = { type: 'separator' }

export function menuTemplate(opts: MenuOptions, actions: MenuActions): Item[] {
  const { isMac, isDev } = opts

  // The page already handles these keys. registerAccelerator: false shows the
  // shortcut in the menu but leaves the key press to the page, which knows
  // whether Goldfelty is locked; clicking the item presses the same key.
  const pageShortcut = (id: string, label: string, key: string): Item => ({
    id,
    label,
    accelerator: `CmdOrCtrl+${key.toUpperCase()}`,
    registerAccelerator: false,
    click: () => actions.shortcut(key)
  })
  const settings = pageShortcut('settings', isMac ? 'Settings…' : 'Settings', ',')
  const lock: Item = { id: 'lock', label: 'Lock Goldfelty', accelerator: 'CmdOrCtrl+L', click: () => actions.lock() }

  const appMenu: Item[] = isMac
    ? [
        {
          label: opts.appName,
          submenu: [
            { role: 'about' },
            sep,
            settings,
            sep,
            lock,
            sep,
            { role: 'services' },
            sep,
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            sep,
            { role: 'quit' }
          ]
        }
      ]
    : []

  const file: Item = {
    label: 'File',
    submenu: isMac ? [{ role: 'close' }] : [settings, sep, lock, sep, { role: 'quit', label: 'Exit' }]
  }

  const edit: Item = {
    label: 'Edit',
    submenu: [
      { role: 'undo' },
      { role: 'redo' },
      sep,
      { role: 'cut' },
      { role: 'copy' },
      { role: 'paste' },
      ...(isMac ? ([{ role: 'pasteAndMatchStyle' }] as Item[]) : []),
      { role: 'delete' },
      sep,
      { role: 'selectAll' }
    ]
  }

  const view: Item = {
    label: 'View',
    submenu: [
      pageShortcut('command-palette', isMac ? 'Command Palette…' : 'Command Palette', 'k'),
      sep,
      ...MENU_PAGES.map((p) => pageShortcut(p.id, p.label, p.key)),
      sep,
      ...(isDev ? ([{ role: 'reload' }, { role: 'forceReload' }, { role: 'toggleDevTools' }, sep] as Item[]) : []),
      { role: 'resetZoom' },
      { role: 'zoomIn' },
      { role: 'zoomOut' },
      sep,
      { role: 'togglefullscreen' }
    ]
  }

  const help: Item = {
    role: 'help',
    submenu: [
      { id: 'help', label: 'Goldfelty Help', click: () => actions.openUrl(HELP_LINKS.help) },
      { id: 'release-notes', label: 'Release Notes', click: () => actions.openUrl(HELP_LINKS.releaseNotes) },
      { id: 'report-problem', label: 'Report a Problem…', click: () => actions.openUrl(HELP_LINKS.reportProblem) },
      sep,
      { id: 'security', label: 'Security', click: () => actions.openUrl(HELP_LINKS.security) },
      // macOS has About in the app menu.
      ...(isMac ? [] : ([sep, { role: 'about' }] as Item[]))
    ]
  }

  return [...appMenu, file, edit, view, { role: 'windowMenu' }, help]
}
