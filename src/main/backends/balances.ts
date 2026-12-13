import { BackendError, BackendRefusal, getJson, jsonRpc, postJson, request, xrplCall } from './http.ts'
import { readXrpAccount } from './xrpl.ts'
import { SOLANA_TOKEN_2022_PROGRAM, SOLANA_TOKEN_PROGRAM, tronToHex20 } from '../addresses.ts'
import type { Chain, Settings, TokenDef } from '../../shared/types.ts'

/**
 * Balances on chains that aren't EVM, one reader per family. Each returns
 * base units per token key. Tokens a reader can't see come back as 0n only
 * when the chain says so; a failed request throws, so the portfolio can fall
 * back to cached figures and mark itself degraded instead of showing zero.
 */

/** Public APIs here are rate-limited; don't ask about the same address more often than this. */
const MIN_INTERVAL_MS: Record<string, number> = { dogecoin: 5 * 60_000 }
const DEFAULT_INTERVAL_MS = 60_000
const recent = new Map<string, { at: number; result: Map<string, bigint> }>()

export function clearBalanceMemory(): void {
  recent.clear()
}

export async function readBalances(chain: Chain, address: string, tokens: TokenDef[], settings: Settings, now = Date.now()): Promise<Map<string, bigint>> {
  const key = `${chain.id}|${address}`
  const hit = recent.get(key)
  if (hit && now - hit.at < (MIN_INTERVAL_MS[chain.key] ?? DEFAULT_INTERVAL_MS)) return hit.result

  let result: Map<string, bigint>
  switch (chain.family) {
    case 'utxo':
      result = await readUtxo(chain, address, tokens, settings)
      break
    case 'solana':
      result = await readSolana(chain, address, tokens, settings)
      break
    case 'tron':
      result = await readTron(chain, address, tokens, settings)
      break
    case 'xrp':
      result = await readXrp(chain, address, tokens, settings)
      break
    default:
      throw new Error(`No balance reader for ${chain.name}.`)
  }
  recent.set(key, { at: now, result })
  return result
}

function nativeOnly(tokens: TokenDef[], value: bigint): Map<string, bigint> {
  const out = new Map<string, bigint>()
  for (const t of tokens) if (t.address === null) out.set(t.key, value)
  return out
}

/* ---- Bitcoin, Litecoin (Esplora) and Dogecoin (Blockchair) --------------------- */

interface EsploraStats {
  funded_txo_sum: number
  spent_txo_sum: number
}

async function readUtxo(chain: Chain, address: string, tokens: TokenDef[], settings: Settings): Promise<Map<string, bigint>> {
  if (chain.key === 'dogecoin') {
    const body = await getJson<{ data?: Record<string, { address?: { balance?: number | string } }> }>(
      chain.id,
      settings,
      `/dashboards/address/${encodeURIComponent(address)}`
    )
    const entry = body.data?.[address]?.address
    if (!entry) throw new Error('Unexpected answer from the Dogecoin API.')
    return nativeOnly(tokens, BigInt(String(entry.balance ?? 0)))
  }
  const body = await getJson<{ chain_stats?: EsploraStats; mempool_stats?: EsploraStats }>(chain.id, settings, `/address/${encodeURIComponent(address)}`)
  if (!body.chain_stats) throw new Error(`Unexpected answer from the ${chain.name} API.`)
  const settled = BigInt(body.chain_stats.funded_txo_sum) - BigInt(body.chain_stats.spent_txo_sum)
  const pending = body.mempool_stats ? BigInt(body.mempool_stats.funded_txo_sum) - BigInt(body.mempool_stats.spent_txo_sum) : 0n
  return nativeOnly(tokens, settled + pending)
}

/* ---- Solana ------------------------------------------------------------------------ */

interface ParsedTokenAccount {
  account?: { data?: { parsed?: { info?: { mint?: string; tokenAmount?: { amount?: string } } } } }
}

const units = (value: unknown, what: string): bigint => {
  if (typeof value === 'string' && /^\d{1,40}$/.test(value)) return BigInt(value)
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value)
  throw new BackendError(`Unexpected ${what} in the answer.`)
}

/**
 * SOL, and every token account the owner has under either token program
 * (the original SPL Token program and Token-2022), summed per mint. Two
 * requests cover every token, however many there are.
 */
