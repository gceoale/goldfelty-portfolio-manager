import type { Chain, RouteOption, TokenDef, WalletKind } from '../../../shared/types.ts'

/**
 * Pure helpers for the Receive page: which wallets and networks to offer,
 * how to show the address, and what to warn about. Kept free of React so the
 * wording and choices can be tested.
 */

export function routeKey(r: Pick<RouteOption, 'walletId' | 'chainId'>): string {
  return `${r.walletId}|${r.chainId}`
}

/**
 * The address in groups of four, for reading aloud or checking by eye. EVM
 * addresses keep their `0x` as a group of its own; other formats have no prefix
 * and are split from the first character.
 */
export function addressGroups(address: string): string[] {
  const hasPrefix = /^0x/i.test(address)
  const body = hasPrefix ? address.slice(2) : address
  const groups = hasPrefix ? [address.slice(0, 2)] : []
  for (let i = 0; i < body.length; i += 4) groups.push(body.slice(i, i + 4))
  return groups
}

export interface WalletChoice {
  walletId: string
  label: string
  color: string
  kind: WalletKind
  providerName: string | null
  address: string
  /** Networks this wallet can receive the asset on. */
  networks: number
}

/** One entry per wallet, in the order the routes came in. */
export function walletChoices(routes: RouteOption[]): WalletChoice[] {
  const byId = new Map<string, WalletChoice>()
  for (const r of routes) {
    const existing = byId.get(r.walletId)
    if (existing) existing.networks += 1
    else
      byId.set(r.walletId, {
        walletId: r.walletId,
        label: r.walletLabel,
        color: r.walletColor,
        kind: r.walletKind,
        providerName: r.providerName,
        address: r.address,
        networks: 1
      })
  }
  return [...byId.values()]
}

/** The networks one wallet can receive on, by name. */
export function networksFor(routes: RouteOption[], walletId: string | null): RouteOption[] {
  if (!walletId) return []
  return routes.filter((r) => r.walletId === walletId).sort((a, b) => a.chainName.localeCompare(b.chainName))
}

/**
 * Which route to select after the wallet changes. Keeps the network the user
 * already chose when the new wallet has it; picks the only network when there
 * is just one; otherwise asks, because guessing the network is how funds get
 * sent to the wrong place.
 */
export function pickRoute(routes: RouteOption[], walletId: string | null, preferredChainId: number | null): string | null {
  const networks = networksFor(routes, walletId)
  if (preferredChainId !== null) {
    const same = networks.find((r) => r.chainId === preferredChainId)
    if (same) return routeKey(same)
  }
  return networks.length === 1 ? routeKey(networks[0]) : null
}

/** The wallet to start on: the only one, or none so the user picks. */
export function initialWallet(routes: RouteOption[]): string | null {
  const wallets = walletChoices(routes)
  return wallets.length === 1 ? wallets[0].walletId : null
}

export interface ReceiveGuidance {
  /** The one line that must not be missed. */
  headline: string
  /** Why it matters, in a sentence. */
  consequence: string
  /** Further notes for this network, token or wallet, most important first. */
  notes: string[]
}

export interface GuidanceInput {
  symbol: string
  chain: Pick<Chain, 'key' | 'name' | 'family'>
  /** The token on this network; null or absent for the network's own coin. */
  token?: Pick<TokenDef, 'address'> | null
  walletKind: WalletKind
  providerName: string | null
}

const HARDWARE_APPS: Record<string, string> = { ledger: 'Ledger Live', trezor: 'Trezor Suite' }

export function receiveGuidance({ symbol, chain, token, walletKind, providerName }: GuidanceInput): ReceiveGuidance {
  const isToken = !!token?.address
  const notes: string[] = []

  if (chain.family === 'evm') {
    notes.push(
      `This address is the same on every EVM network, so it looks right to the sender whichever network they pick. ` +
        `The funds arrive only on the network they send on, so ask them to choose ${chain.name}.`
    )
  }

  if (chain.key === 'bitcoin') {
    notes.push('On-chain bitcoin only. Lightning payments and wrapped BTC on other networks can’t arrive at this address.')
  } else if (chain.family === 'utxo') {
    notes.push(`On-chain ${chain.name} only.`)
  }

  if (chain.family === 'tron' && isToken) {
    notes.push(`${symbol} here is a TRC-20 token. Moving it out later costs TRX in network fees, so keep a little TRX in this wallet.`)
  }

  if (chain.family === 'xrp') {
    notes.push(
      'A new XRP Ledger address only becomes active once it receives at least the network’s reserve; a smaller first payment is refused. ' +
        'This wallet doesn’t need a destination tag; if the sender asks for one, it can be left blank.'
    )
  }

  if (walletKind === 'hardware') {
    const device = providerName ?? 'hardware wallet'
    const app = HARDWARE_APPS[device.toLowerCase()]
    notes.push(
      app
        ? `To check this address on the ${device} screen itself, use Receive in ${app} for the same account and confirm on the device.`
        : `To check this address on the device screen itself, use the device’s own app and confirm on the device.`
    )
  }

  return {
    headline: `Send only ${symbol} on ${chain.name} to this address.`,
    consequence: `Sent on any other network, it won’t arrive on ${chain.name}, and getting it back can be difficult or impossible.`,
    notes
  }
}

/**
 * What to put on the clipboard when the user selects the shown address and
 * copies it: the groups are spaced for reading, but a pasted address must have
 * no spaces or line breaks in it.
 */
export function clipboardText(selected: string): string {
  return selected.replace(/\s+/g, '')
}

/** Whether a Ctrl/Cmd+C press should copy the address rather than do nothing. */
export function shouldCopyOnShortcut(input: {
  key: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
  isMac: boolean
  hasSelection: boolean
  inEditable: boolean
}): boolean {
  const modifier = input.isMac ? input.metaKey && !input.ctrlKey : input.ctrlKey && !input.metaKey
  return modifier && !input.altKey && !input.shiftKey && input.key.toLowerCase() === 'c' && !input.hasSelection && !input.inEditable
}
