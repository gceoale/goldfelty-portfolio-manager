import { useEffect, useState, type FormEvent, type JSX } from 'react'
import type { Chain } from '@shared/types.ts'
import { useApp } from '../state/app.tsx'
import { AssetGlyph, Button, Empty, Group, Notice, Row, StatusDot, TextInput, Toggle, Toolbar, WalletGlyph } from '../components/ui.tsx'
import { CheckIcon, CopyIcon, ExternalIcon } from '../components/Icons.tsx'
import { money, relativeTime, tokenAmount } from '../lib/format.ts'
import { addressExplorerUrl, balancesByNetwork, explorerHost, kindLabel, networkChange, reachability, walletNetworks } from '../lib/walletDetail.ts'
import '../styles/wallet-detail.css'

const api = window.goldfelty

/** How many of the other networks to list before asking for a search. */
const MORE_SHOWN = 30
const HIDDEN = '•••'

function ChainName({ chain }: { chain: Pick<Chain, 'name' | 'color'> }): JSX.Element {
  return (
    <span className="chain-label">
      <span className="dot" style={{ background: chain.color }} aria-hidden="true" />
      {chain.name}
    </span>
  )
}

export function WalletDetail({ id }: { id: string }): JSX.Element {
  const { wallets, connections, portfolio, settings, tokens, chains, run, go, notify, openConnect, updateSettings, refreshPortfolio } = useApp()
  const wallet = wallets.find((w) => w.id === id)
  const [label, setLabel] = useState(wallet?.label ?? '')
  const [confirm, setConfirm] = useState<'hide' | 'remove' | null>(null)
  const [copied, setCopied] = useState(false)
  const [showMore, setShowMore] = useState(false)
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1600)
    return () => clearTimeout(timer)
  }, [copied])

  if (!wallet) {
    return (
      <div className="page">
        <Toolbar title="Wallet" />
        <div className="page-body narrow">
          <Empty title="That wallet is no longer in Goldfelty">
            <p>It may have been removed. Its funds are untouched; connect it again any time.</p>
            <Button onClick={() => go({ name: 'overview' })}>Back to Overview</Button>
          </Empty>
        </div>
      </div>
    )
  }

  const currency = settings?.currency ?? 'USD'
  const hide = settings?.hideBalances ?? false
  const enabledChains = settings?.enabledChains ?? []
  const connection = connections.find((c) => c.id === wallet.connectionId)
  const reach = reachability(wallet, connection)
  // A tracked address carries its own note saying where it can be spent from.
  const hint = reach.state === 'readonly' ? (wallet.note ?? reach.hint) : reach.hint
  const app = wallet.providerName ?? 'the wallet'
  const evm = (wallet.family ?? 'evm') === 'evm'
  // Not for tracked addresses: tracking one again is refused while it's in the list, so it could never come back.
  const canHide = wallet.kind !== 'readonly' && !wallet.archived

  const balances = (portfolio?.balances ?? []).filter((b) => b.walletId === wallet.id)
  const groups = balancesByNetwork(balances, chains)
  const total = balances.reduce((s, b) => s + b.value, 0)
  const totals = new Map(groups.map((g) => [g.chain.id, g.total]))
  const networks = walletNetworks(wallet, chains, enabledChains, totals, query)
  const evmCount = chains.filter((c) => c.family === 'evm').length
  // The address's page on the network it's most used on.
  const explorerChain = networks.on[0] ?? chains.find((c) => c.family === (wallet.family ?? 'evm'))
  const stale = balances.some((b) => b.stale)

  const save = async (patch: Parameters<typeof api.wallets.update>[1], done: string): Promise<boolean> => {
    const ok = (await run(api.wallets.update(wallet.id, patch), 'Couldn’t save')) !== null
    if (ok) notify({ tone: 'good', title: done })
    return ok
  }

  const rename = (e: FormEvent): void => {
    e.preventDefault()
    const next = label.trim()
    if (!next || next === wallet.label) return
    void save({ label: next }, 'Renamed')
  }

  const copy = async (): Promise<void> => {
    if (await run(api.app.copy(wallet.address), 'Couldn’t copy')) setCopied(true)
  }

  const openExplorer = (chain: Chain): void => void run(api.app.openExternal(addressExplorerUrl(chain, wallet.address)), 'Couldn’t open the explorer')

  const setNetwork = async (chain: Chain, on: boolean): Promise<void> => {
    const change = networkChange(wallet, chain, on, enabledChains)
    if (!change) {
      if (!on) notify({ tone: 'info', title: 'A wallet needs at least one network', body: 'Turn another one on first.' })
      return
    }
    setBusy(String(chain.id))
    try {
      // Settings first, so the wallet's refresh already reads the new network.
      if (change.enabledChains && !(await updateSettings({ enabledChains: change.enabledChains }))) return
      if (change.chainIds) {
        await run(api.wallets.update(wallet.id, { chainIds: change.chainIds }), 'Couldn’t save')
      } else {
        void refreshPortfolio()
      }
      if (on) setQuery('')
    } finally {
      setBusy(null)
    }
  }

  const reachAction =
    reach.action === 'open-connector' ? (
      <Button small onClick={() => void run(api.connections.openBridge(), 'Couldn’t open the connector')}>
        Open connector
      </Button>
    ) : reach.action === 'connect' ? (
      <Button small onClick={() => openConnect(true)}>
        Connect again
      </Button>
    ) : null

  const shownMore = networks.more.slice(0, MORE_SHOWN)

  return (
    <div className="page">
      <Toolbar title={wallet.label} subtitle={kindLabel(wallet, connection)}>
        {wallet.kind !== 'readonly' ? (
          <>
            <Button small onClick={() => go({ name: 'receive' })}>
              Receive
            </Button>
            <Button
              small
              variant="primary"
              onClick={() => go({ name: 'send' })}
              disabled={!reach.canSend || wallet.archived}
              title={reach.canSend ? undefined : reach.title}
            >
              Send
            </Button>
          </>
        ) : null}
      </Toolbar>
      <div className="page-body narrow wallet-detail">
        {wallet.archived ? (
          <Notice tone="warn">
            <div className="wd-notice">
              <span>
                <strong>Hidden.</strong> This wallet is out of the sidebar, Overview and totals, and Goldfelty doesn’t read its balances.
              </span>
              <Button small onClick={() => void save({ archived: false }, 'Showing again')}>
                Show again
              </Button>
            </div>
          </Notice>
        ) : null}

        <section className="wd-head wallet-head" aria-label="Address">
          <WalletGlyph name={wallet.providerName ?? wallet.label} color={wallet.color} icon={connection?.icon} size={40} />
          <div className="wd-id">
            <div className="wd-address mono" title={wallet.address}>
              {wallet.address}
            </div>
            <div className="wd-actions">
              <Button small onClick={() => void copy()}>
                {copied ? <CheckIcon size={12} /> : <CopyIcon size={12} />} {copied ? 'Copied' : 'Copy address'}
              </Button>
              {explorerChain ? (
                <Button small onClick={() => openExplorer(explorerChain)} title={`Open this address on ${explorerChain.name}’s block explorer`}>
                  <ExternalIcon size={12} /> {explorerHost(explorerChain)}
                </Button>
              ) : null}
            </div>
          </div>
          {!wallet.archived ? (
            <div className="wd-total">
              <div className="wd-total-label">Total</div>
              <div className="wd-total-value">{!portfolio ? '…' : hide ? HIDDEN : money(total, currency)}</div>
            </div>
          ) : null}
        </section>

        <div className={`wd-status wd-status-${reach.state}`}>
          {reach.state !== 'readonly' ? <StatusDot on={reach.state === 'reachable'} label={reach.state === 'reachable' ? 'Reachable' : 'Not reachable'} /> : null}
          <div className="wd-status-text">
            <div className="wd-status-title">{reach.title}</div>
            {hint ? <div className="wd-status-hint">{hint}</div> : null}
          </div>
          {reachAction}
        </div>

        <div className="section-head">
          <h2 className="section-title">Balances</h2>
          {portfolio && !wallet.archived && groups.length ? <span className="muted small">Updated {relativeTime(portfolio.updatedAt)}</span> : null}
        </div>
        {wallet.archived ? (
          <p className="muted">Hidden wallets aren’t read. Show it again to see its balances.</p>
        ) : !portfolio ? (
          <p className="muted">Reading balances…</p>
        ) : networks.on.length === 0 ? (
          <div className="wd-empty">
            <p>No networks are on for this wallet, so nothing is read. Turn one on under Networks below.</p>
          </div>
        ) : groups.length === 0 ? (
          <div className="wd-empty">
            <p>
              Nothing held on the {networks.on.length === 1 ? networks.on[0].name : `${networks.on.length} networks`} this wallet is read on.
            </p>
            {evm ? (
              <p className="muted small">
                If it holds funds elsewhere, turn that network on below, or use Find my networks in Settings to check all {evmCount}.
              </p>
            ) : null}
          </div>
        ) : (
          <>
            <table className="table wd-balances">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th className="num">Amount</th>
                  <th className="num">Value</th>
                </tr>
              </thead>
              {groups.map((g) => (
                <tbody key={g.chain.id}>
                  <tr className="wd-network">
                    <th scope="rowgroup" colSpan={2}>
                      <ChainName chain={g.chain} />
                      <button type="button" className="link wd-explorer" onClick={() => openExplorer(g.chain)} title={`Open on ${explorerHost(g.chain)}`}>
                        {explorerHost(g.chain)} <ExternalIcon size={10} />
                      </button>
                    </th>
                    <th className="num">{hide ? HIDDEN : money(g.total, currency)}</th>
                  </tr>
                  {g.balances.map((b) => {
                    const token = tokens.find((t) => t.key === b.tokenKey)
                    return (
                      <tr key={b.tokenKey}>
                        <td>
                          <span className="asset-cell">
                            <AssetGlyph symbol={b.symbol} color={token?.color ?? '#888888'} size={20} />
                            <span>
                              <span className="wd-symbol">{b.symbol}</span>
                              {token?.name && token.name !== b.symbol ? <span className="wd-token-name">{token.name}</span> : null}
                            </span>
                          </span>
                        </td>
                        <td className="num">{hide ? HIDDEN : tokenAmount(b.amount)}</td>
                        <td className="num">
                          {hide ? HIDDEN : b.value > 0 || !b.amount ? money(b.value, currency) : <span className="muted" title="No price for this token yet">—</span>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              ))}
            </table>
            {portfolio.cached ? (
              <p className="wd-footnote">Figures from the last refresh, shown while Goldfelty reads the networks.</p>
            ) : stale ? (
              <p className="wd-footnote">A network didn’t answer, so some figures are from the last time it did.</p>
            ) : null}
          </>
        )}

        <Group title="Name">
          <form className="row wd-rename" onSubmit={rename}>
            <div className="row-text">
              <label className="row-label" htmlFor="wallet-name">
                Shown as
              </label>
            </div>
            <div className="row-accessory">
              <TextInput id="wallet-name" value={label} maxLength={48} onChange={(e) => setLabel(e.target.value)} />
              <Button type="submit" small disabled={!label.trim() || label.trim() === wallet.label}>
                Rename
              </Button>
            </div>
          </form>
        </Group>

        <Group
          title={evm ? `Networks (${networks.on.length} on)` : 'Network'}
          footer={
            evm
              ? `Balances are read on the networks that are on. Turning one on here also turns it on in Settings › Networks, where Find my networks can check all ${evmCount} for you.`
              : `This address belongs to ${networks.on.map((c) => c.name).join(', ') || 'one network'}, so that’s where it’s read.`
          }
        >
          {networks.on.length === 0 ? <Row label="No networks on" detail="Turn one on below to see this wallet’s balances." /> : null}
          {networks.on.map((c) => {
            const held = totals.get(c.id) ?? 0
            return (
              <Row
                key={c.id}
                label={<ChainName chain={c} />}
                detail={held > 0 ? (hide ? 'Holds funds' : money(held, currency)) : c.testnet ? 'Test network' : 'Nothing held'}
              >
                {evm ? <Toggle label={`Read ${c.name}`} checked onChange={() => busy === null && void setNetwork(c, false)} /> : null}
              </Row>
            )
          })}
          {evm ? (
            <Row
              label="Other networks"
              detail={showMore ? 'Search by name, symbol or chain id.' : `${networks.more.length} more EVM networks Goldfelty can read.`}
            >
              {showMore ? (
                <TextInput
                  className="input-small"
                  placeholder="Search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  aria-label="Search networks"
                  autoFocus
                />
              ) : null}
              <Button
                small
                onClick={() => {
                  setShowMore((v) => !v)
                  setQuery('')
                }}
                aria-expanded={showMore}
              >
                {showMore ? 'Done' : 'Add a network'}
              </Button>
            </Row>
          ) : null}
          {evm && showMore ? (
            <>
              {shownMore.length === 0 ? <Row label={<span className="muted">No networks match “{query.trim()}”.</span>} /> : null}
              {shownMore.map((c) => (
                <Row
                  key={c.id}
                  label={<ChainName chain={c} />}
                  detail={
                    c.testnet
                      ? 'Test network'
                      : wallet.chainIds.includes(c.id)
                        ? 'Off in Settings › Networks'
                        : `${c.nativeSymbol} · chain ${c.id}`
                  }
                >
                  <Toggle label={`Read ${c.name}`} checked={false} onChange={() => busy === null && void setNetwork(c, true)} />
                </Row>
              ))}
              {networks.more.length > shownMore.length ? (
                <Row label={<span className="muted">{networks.more.length - shownMore.length} more. Search to find one.</span>} />
              ) : null}
            </>
          ) : null}
        </Group>

        <Group title={canHide ? 'Hide or remove' : 'Remove'}>
          {canHide ? (
            <Row
              label="Hide this wallet"
              detail={
                confirm === 'hide'
                  ? `It leaves the sidebar, Overview and totals, and Goldfelty stops reading it. Connecting ${app} again brings it back.`
                  : 'Keeps its name and networks, out of sight.'
              }
            >
              {confirm === 'hide' ? (
                <>
                  <Button small onClick={() => setConfirm(null)}>
                    Cancel
                  </Button>
                  <Button
                    small
                    variant="primary"
                    onClick={() => void save({ archived: true }, 'Hidden').then(() => setConfirm(null))}
                  >
                    Hide
                  </Button>
                </>
              ) : (
                <Button small onClick={() => setConfirm('hide')}>
                  Hide…
                </Button>
              )}
            </Row>
          ) : null}
          <Row
            label="Remove from Goldfelty"
            detail={
              confirm === 'remove'
                ? `Remove “${wallet.label}”? Goldfelty forgets this address, its name and its networks. Its funds aren’t touched.`
                : wallet.kind === 'readonly'
                  ? 'The address and its funds are untouched. Track it again any time.'
                  : 'The wallet and its funds are untouched. Connect it again any time.'
            }
          >
            {confirm === 'remove' ? (
              <>
                <Button small onClick={() => setConfirm(null)}>
                  Cancel
                </Button>
                <Button
                  small
                  variant="danger"
                  onClick={() =>
                    void run(api.wallets.remove(wallet.id), 'Couldn’t remove it').then((ok) => {
                      if (!ok) return
                      notify({ tone: 'good', title: `Removed ${wallet.label}` })
                      go({ name: 'overview' })
                    })
                  }
                >
                  Remove
                </Button>
              </>
            ) : (
              <Button small variant="danger" onClick={() => setConfirm('remove')}>
                Remove…
              </Button>
            )}
          </Row>
        </Group>
      </div>
    </div>
  )
}
