import * as bitcoin from 'bitcoinjs-lib'
import { UTXO_NETWORKS } from '../addresses.ts'
import {
  UtxoError,
  boundFeeRate,
  fetchFeeRate,
  listUtxos,
  paramsFor,
  pushTransaction,
  rawTransaction,
  transactionStatus,
  type InputKind,
  type Utxo
} from './utxoChains.ts'
import type { Chain, Settings } from '../../shared/types.ts'

/**
 * Bitcoin transfers (and, with their own limits, Litecoin and Dogecoin).
 *
 * Goldfelty picks the coins, builds an unsigned PSBT and asks the wallet to
 * sign its inputs. The Goldfelty fee, when there is one, is an extra output
 * of the same transaction, so the wallet shows both payments on one screen
 * and the user approves them together. What comes back is checked against
 * what was asked for, byte for byte, before Goldfelty broadcasts it itself.
 *
 * Every output is at least the chain's dust limit; change smaller than that
 * goes to the miners rather than making an output nobody could spend. Fee
 * rates outside the chain's sane range are refused, as is a network fee
 * larger than the user saw when they reviewed the transfer.
 */

export class BitcoinError extends UtxoError {}

/** Virtual bytes each input type adds once signed. */
const INPUT_VBYTES: Record<InputKind, number> = { p2wpkh: 68, p2tr: 58, 'p2sh-p2wpkh': 91, p2pkh: 148 }
const OVERHEAD_VBYTES = 11
/** Spending more coins than this in one go is never needed and would make huge PSBTs. */
const MAX_INPUTS = 200
const RBF_SEQUENCE = 0xfffffffd

export interface BitcoinPlan {
  psbtHex: string
  /** Indexes of the inputs the wallet must sign: all of them. */
  inputs: number[]
  networkFee: bigint
  feeRate: number
  /** The unsigned transaction, for comparison with what the wallet returns. */
  unsignedTx: string
  outputs: Array<{ address: string; value: bigint }>
  /** Whether the Goldfelty fee is one of the outputs. It is left out when it would be dust. */
  feeIncluded: boolean
}

export interface PlanLimits {
  /** Use this rate (the one the user reviewed) instead of fetching a new one. */
  feeRate?: number
  /** The network fee the user reviewed: the plan may not cost more. */
  maxNetworkFee?: bigint
}

function network(chain: Chain): bitcoin.Network {
  paramsFor(chain)
  const n = UTXO_NETWORKS[chain.key]
  if (!n) throw new BitcoinError(`Goldfelty can’t send on ${chain.name}.`, 'UNSUPPORTED')
  return n
}

function kindOf(script: Uint8Array): InputKind | null {
  if (script.length === 22 && script[0] === 0x00 && script[1] === 0x14) return 'p2wpkh'
  if (script.length === 34 && script[0] === 0x51 && script[1] === 0x20) return 'p2tr'
  if (script.length === 23 && script[0] === 0xa9 && script[1] === 0x14) return 'p2sh-p2wpkh'
  if (script.length === 25 && script[0] === 0x76 && script[1] === 0xa9) return 'p2pkh'
  return null
}

function outputVbytes(script: Uint8Array): number {
  return 8 + 1 + script.length
}

/** How the wallet's own address is spent, and the extra data each type needs in a PSBT. */
function spendInfo(chain: Chain, address: string, publicKey: string | null | undefined, net: bitcoin.Network) {
  let script: Buffer
  try {
    script = bitcoin.address.toOutputScript(address, net)
  } catch {
    throw new BitcoinError(`That isn’t a ${chain.name} address.`, 'BAD_ADDRESS')
  }
  const kind = kindOf(script)
  if (!kind || !paramsFor(chain).kinds.includes(kind)) throw new BitcoinError(`Goldfelty can’t spend from this kind of ${chain.name} address.`, 'UNSUPPORTED_ADDRESS')
  const pubkey = publicKey ? Buffer.from(publicKey, 'hex') : null
  let redeemScript: Buffer | undefined
  let tapInternalKey: Buffer | undefined
  if (kind === 'p2sh-p2wpkh') {
    if (!pubkey || pubkey.length !== 33) throw new BitcoinError('Reconnect this wallet: Goldfelty needs its public key to spend from this address.', 'NO_PUBLIC_KEY')
    const inner = bitcoin.payments.p2wpkh({ pubkey, network: net })
    const outer = bitcoin.payments.p2sh({ redeem: inner, network: net })
    if (outer.address !== address) throw new BitcoinError('The wallet’s public key doesn’t match this address.', 'KEY_MISMATCH')
    redeemScript = inner.output
  }
  if (kind === 'p2tr') {
    const x = pubkey && pubkey.length === 33 ? pubkey.subarray(1) : pubkey
    if (!x || x.length !== 32) throw new BitcoinError('Reconnect this wallet: Goldfelty needs its public key to spend from a Taproot address.', 'NO_PUBLIC_KEY')
    const tr = bitcoin.payments.p2tr({ internalPubkey: x, network: net })
    if (tr.address !== address) throw new BitcoinError('The wallet’s public key doesn’t match this address.', 'KEY_MISMATCH')
    tapInternalKey = x
  }
  return { script, kind, redeemScript, tapInternalKey }
}

