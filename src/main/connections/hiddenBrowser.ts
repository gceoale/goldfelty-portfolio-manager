import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/**
 * Runs Goldfelty's wallet connector out of the user's way.
 *
 * Browser wallets (MetaMask, Rabby, Phantom...) live inside the browser and
 * keep their keys in its profile, so the connector page has to run there. In
 * a Chromium browser (Chrome, Brave, Edge, Vivaldi, Opera) it opens as a small
 * app window, with no tabs or address bar, in the corner of the screen, and is
 * minimised where the system allows it. The wallet's own approval pop-ups
 * still appear when something needs approving. Other browsers get an ordinary
 * tab.
 */

export const CONNECTOR_TITLE = 'Goldfelty Connector'

interface Browser {
  name: string
  exec: string
  /** macOS application name, for minimising its window. */
  macApp?: string
}

type Run = (file: string, args: string[]) => Promise<string>

const run: Run = (file, args) =>
  new Promise((resolve, reject) => {
    execFile(file, args, { timeout: 5_000, windowsHide: true }, (error, stdout) => (error ? reject(error) : resolve(String(stdout))))
  })

const MAC: Record<string, Browser> = {
  'com.google.chrome': { name: 'Chrome', exec: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', macApp: 'Google Chrome' },
  'com.brave.browser': { name: 'Brave', exec: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', macApp: 'Brave Browser' },
  'com.microsoft.edgemac': { name: 'Edge', exec: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', macApp: 'Microsoft Edge' },
  'com.vivaldi.vivaldi': { name: 'Vivaldi', exec: '/Applications/Vivaldi.app/Contents/MacOS/Vivaldi', macApp: 'Vivaldi' },
  'com.operasoftware.opera': { name: 'Opera', exec: '/Applications/Opera.app/Contents/MacOS/Opera', macApp: 'Opera' },
  'org.chromium.chromium': { name: 'Chromium', exec: '/Applications/Chromium.app/Contents/MacOS/Chromium', macApp: 'Chromium' }
}

function winPaths(): Record<string, Browser> {
  const pf = process.env.ProgramFiles ?? 'C:\\Program Files'
  const pf86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)'
  const local = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')
  const pick = (...paths: string[]): string => paths.find((p) => existsSync(p)) ?? paths[0]
  return {
    ChromeHTML: { name: 'Chrome', exec: pick(join(pf, 'Google\\Chrome\\Application\\chrome.exe'), join(pf86, 'Google\\Chrome\\Application\\chrome.exe'), join(local, 'Google\\Chrome\\Application\\chrome.exe')) },
    BraveHTML: { name: 'Brave', exec: pick(join(pf, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe'), join(local, 'BraveSoftware\\Brave-Browser\\Application\\brave.exe')) },
    MSEdgeHTM: { name: 'Edge', exec: pick(join(pf86, 'Microsoft\\Edge\\Application\\msedge.exe'), join(pf, 'Microsoft\\Edge\\Application\\msedge.exe')) },
    VivaldiHTM: { name: 'Vivaldi', exec: join(local, 'Vivaldi\\Application\\vivaldi.exe') },
    OperaStable: { name: 'Opera', exec: join(local, 'Programs\\Opera\\opera.exe') }
  }
}

const LINUX: Record<string, Browser> = {
  'google-chrome.desktop': { name: 'Chrome', exec: 'google-chrome' },
  'google-chrome-stable.desktop': { name: 'Chrome', exec: 'google-chrome-stable' },
  'brave-browser.desktop': { name: 'Brave', exec: 'brave-browser' },
  'com.brave.Browser.desktop': { name: 'Brave', exec: 'brave-browser' },
  'microsoft-edge.desktop': { name: 'Edge', exec: 'microsoft-edge' },
  'vivaldi-stable.desktop': { name: 'Vivaldi', exec: 'vivaldi' },
  'chromium.desktop': { name: 'Chromium', exec: 'chromium' },
  'chromium-browser.desktop': { name: 'Chromium', exec: 'chromium-browser' }
}

async function onPath(cmd: string, exec: Run): Promise<string | null> {
  try {
    const out = (await exec('which', [cmd])).trim()
    return out || null
  } catch {
    return null
  }
}

/** The user's default browser, when it's one that can open an app window. Null otherwise. */
export async function findChromium(platform: NodeJS.Platform = process.platform, exec: Run = run): Promise<Browser | null> {
  try {
    if (platform === 'darwin') {
      const file = join(homedir(), 'Library/Preferences/com.apple.LaunchServices/com.apple.launchservices.secure.plist')
      const json = JSON.parse(await exec('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file])) as {
        LSHandlers?: Array<{ LSHandlerURLScheme?: string; LSHandlerRoleAll?: string }>
      }
      const id = json.LSHandlers?.find((h) => h.LSHandlerURLScheme === 'https' || h.LSHandlerURLScheme === 'http')?.LSHandlerRoleAll?.toLowerCase()
      const hit = id ? MAC[id] : undefined
      return hit && existsSync(hit.exec) ? hit : null
    }
    if (platform === 'win32') {
      const out = await exec('reg', ['query', 'HKCU\\Software\\Microsoft\\Windows\\Shell\\Associations\\UrlAssociations\\https\\UserChoice', '/v', 'ProgId'])
      const progId = /ProgId\s+REG_SZ\s+(\S+)/i.exec(out)?.[1]
      const hit = progId ? winPaths()[progId] : undefined
      return hit && existsSync(hit.exec) ? hit : null
    }
    const desktop = (await exec('xdg-settings', ['get', 'default-web-browser'])).trim()
    const hit = LINUX[desktop]
    if (!hit) return null
    const path = await onPath(hit.exec, exec)
    return path ? { ...hit, exec: path } : null
  } catch {
    return null
  }
}

export interface Area {
  x: number
  y: number
  width: number
  height: number
}

const SIZE = { width: 380, height: 260 }

/**
 * The only URLs the connector is opened at: the bridge's one-time link on
 * loopback. It goes to the browser as part of a command-line switch, so
 * nothing else (no spaces, no leading dash, no other host) is let through.
 */
export function isConnectorUrl(url: string): boolean {
  return /^http:\/\/(localhost|127\.0\.0\.1):\d{1,5}\/open\?t=[A-Za-z0-9_-]{16,128}$/.test(url)
}

/** Open `url` as a small app window in the corner, then try to minimise it. Returns the browser used, or null if it fell back. */
export async function openConnector(
  url: string,
  workArea: Area | null,
  fallback: (url: string) => Promise<void>,
  platform: NodeJS.Platform = process.platform
): Promise<string | null> {
  if (!isConnectorUrl(url)) throw new Error('Not a connector link.')
  const browser = await findChromium(platform)
  if (!browser) {
    await fallback(url)
    return null
  }
  const x = workArea ? workArea.x + workArea.width - SIZE.width - 16 : 0
  const y = workArea ? workArea.y + workArea.height - SIZE.height - 16 : 0
  const args = [`--app=${url}`, `--window-size=${SIZE.width},${SIZE.height}`, `--window-position=${Math.max(0, x)},${Math.max(0, y)}`]
  try {
    // No shell: each argument reaches the browser as exactly one argument.
    const child = spawn(browser.exec, args, { detached: true, stdio: 'ignore', windowsHide: false, shell: false })
    child.on('error', () => void fallback(url))
    child.unref()
  } catch {
    await fallback(url)
    return null
  }
  setTimeout(() => void minimise(browser, platform), 2_500).unref?.()
  return browser.name
}

/** Best effort: out of sight, still running. Nothing breaks if this doesn't work. */
async function minimise(browser: Browser, platform: NodeJS.Platform): Promise<void> {
  try {
    if (platform === 'win32') {
      const script = [
        'Add-Type -Namespace GF -Name W -MemberDefinition \'[DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);\'',
        `Get-Process | Where-Object { $_.MainWindowTitle -like '*${CONNECTOR_TITLE}*' } | ForEach-Object { [GF.W]::ShowWindow($_.MainWindowHandle, 6) | Out-Null }`
      ].join('; ')
      await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script])
    } else if (platform === 'linux') {
      const ids = (await run('xdotool', ['search', '--name', CONNECTOR_TITLE])).trim().split(/\s+/).filter(Boolean)
      for (const id of ids) await run('xdotool', ['windowminimize', id])
    }
    // macOS would need the user's permission to control the browser, so the
    // window stays small in the corner there instead.
    void browser
  } catch {
    // Not available here; the window stays small in the corner.
  }
}