async function readSolana(chain: Chain, address: string, tokens: TokenDef[], settings: Settings): Promise<Map<string, bigint>> {
  const out = new Map<string, bigint>()
  const native = tokens.filter((t) => t.address === null)
  const spl = tokens.filter((t) => t.address !== null)
  if (native.length > 0) {
    const r = await jsonRpc<{ value: number }>(chain.id, settings, 'getBalance', [address, { commitment: 'confirmed' }])
    const lamports = units(r?.value, 'SOL balance')
    for (const t of native) out.set(t.key, lamports)
  }
  if (spl.length > 0) {
    const byMint = new Map<string, bigint>()
    for (const programId of [SOLANA_TOKEN_PROGRAM, SOLANA_TOKEN_2022_PROGRAM]) {
      const r = await jsonRpc<{ value: ParsedTokenAccount[] }>(chain.id, settings, 'getTokenAccountsByOwner', [
        address,
        { programId },
        { encoding: 'jsonParsed', commitment: 'confirmed' }
      ])
      if (!Array.isArray(r?.value)) throw new BackendError('Unexpected answer from Solana.')
      for (const acct of r.value) {
        const info = acct.account?.data?.parsed?.info
        if (!info?.mint) continue
        byMint.set(info.mint, (byMint.get(info.mint) ?? 0n) + units(info.tokenAmount?.amount, 'token amount'))
      }
    }
    for (const t of spl) out.set(t.key, byMint.get(t.address!) ?? 0n)
  }
  return out
}

/* ---- Tron -------------------------------------------------------------------------- */

/** balanceOf(address) */
const BALANCE_OF = '70a08231'

/** A TRC-20 balance, asked of the token contract itself. */
export async function readTrc20Balance(chain: Chain, settings: Settings, owner: string, contract: string): Promise<bigint> {
  const r = await postJson<{ result?: { result?: boolean; message?: string }; constant_result?: string[] }>(chain.id, settings, '/wallet/triggerconstantcontract', {
    owner_address: owner,
    contract_address: contract,
    function_selector: 'balanceOf(address)',
    parameter: tronToHex20(owner).padStart(64, '0'),
    visible: true
  })
  const word = r.constant_result?.[0]
  if (!r.result?.result || typeof word !== 'string' || !/^[0-9a-f]{64}$/i.test(word)) throw new BackendError('Unexpected answer from Tron.')
  return BigInt('0x' + word)
}

/**
 * TRX from the account, and each TRC-20 balance from its contract. These
 * are the full node's own calls, so any Tron endpoint can answer them.
 */
async function readTron(chain: Chain, address: string, tokens: TokenDef[], settings: Settings): Promise<Map<string, bigint>> {
  const out = new Map<string, bigint>()
  if (tokens.some((t) => t.address === null)) {
    const account = await postJson<{ balance?: number | string; address?: string }>(chain.id, settings, '/wallet/getaccount', { address, visible: true })
    if (!account || typeof account !== 'object') throw new BackendError('Unexpected answer from Tron.')
    // An address that has never received anything has no account yet: that is a zero balance.
    const sun = account.balance === undefined ? 0n : units(account.balance, 'TRX balance')
    for (const t of tokens) if (t.address === null) out.set(t.key, sun)
  }
  for (const t of tokens) {
    if (t.address !== null) out.set(t.key, await readTrc20Balance(chain, settings, address, t.address))
  }
  return out
}

/* ---- XRP Ledger --------------------------------------------------------------------- */

/** The whole balance, reserve included: it is still the owner's. backends/xrpl.ts says what can be sent. */
async function readXrp(chain: Chain, address: string, tokens: TokenDef[], settings: Settings): Promise<Map<string, bigint>> {
  try {
    const account = await readXrpAccount(chain.id, settings, address)
    return nativeOnly(tokens, account.balance)
  } catch (error) {
    if (error instanceof BackendRefusal && /actNotFound/.test(error.body)) return nativeOnly(tokens, 0n)
    throw error
  }
}

/** The chain's current height from its API, to check an endpoint works. */
export async function readHeight(chain: Chain, settings: Settings): Promise<number> {
  switch (chain.family) {
    case 'utxo':
      if (chain.key === 'dogecoin') {
        const body = await getJson<{ data?: { blocks?: number } }>(chain.id, settings, '/stats')
        return Number(body.data?.blocks ?? NaN)
      }
      return Number((await request(chain.id, settings, '/blocks/tip/height')).trim())
    case 'solana':
      return Number(await jsonRpc<number>(chain.id, settings, 'getBlockHeight', []))
    case 'tron': {
      const body = await postJson<{ block_header?: { raw_data?: { number?: number } } }>(chain.id, settings, '/wallet/getnowblock', {})
      return Number(body.block_header?.raw_data?.number ?? NaN)
    }
    case 'xrp': {
      const result = await xrplCall<{ ledger_current_index?: number }>(chain.id, settings, 'ledger_current', {})
      return Number(result.ledger_current_index ?? NaN)
    }
    default:
      throw new Error('Not a chain with an API.')
  }
}
