import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as bitcoin from 'bitcoinjs-lib'
import {
  AddressError,
  UTXO_CHAIN_IDS,
  UTXO_NETWORKS,
  base58Decode,
  base58Encode,
  base58CheckDecode,
  base58CheckEncode,
  detectAddress,
  isSolanaAddress,
  isTronAddress,
  isUtxoAddress,
  isXrpAddress,
  sameAddress,
  tronToHex20,
  validateFor
} from '../src/main/addresses.ts'
import { CHAIN_IDS } from '../src/shared/chains.ts'

/* ---- Fixtures ------------------------------------------------------------ */

// EIP-55's own test vectors.
const EIP55 = [
  '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed',
  '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359',
  '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB',
  '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb'
]

// The secp256k1 generator point, as a compressed public key: a fixed key for UTXO fixtures.
const PUBKEY = Buffer.from('0279BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798', 'hex')

function utxoAddresses(key) {
  const network = UTXO_NETWORKS[key]
  const out = {
    p2pkh: bitcoin.payments.p2pkh({ pubkey: PUBKEY, network }).address,
    p2sh: bitcoin.payments.p2sh({ redeem: bitcoin.payments.p2wpkh({ pubkey: PUBKEY, network }), network }).address
  }
  if (key !== 'dogecoin') out.p2wpkh = bitcoin.payments.p2wpkh({ pubkey: PUBKEY, network }).address
  return out
}

