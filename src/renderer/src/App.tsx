import { useEffect, useRef, type JSX } from 'react'
import { useApp } from './state/app.tsx'
import { Sidebar, NAV_PAGES } from './components/Sidebar.tsx'
import { ConnectSheet, TrezorPin } from './components/ConnectSheet.tsx'
import { CommandPalette } from './components/CommandPalette.tsx'
import { Toasts } from './components/ui.tsx'
import { Overview } from './views/Overview.tsx'
import { Activity } from './views/Activity.tsx'
import { Send } from './views/Send.tsx'
import { Receive } from './views/Receive.tsx'
import { WalletDetail } from './views/WalletDetail.tsx'
import { Settings } from './views/Settings.tsx'
import { Onboarding } from './views/Onboarding.tsx'
import { Lock } from './views/Lock.tsx'

export function App(): JSX.Element {
  const { status, settings, page, go, connectOpen, toasts, dismiss } = useApp()
  const content = useRef<HTMLElement | null>(null)

  // The content pane outlives page changes, so without this a page opened from
  // a scrolled one starts partway down.
  const pageKey = page.name === 'wallet' ? `wallet:${page.id}` : page.name
  useEffect(() => {
    content.current?.scrollTo(0, 0)
  }, [pageKey])

  useEffect(() => {
    if (status?.platform) document.documentElement.dataset.platform = status.platform
  }, [status?.platform])

  // Set on the page as well as through the OS preference, so a chosen theme
  // applies even where Chromium doesn't follow Electron's theme source.
  const theme = settings?.theme ?? status?.theme ?? 'system'
  useEffect(() => {
    if (theme === 'system') delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = theme
  }, [theme])

  // Cmd/Ctrl+1..4 for the main pages, Cmd/Ctrl+, for Settings. Cmd/Ctrl+K
  // (the command palette) and Cmd/Ctrl+L (Lock, a menu item) live elsewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.metaKey || e.ctrlKey) || !status || status.locked || !status.onboarded) return
      const index = Number(e.key) - 1
      if (index >= 0 && index < NAV_PAGES.length) {
        e.preventDefault()
        go(NAV_PAGES[index])
      } else if (e.key === ',') {
        e.preventDefault()
        go({ name: 'settings' })
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [status, go])

  if (!status) return <div className="blank" />

  let body: JSX.Element
  if (!status.initialized || (!status.onboarded && !status.locked)) body = <Onboarding />
  else if (status.locked) body = <Lock />
  else {
    body = (
      <div className="shell">
        <Sidebar />
        <main className="content" ref={content}>
          {page.name === 'overview' ? <Overview /> : null}
          {page.name === 'activity' ? <Activity /> : null}
          {page.name === 'send' ? <Send key={page.symbol ?? ''} symbol={page.symbol} /> : null}
          {page.name === 'receive' ? <Receive key={page.symbol ?? ''} symbol={page.symbol} /> : null}
          {page.name === 'wallet' ? <WalletDetail key={page.id} id={page.id} /> : null}
          {page.name === 'settings' ? <Settings /> : null}
        </main>
        {connectOpen ? <ConnectSheet /> : null}
        <CommandPalette />
        <TrezorPin />
      </div>
    )
  }

  return (
    <>
      {body}
      <Toasts toasts={toasts} onDismiss={dismiss} />
    </>
  )
}
