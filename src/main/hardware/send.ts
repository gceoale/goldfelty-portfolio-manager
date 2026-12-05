import { Transaction, getAddress, type JsonRpcProvider } from 'ethers'
import type { HardwareSigner } from './index.ts'
import { attachSignature, HardwareError } from './index.ts'

/** Gas allowance when estimation fails, enough for an ERC-20 transfer. */
const FALLBACK_GAS = 120_000n

/**
 * Build the transaction Goldfelty would otherwise hand a wallet app, have the
 * device sign it, check the signature is the sender's, and broadcast it.
 * Returns the transaction hash.
 */
export async function signAndBroadcast(
  signer: HardwareSigner,
  path: string,
  provider: JsonRpcProvider,
  chainId: number,
  tx: { from: string; to: string; value?: string; data?: string }
): Promise<string> {
  const from = getAddress(tx.from)
  const request = { from, to: tx.to, value: BigInt(tx.value ?? '0x0'), data: tx.data ?? '0x' }
  const [nonce, fees, estimate] = await Promise.all([
    provider.getTransactionCount(from, 'pending'),
    provider.getFeeData(),
    provider.estimateGas(request).catch(() => null)
  ])
  const gasLimit = estimate ? (estimate * 120n) / 100n : FALLBACK_GAS
  const eip1559 = fees.maxFeePerGas != null && fees.maxPriorityFeePerGas != null
  if (!eip1559 && fees.gasPrice == null) throw new HardwareError('The network didn’t give a gas price. Try again in a moment.', 'NO_GAS_PRICE')

  const unsigned = Transaction.from({
    type: eip1559 ? 2 : 0,
    chainId,
    nonce,
    to: request.to,
    value: request.value,
    data: request.data,
    gasLimit,
    ...(eip1559 ? { maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas } : { gasPrice: fees.gasPrice })
  })

  const signed = attachSignature(unsigned, await signer.signTransaction(path, unsigned), from)
  const sent = await provider.broadcastTransaction(signed.serialized)
  return sent.hash
}
