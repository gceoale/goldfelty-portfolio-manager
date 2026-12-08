import { getAddress } from 'ethers'
import { providerFor } from './rpc.ts'
import type { Settings } from '../shared/types.ts'

/** "vitalik.eth", "pay.alice.eth": ENS names Goldfelty will look up. */
export function isEnsName(text: string): boolean {
  return /^(?:[a-z0-9-]+\.)+eth$/i.test(text.trim()) && text.trim().length <= 255
}

export class EnsError extends Error {
  code = 'BAD_RECIPIENT'
}

/**
 * The address an ENS name points to, read from Ethereum mainnet. The same
 * address works on every EVM network. A name that points nowhere is an error,
 * never a guess.
 */
export async function resolveEns(name: string, settings: Settings): Promise<string> {
  const clean = name.trim().toLowerCase()
  let address: string | null
  try {
    address = await Promise.race([
      providerFor(1, settings).resolveName(clean),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), 12_000).unref?.())
    ])
  } catch (error) {
    // The ENS contracts revert for names nobody has registered.
    if ((error as { code?: string }).code === 'CALL_EXCEPTION') throw new EnsError(`${clean} isn’t a registered ENS name.`)
    throw new EnsError(`Couldn’t look up ${clean}. Check your connection and try again.`)
  }
  if (!address) throw new EnsError(`${clean} doesn’t point to an address.`)
  return getAddress(address)
}
