import { Interface, isAddress } from 'ethers'
import { rpcBatch, type RpcCall } from './rpc.ts'
import type { Settings } from '../shared/types.ts'

/**
 * Balance reads through Multicall3.
 *
 * A refresh asks every wallet for its native balance and a `balanceOf` per
 * token, on every network it uses. Sent one by one that is hundreds of calls
 * per network for a large portfolio, and public endpoints throttle it. Multicall3
 * (deployed at the same address on nearly every EVM network) runs a list of
 * reads in one `eth_call`, so the same refresh is a handful of calls.
 *
 * Where the contract is missing or the aggregate call fails, the reads it
 * carried are sent again as a plain batch, and that network skips Multicall3
 * for a while, so a refresh is never worse off than without it.
 */

export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11'

const multicall = new Interface([
  'function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)',
  'function getEthBalance(address addr) view returns (uint256 balance)'
])

/** Reads per aggregate call. A balance read is well under 30k gas, so this stays far below the usual eth_call gas caps. */
export const READS_PER_AGGREGATE = 200
/** No contract at the address: it won't appear soon. */
const MISSING_FOR_MS = 6 * 3600_000
/** The aggregate call failed: try it again after a while. */
const FAILING_FOR_MS = 10 * 60_000

/** Networks skipping Multicall3, with the time they may try it again. */
const skipUntil = new Map<number, number>()

/** Whether reads on this network currently go through Multicall3. */
export function multicallUsable(chainId: number, now = Date.now()): boolean {
  return (skipUntil.get(chainId) ?? 0) <= now
}

/** For tests: forget which networks lack Multicall3. */
export function forgetMulticallState(): void {
  skipUntil.clear()
}

interface Folded {
  target: string
  callData: string
}

const HEX_BYTES = /^0x(?:[0-9a-fA-F]{2})*$/

/** The Multicall3 form of a read, or null for anything it can't carry unchanged. */
function fold(call: RpcCall): Folded | null {
  if (call.params.length !== 2 || call.params[1] !== 'latest') return null
  if (call.method === 'eth_getBalance') {
    const owner = call.params[0]
    if (typeof owner !== 'string' || !isAddress(owner)) return null
    return { target: MULTICALL3, callData: multicall.encodeFunctionData('getEthBalance', [owner]) }
  }
  if (call.method === 'eth_call') {
    const tx = call.params[0] as Record<string, unknown> | null
    if (!tx || typeof tx !== 'object' || Object.keys(tx).some((k) => k !== 'to' && k !== 'data')) return null
    const { to, data } = tx
    if (typeof to !== 'string' || !isAddress(to) || typeof data !== 'string' || !HEX_BYTES.test(data)) return null
    return { target: to, callData: data }
  }
  return null
}

/** The aggregate3 answer, or null when it isn't one for exactly `count` reads. */
function decodeAggregate(raw: string | null, count: number): Array<{ success: boolean; returnData: string }> | null {
  if (!raw || raw === '0x') return null
  try {
    const [entries] = multicall.decodeFunctionResult('aggregate3', raw)
    const list = [...(entries as Array<{ success: boolean; returnData: string }>)]
    if (list.length !== count) return null
    return list.map((e) => ({ success: Boolean(e.success), returnData: String(e.returnData) }))
  } catch {
    return null
  }
}

/** One read's answer in the shape the plain JSON-RPC call would have given. */
function unfold(call: RpcCall, entry: { success: boolean; returnData: string }): string | null {
  if (!entry.success) return null
  if (call.method === 'eth_getBalance') {
    if (entry.returnData.length !== 66) return null
    return `0x${BigInt(entry.returnData).toString(16)}`
  }
  return entry.returnData
}

/**
 * Like `rpcBatch`, with plain `eth_getBalance` and `eth_call` reads at the
 * latest block folded into Multicall3. Answers come back in the same order and
 * shape as `rpcBatch` would give them; anything else in `calls` is sent as is.
 * Throws `RpcUnavailableError` when no endpoint for the network answers.
 */
export async function rpcReads(chainId: number, calls: RpcCall[], settings: Settings): Promise<Array<string | null>> {
  if (calls.length === 0) return []
  const folded = multicallUsable(chainId) ? calls.map(fold) : []
  const foldable: number[] = []
  const plain: number[] = []
  calls.forEach((_, i) => (folded[i] ? foldable : plain).push(i))
  // One or two reads gain nothing from the detour.
  if (foldable.length < 3) return rpcBatch(chainId, calls, settings)

  const groups: number[][] = []
  for (let i = 0; i < foldable.length; i += READS_PER_AGGREGATE) groups.push(foldable.slice(i, i + READS_PER_AGGREGATE))
  const request: RpcCall[] = [
    ...plain.map((i) => calls[i]),
    ...groups.map((group) => ({
      method: 'eth_call',
      params: [
        {
          to: MULTICALL3,
          data: multicall.encodeFunctionData('aggregate3', [group.map((i) => [folded[i]!.target, true, folded[i]!.callData])])
        },
        'latest'
      ]
    }))
  ]
  const answers = await rpcBatch(chainId, request, settings)

  const out: Array<string | null> = new Array(calls.length).fill(null)
  plain.forEach((i, k) => (out[i] = answers[k]))
  const retry: number[] = []
  groups.forEach((group, k) => {
    const raw = answers[plain.length + k]
    const entries = decodeAggregate(raw, group.length)
    if (!entries) {
      skipUntil.set(chainId, Date.now() + (raw === '0x' ? MISSING_FOR_MS : FAILING_FOR_MS))
      retry.push(...group)
      return
    }
    group.forEach((i, j) => (out[i] = unfold(calls[i], entries[j])))
  })

  if (retry.length > 0) {
    const again = await rpcBatch(chainId, retry.map((i) => calls[i]), settings)
    retry.forEach((i, k) => (out[i] = again[k]))
  }
  return out
}