/** Base units per vbyte for confirmation within about three blocks, within the chain's sane range. */
export async function feeRate(chain: Chain, settings: Settings): Promise<number> {
  return fetchFeeRate(chain, settings)
}

/**
 * Pick coins and build the PSBT: `to` gets `units`, the fee address (if
 * any) gets its share, and what is left over returns to the sender.
 */
export async function planBitcoin(
  chain: Chain,
  settings: Settings,
  from: { address: string; publicKey?: string | null },
  to: string,
  units: bigint,
  fee: { recipient: string; units: bigint } | null,
  limits: PlanLimits = {}
): Promise<BitcoinPlan> {
  const params = paramsFor(chain)
  const net = network(chain)
  const spend = spendInfo(chain, from.address, from.publicKey, net)
  if (units < params.dust) throw new BitcoinError(`${chain.name} can’t send less than ${params.dust} of its smallest unit.`, 'DUST')
  if (units > BigInt(Number.MAX_SAFE_INTEGER)) throw new BitcoinError('That amount is too large to send in one go.', 'BAD_AMOUNT')

  let toScript: Buffer
  try {
    toScript = bitcoin.address.toOutputScript(to, net)
  } catch {
    throw new BitcoinError(`That isn’t a ${chain.name} address.`, 'BAD_ADDRESS')
  }
  const outputs: Array<{ address: string; value: bigint }> = [{ address: to, value: units }]
  const outScripts: Buffer[] = [toScript]
  // The fee rides along only as a real output: never dust, and only to an address on this chain.
  let feeIncluded = false
  if (fee && fee.units >= params.dust && fee.units <= BigInt(Number.MAX_SAFE_INTEGER)) {
    try {
      outScripts.push(bitcoin.address.toOutputScript(fee.recipient, net))
      outputs.push({ address: fee.recipient, value: fee.units })
      feeIncluded = true
    } catch {
      // Not an address here: no fee rather than a broken transaction.
    }
  }

  const [utxos, rate] = await Promise.all([
    listUtxos(chain, settings, from.address),
    limits.feeRate !== undefined ? boundFeeRate(chain, limits.feeRate) : fetchFeeRate(chain, settings)
  ])

  const changeVbytes = outputVbytes(spend.script)
  const fixedVbytes = OVERHEAD_VBYTES + outScripts.reduce((n, s) => n + outputVbytes(s), 0)
  const target = outputs.reduce((n, o) => n + o.value, 0n)

  // Largest coins first: fewest inputs, so the lowest network fee.
  const coins = [...utxos].sort((a, b) => b.value - a.value).slice(0, MAX_INPUTS)

  const chosen: Utxo[] = []
  let total = 0n
  let change = 0n
  let networkFee = 0n
  let done = false
  for (const coin of coins) {
    chosen.push(coin)
    total += BigInt(coin.value)
    const inputVbytes = chosen.length * INPUT_VBYTES[spend.kind]
    const feeWithChange = BigInt(Math.ceil((fixedVbytes + inputVbytes + changeVbytes) * rate))
    const feeWithout = BigInt(Math.ceil((fixedVbytes + inputVbytes) * rate))
    if (total >= target + feeWithChange + params.dust) {
      change = total - target - feeWithChange
      networkFee = feeWithChange
      done = true
      break
    }
    if (total >= target + feeWithout) {
      // Too little left for a change output above dust: it goes to the miners instead.
      change = 0n
      networkFee = total - target
      done = true
      break
    }
  }
  if (!done) {
    throw new BitcoinError(`There isn’t enough ${params.symbol} at this address to cover this, the fees and the network fee.`, 'INSUFFICIENT')
  }
  if (networkFee > params.maxNetworkFee) {
    throw new BitcoinError(`The ${chain.name} network fee would be unusually high. Nothing was built. Try again later, or with fewer, larger coins.`, 'FEE_TOO_HIGH')
  }
  if (limits.maxNetworkFee !== undefined && networkFee > limits.maxNetworkFee) {
    throw new BitcoinError('The network fee went up since you reviewed this transfer. Review it again.', 'FEE_CHANGED')
  }

  const psbt = new bitcoin.Psbt({ network: net })
  psbt.setVersion(2)
  for (const coin of chosen) {
    const input: Parameters<typeof psbt.addInput>[0] = {
      hash: coin.txid,
      index: coin.vout,
      sequence: RBF_SEQUENCE,
      witnessUtxo: { script: spend.script, value: coin.value }
    }
    if (spend.redeemScript) input.redeemScript = spend.redeemScript
    if (spend.tapInternalKey) input.tapInternalKey = spend.tapInternalKey
    if (spend.kind === 'p2pkh') {
      delete input.witnessUtxo
      input.nonWitnessUtxo = await rawTransaction(chain, settings, coin.txid)
    }
    psbt.addInput(input)
  }
  outputs.forEach((o, i) => psbt.addOutput({ script: outScripts[i], value: Number(o.value) }))
  if (change > 0n) {
    psbt.addOutput({ script: spend.script, value: Number(change) })
    outputs.push({ address: from.address, value: change })
  }

  return {
    psbtHex: psbt.toHex(),
    inputs: chosen.map((_, i) => i),
    networkFee,
    feeRate: rate,
    unsignedTx: unsignedTxHex(psbt),
    outputs,
    feeIncluded
  }
}