const BTC = {
  genesis: '1A1zP1eP5QGefi2DMPTfTL5SLmv7DivfNa',
  p2sh: '3J98t1WpEZ73CNmQviecrnyiWrnqRhWNLy',
  bech32: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
  taproot: 'bc1p5cyxnuxmeuwuvkwfem96lqzszd02n6xdcjrs20cac6yqjjwudpxqkedrcr'
}
const LTC = utxoAddresses('litecoin')
const DOGE = utxoAddresses('dogecoin')
const SOL = ['11111111111111111111111111111111', 'So11111111111111111111111111111111111111112', 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v']
const TRX = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t'
const XRP = ['rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh', 'rrrrrrrrrrrrrrrrrrrrrhoLvTp']

/** Flip the case of the last letter in a string, or swap its last character. */
function corrupt(address) {
  for (let i = address.length - 1; i >= 0; i--) {
    const ch = address[i]
    const flipped = ch === ch.toLowerCase() ? ch.toUpperCase() : ch.toLowerCase()
    if (flipped !== ch) return address.slice(0, i) + flipped + address.slice(i + 1)
  }
  throw new Error('no letters')
}

function swapLast(address) {
  const last = address.at(-1)
  return address.slice(0, -1) + (last === '2' ? '3' : '2')
}

/* ---- EVM ----------------------------------------------------------------- */

test('EVM addresses come back EIP-55 checksummed, whatever case they arrive in', () => {
  for (const address of EIP55) {
    for (const input of [address, address.toLowerCase(), '0x' + address.slice(2).toUpperCase(), `  ${address.toLowerCase()}\n`]) {
      const detected = detectAddress(input)
      assert.equal(detected.family, 'evm')
      assert.equal(detected.chainIds, null, 'one EVM address works on every EVM network')
      assert.equal(detected.address, address, input)
      assert.equal(validateFor('evm', 'ethereum', input), address)
    }
  }
})

test('an EVM address with a broken checksum is refused, not corrected', () => {
  for (const address of EIP55) {
    const bad = corrupt(address)
    assert.throws(() => detectAddress(bad), AddressError, bad)
    assert.throws(() => validateFor('evm', 'ethereum', bad), AddressError, bad)
  }
})

test('malformed EVM addresses are refused', () => {
  const good = EIP55[0]
  // Without 0x it isn't recognised from its format alone; validating it as EVM adds the prefix.
  assert.throws(() => detectAddress(good.slice(2)), AddressError)
  assert.equal(validateFor('evm', 'ethereum', good.slice(2).toLowerCase()), good)
  for (const bad of [
    good.slice(0, -1), // 39 hex characters
    good + 'a', // 41
    '0x' + 'g'.repeat(40), // not hex
    '0x',
    '0x0',
    '0X' + good.slice(2).toUpperCase() // capital X
  ]) {
    assert.throws(() => detectAddress(bad), AddressError, bad)
    assert.throws(() => validateFor('evm', 'ethereum', bad), AddressError, bad)
  }
})

/* ---- Bitcoin, Litecoin, Dogecoin ------------------------------------------ */

test('Bitcoin: legacy, P2SH, segwit and Taproot are recognised as Bitcoin', () => {
  for (const address of Object.values(BTC)) {
    const detected = detectAddress(address)
    assert.equal(detected.family, 'utxo', address)
    assert.deepEqual(detected.chainIds, [UTXO_CHAIN_IDS.bitcoin], address)
    assert.equal(detected.address, address)
    assert.equal(validateFor('utxo', 'bitcoin', address), address)
  }
  assert.equal(UTXO_CHAIN_IDS.bitcoin, CHAIN_IDS.bitcoin)
})

test('bech32 addresses are case-insensitive and come back lowercase', () => {
  const upper = BTC.bech32.toUpperCase()
  assert.equal(detectAddress(upper).address, BTC.bech32)
  assert.equal(validateFor('utxo', 'bitcoin', upper), BTC.bech32)
  assert.equal(validateFor('utxo', 'litecoin', LTC.p2wpkh.toUpperCase()), LTC.p2wpkh)
})

test('Bitcoin: a one-character typo fails the checksum', () => {
  for (const address of Object.values(BTC)) {
    const bad = swapLast(address)
    assert.throws(() => detectAddress(bad), AddressError, bad)
    assert.throws(() => validateFor('utxo', 'bitcoin', bad), AddressError, bad)
  }
  // Base58 is case-sensitive: changing a letter's case is a typo, not the same address.
  assert.throws(() => detectAddress(corrupt(BTC.genesis)), AddressError)
})

test('Bitcoin testnet addresses are refused', () => {
  const testnet = bitcoin.payments.p2wpkh({ pubkey: PUBKEY, network: bitcoin.networks.testnet }).address
  const testnetLegacy = bitcoin.payments.p2pkh({ pubkey: PUBKEY, network: bitcoin.networks.testnet }).address
  for (const address of [testnet, testnetLegacy]) {
    assert.throws(() => detectAddress(address), AddressError, address)
    assert.throws(() => validateFor('utxo', 'bitcoin', address), AddressError, address)
  }
})

test('Litecoin and Dogecoin addresses are told apart from Bitcoin and each other', () => {
  for (const [key, set] of [['litecoin', LTC], ['dogecoin', DOGE]]) {
    for (const address of Object.values(set)) {
      const detected = detectAddress(address)
      assert.equal(detected.family, 'utxo', address)
      assert.deepEqual(detected.chainIds, [UTXO_CHAIN_IDS[key]], `${key} ${address}`)
      assert.equal(validateFor('utxo', key, address), address)
      assert.throws(() => validateFor('utxo', 'bitcoin', address), AddressError, `${address} is not Bitcoin`)
      for (const other of ['litecoin', 'dogecoin'].filter((k) => k !== key)) {
        assert.equal(isUtxoAddress(address, other), false, `${address} is not ${other}`)
      }
      assert.throws(() => detectAddress(swapLast(address)), AddressError, `typo in ${address}`)
    }
  }
  for (const address of [BTC.genesis, BTC.bech32, BTC.taproot]) {
    assert.equal(isUtxoAddress(address, 'litecoin'), false, address)
    assert.equal(isUtxoAddress(address, 'dogecoin'), false, address)
  }
  assert.equal(UTXO_CHAIN_IDS.litecoin, CHAIN_IDS.litecoin)
  assert.equal(UTXO_CHAIN_IDS.dogecoin, CHAIN_IDS.dogecoin)
})

test('an unknown UTXO chain key accepts nothing', () => {
  assert.equal(isUtxoAddress(BTC.genesis, 'bitcoincash'), false)
  assert.throws(() => validateFor('utxo', 'bitcoincash', BTC.genesis), AddressError)
})

test('Dogecoin has no segwit, so a bech32 "doge1…" address is refused', () => {
  const network = { ...bitcoin.networks.bitcoin, bech32: 'doge' }
  for (const address of [
    bitcoin.payments.p2wpkh({ hash: Buffer.alloc(20, 7), network }).address,
    bitcoin.payments.p2wsh({ hash: Buffer.alloc(32, 7), network }).address
  ]) {
    assert.match(address, /^doge1/)
    assert.equal(isUtxoAddress(address, 'dogecoin'), false, address)
    assert.equal(isUtxoAddress(address.toUpperCase(), 'dogecoin'), false, address)
    assert.throws(() => validateFor('utxo', 'dogecoin', address), AddressError)
    assert.throws(() => detectAddress(address), AddressError)
  }
})

/* ---- Solana, Tron, XRP ----------------------------------------------------- */

test('Solana: 32-byte base58 keys are recognised', () => {
  for (const address of SOL) {
    assert.equal(isSolanaAddress(address), true, address)
    const detected = detectAddress(address)
    assert.equal(detected.family, 'solana', address)
    assert.equal(detected.address, address, 'returned exactly as given')
    assert.equal(validateFor('solana', 'solana', ` ${address} `), address)
  }
})

test('Solana: wrong length or characters outside base58 are refused', () => {
  const good = SOL[2]
  for (const bad of [good.slice(0, -1) + '0', good.slice(0, -1) + 'O', good.slice(0, -1) + 'I', good.slice(0, -1) + 'l', good.slice(0, 20), good + good, '1'.repeat(31)]) {
    assert.equal(isSolanaAddress(bad), false, bad)
    assert.throws(() => validateFor('solana', 'solana', bad), AddressError, bad)
  }
})

test('Tron: base58check with the 0x41 prefix, and its hex form', () => {
  assert.equal(isTronAddress(TRX), true)
  assert.deepEqual(detectAddress(TRX), { family: 'tron', chainIds: null, address: TRX })
  assert.equal(validateFor('tron', 'tron', TRX), TRX)
  // The USDT contract on Tron, whose hex form is widely published.
  assert.equal(tronToHex20(TRX), 'a614f803b6fd780986a42c78ec9c7f77e6ded13c')
  assert.equal(tronToHex20(TRX).length, 40)
  for (const bad of [corrupt(TRX), swapLast(TRX), TRX.slice(1), BTC.genesis, XRP[0]]) {
    assert.equal(isTronAddress(bad), false, bad)
    assert.throws(() => tronToHex20(bad), AddressError, bad)
  }
})

test('XRP: base58check in the Ripple alphabet, starting with r', () => {
  for (const address of XRP) {
    assert.equal(isXrpAddress(address), true, address)
    assert.deepEqual(detectAddress(address), { family: 'xrp', chainIds: null, address })
    assert.equal(validateFor('xrp', 'xrp', address), address)
  }
  for (const bad of [corrupt(XRP[0]), XRP[0].slice(0, -1), 'x' + XRP[0].slice(1), BTC.genesis, TRX]) {
    assert.equal(isXrpAddress(bad), false, bad)
  }
})

/* ---- Every format, against every family ------------------------------------ */

const SAMPLES = [
  ...EIP55.map((a) => ({ family: 'evm', key: 'ethereum', address: a })),
  ...Object.values(BTC).map((a) => ({ family: 'utxo', key: 'bitcoin', address: a })),
  ...Object.values(LTC).map((a) => ({ family: 'utxo', key: 'litecoin', address: a })),
  ...Object.values(DOGE).map((a) => ({ family: 'utxo', key: 'dogecoin', address: a })),
  ...SOL.map((a) => ({ family: 'solana', key: 'solana', address: a })),
  { family: 'tron', key: 'tron', address: TRX },
  ...XRP.map((a) => ({ family: 'xrp', key: 'xrp', address: a }))
]
const FAMILY_KEYS = { evm: 'ethereum', solana: 'solana', tron: 'tron', xrp: 'xrp' }

test('each sample is detected as its own family, and refused by every other', () => {
  for (const { family, key, address } of SAMPLES) {
    assert.equal(detectAddress(address).family, family, address)
    for (const [other, otherKey] of Object.entries(FAMILY_KEYS)) {
      if (other === family) continue
      assert.throws(() => validateFor(other, otherKey, address), AddressError, `${address} as ${other}`)
    }
    if (family !== 'utxo') {
      for (const utxoKey of Object.keys(UTXO_NETWORKS)) assert.equal(isUtxoAddress(address, utxoKey), false, `${address} as ${utxoKey}`)
    }
    void key
  }
})

test('validation is idempotent: a canonical address validates to itself', () => {
  for (const { family, key, address } of SAMPLES) {
    const once = validateFor(family, key, address)
    assert.equal(validateFor(family, key, once), once, address)
    assert.equal(detectAddress(once).address, once, address)
  }
})

/* ---- Bad input ----------------------------------------------------------- */

test('empty and non-string input is refused with a plain message', () => {
  for (const input of ['', '   ', '\n\t', null, undefined]) {
    assert.throws(() => detectAddress(input), (e) => e instanceof AddressError && e.code === 'BAD_ADDRESS' && /Paste an address/.test(e.message))
  }
  for (const family of ['evm', 'utxo', 'solana', 'tron', 'xrp']) {
    assert.throws(() => validateFor(family, FAMILY_KEYS[family] ?? 'bitcoin', ''), AddressError, family)
    assert.throws(() => validateFor(family, FAMILY_KEYS[family] ?? 'bitcoin', null), AddressError, family)
  }
})

test('names and junk are not addresses', () => {
  for (const input of ['vitalik.eth', 'hello', 'bitcoin:' + BTC.genesis, BTC.genesis + ' ' + BTC.genesis, '<script>', '0'.repeat(200), 'r'.repeat(200)]) {
    assert.throws(() => detectAddress(input), AddressError, input)
  }
})

test('an unknown family validates nothing', () => {
  assert.throws(() => validateFor('cosmos', 'cosmos', EIP55[0]), AddressError)
})

/* ---- Base58 helpers ------------------------------------------------------ */

test('base58 round-trips, keeps leading zero bytes, and rejects bad characters', () => {
  for (const bytes of [new Uint8Array([]), new Uint8Array([0]), new Uint8Array([0, 0, 1, 2, 255]), Uint8Array.from({ length: 32 }, (_, i) => i * 7)]) {
    const text = base58Encode(bytes)
    if (bytes.length === 0) continue
    assert.deepEqual(base58Decode(text), bytes)
  }
  assert.equal(base58Decode(''), null)
  assert.equal(base58Decode('0OIl'), null)
  assert.equal(base58Decode('1'.repeat(129)), null, 'overlong input is refused')
})

test('base58check catches a changed character', () => {
  const payload = Uint8Array.from([0x41, ...Array.from({ length: 20 }, (_, i) => i)])
  const text = base58CheckEncode(payload)
  assert.deepEqual(base58CheckDecode(text), payload)
  assert.equal(base58CheckDecode(swapLast(text)), null)
  assert.equal(base58CheckDecode('1111'), null, 'too short to carry a checksum')
})

/* ---- Equality ------------------------------------------------------------ */

test('sameAddress ignores case only where the format does', () => {
  assert.equal(sameAddress('evm', EIP55[0], EIP55[0].toLowerCase()), true)
  assert.equal(sameAddress('evm', EIP55[0], EIP55[1]), false)
  assert.equal(sameAddress('utxo', BTC.bech32, BTC.bech32.toUpperCase()), true)
  assert.equal(sameAddress('utxo', LTC.p2wpkh, LTC.p2wpkh.toUpperCase()), true)
  assert.equal(sameAddress('utxo', BTC.genesis, BTC.genesis.toLowerCase()), false, 'base58 is case-sensitive')
  assert.equal(sameAddress('solana', SOL[2], SOL[2].toLowerCase()), false)
  assert.equal(sameAddress('tron', TRX, TRX.toLowerCase()), false)
  assert.equal(sameAddress('xrp', XRP[0], XRP[0]), true)
})