function unsignedTxHex(psbt: bitcoin.Psbt): string {
  return (psbt.data.globalMap.unsignedTx as unknown as { toBuffer(): Buffer }).toBuffer().toString('hex')
}

/**
 * bitcoinjs refuses to extract a transaction above its own fee-rate ceiling.
 * The plan already bounded the fee; folded dust change can push the
 * effective rate past that ceiling on Dogecoin, so the plan's bound rules.
 */
const NO_EXTRACT_CEILING = Number.MAX_SAFE_INTEGER

function parsePsbt(text: string, net: bitcoin.Network): bitcoin.Psbt {
  const t = text.trim()
  try {
    if (/^70736274ff[0-9a-f]*$/i.test(t)) return bitcoin.Psbt.fromHex(t, { network: net, maximumFeeRate: NO_EXTRACT_CEILING })
    return bitcoin.Psbt.fromBase64(t, { network: net, maximumFeeRate: NO_EXTRACT_CEILING })
  } catch {
    throw new BitcoinError('The wallet returned something that isn’t a PSBT.', 'BAD_PSBT')
  }
}

/**
 * Check the wallet signed exactly what was planned, finalize it, and return
 * the raw transaction. Throws if anything about the transaction changed.
 */
export function finishBitcoin(chain: Chain, plan: BitcoinPlan, signed: string): { hex: string; txid: string } {
  const net = network(chain)
  const psbt = parsePsbt(signed, net)
  if (unsignedTxHex(psbt) !== plan.unsignedTx) {
    throw new BitcoinError('The wallet changed the transaction before signing it. Nothing was sent.', 'TAMPERED')
  }
  for (let i = 0; i < psbt.inputCount; i++) {
    const input = psbt.data.inputs[i]
    if (input.finalScriptWitness || input.finalScriptSig) continue
    try {
      psbt.finalizeInput(i)
    } catch {
      throw new BitcoinError('The wallet didn’t sign every input. Nothing was sent.', 'UNSIGNED')
    }
  }
  let tx: bitcoin.Transaction
  try {
    tx = psbt.extractTransaction()
  } catch (error) {
    throw new BitcoinError(`The signed transaction isn’t valid: ${(error as Error).message}`, 'BAD_TX')
  }
  return { hex: tx.toHex(), txid: tx.getId() }
}

/** Broadcast through the chain's API. Returns the txid it reports. */
export async function broadcastBitcoin(chain: Chain, settings: Settings, signed: { hex: string; txid: string }): Promise<string> {
  const answer = await pushTransaction(chain, settings, signed.hex)
  if (answer !== signed.txid) throw new BitcoinError('The network gave back a different transaction id. Check the explorer before trying again.', 'TXID_MISMATCH')
  return answer
}

/** 'confirmed' once in a block; 'pending' while in the mempool or unknown. */
export async function bitcoinStatus(chain: Chain, settings: Settings, txid: string): Promise<'confirmed' | 'pending'> {
  return transactionStatus(chain, settings, txid)
}
