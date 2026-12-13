import type { Chain, ChainFamily, TokenDef } from './types.ts'
import { MORE_EVM_CHAINS } from './evmChains.ts'

type EvmSeed = Omit<Chain, 'family' | 'explorerTx' | 'canSend'>

/** EVM networks. One address works on all of them. */
const EVM_SEEDS: EvmSeed[] = [
  {
    id: 1,
    key: 'ethereum',
    name: 'Ethereum',
    shortName: 'ETH',
    nativeSymbol: 'ETH',
    nativeName: 'Ether',
    decimals: 18,
    rpcUrls: ['https://ethereum-rpc.publicnode.com', 'https://rpc.ankr.com/eth', 'https://cloudflare-eth.com'],
    explorer: 'https://etherscan.io',
    color: '#6b7fd7',
    testnet: false
  },
  {
    id: 8453,
    key: 'base',
    name: 'Base',
    shortName: 'BASE',
    nativeSymbol: 'ETH',
    nativeName: 'Ether',
    decimals: 18,
    rpcUrls: ['https://base-rpc.publicnode.com', 'https://mainnet.base.org'],
    explorer: 'https://basescan.org',
    color: '#0052ff',
    testnet: false
  },
  {
    id: 42161,
    key: 'arbitrum',
    name: 'Arbitrum One',
    shortName: 'ARB',
    nativeSymbol: 'ETH',
    nativeName: 'Ether',
    decimals: 18,
    rpcUrls: ['https://arbitrum-one-rpc.publicnode.com', 'https://arb1.arbitrum.io/rpc'],
    explorer: 'https://arbiscan.io',
    color: '#28a0f0',
    testnet: false
  },
  {
    id: 10,
    key: 'optimism',
    name: 'OP Mainnet',
    shortName: 'OP',
    nativeSymbol: 'ETH',
    nativeName: 'Ether',
    decimals: 18,
    rpcUrls: ['https://optimism-rpc.publicnode.com', 'https://mainnet.optimism.io'],
    explorer: 'https://optimistic.etherscan.io',
    color: '#ff0420',
    testnet: false
  },
  {
    id: 137,
    key: 'polygon',
    name: 'Polygon',
    shortName: 'POL',
    nativeSymbol: 'POL',
    nativeName: 'Polygon Ecosystem Token',
    decimals: 18,
    rpcUrls: ['https://polygon-bor-rpc.publicnode.com', 'https://polygon-rpc.com'],
    explorer: 'https://polygonscan.com',
    color: '#8247e5',
    testnet: false
  },
  {
    id: 56,
    key: 'bnb',
    name: 'BNB Smart Chain',
    shortName: 'BNB',
    nativeSymbol: 'BNB',
    nativeName: 'BNB',
    decimals: 18,
    rpcUrls: ['https://bsc-rpc.publicnode.com', 'https://bsc-dataseed.binance.org'],
    explorer: 'https://bscscan.com',
    color: '#f0b90b',
    testnet: false
  },
  {
    id: 43114,
    key: 'avalanche',
    name: 'Avalanche C-Chain',
    shortName: 'AVAX',
    nativeSymbol: 'AVAX',
    nativeName: 'Avalanche',
    decimals: 18,
    rpcUrls: ['https://avalanche-c-chain-rpc.publicnode.com', 'https://api.avax.network/ext/bc/C/rpc'],
    explorer: 'https://snowtrace.io',
    color: '#e84142',
    testnet: false
  },
  {
    id: 11155111,
    key: 'sepolia',
    name: 'Sepolia',
    shortName: 'SEP',
    nativeSymbol: 'ETH',
    nativeName: 'Sepolia Ether',
    decimals: 18,
    rpcUrls: ['https://ethereum-sepolia-rpc.publicnode.com'],
    explorer: 'https://sepolia.etherscan.io',
    color: '#8b95a5',
    testnet: true
  }
]

/**
 * Chains that aren't EVM. Their ids are negative so they can never collide
 * with an EIP-155 chain id. `rpcUrls` are the APIs balances are read from:
 * Esplora for Bitcoin and Litecoin, Blockchair for Dogecoin, Solana and
 * XRPL JSON-RPC, and TronGrid. Each can be replaced in Settings.
 */
const OTHER_CHAINS: Chain[] = [
  {
    id: -1,
    key: 'bitcoin',
    name: 'Bitcoin',
    shortName: 'BTC',
    family: 'utxo',
    nativeSymbol: 'BTC',
    nativeName: 'Bitcoin',
    decimals: 8,
    rpcUrls: ['https://mempool.space/api', 'https://blockstream.info/api'],
    explorer: 'https://mempool.space',
    explorerTx: 'https://mempool.space/tx/{hash}',
    color: '#f7931a',
    testnet: false,
    canSend: true
  },
  {
    id: -2,
    key: 'litecoin',
    name: 'Litecoin',
    shortName: 'LTC',
    family: 'utxo',
    nativeSymbol: 'LTC',
    nativeName: 'Litecoin',
    decimals: 8,
    rpcUrls: ['https://litecoinspace.org/api'],
    explorer: 'https://litecoinspace.org',
    explorerTx: 'https://litecoinspace.org/tx/{hash}',
    color: '#345d9d',
    testnet: false,
    canSend: false
  },
  {
    id: -3,
    key: 'dogecoin',
    name: 'Dogecoin',
    shortName: 'DOGE',
    family: 'utxo',
    nativeSymbol: 'DOGE',
    nativeName: 'Dogecoin',
    decimals: 8,
    rpcUrls: ['https://api.blockchair.com/dogecoin'],
    explorer: 'https://blockchair.com/dogecoin',
    explorerTx: 'https://blockchair.com/dogecoin/transaction/{hash}',
    color: '#c2a633',
    testnet: false,
    canSend: false
  },
  {
    id: -501,
    key: 'solana',
    name: 'Solana',
    shortName: 'SOL',
    family: 'solana',
    nativeSymbol: 'SOL',
    nativeName: 'Solana',
    decimals: 9,
    rpcUrls: ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'],
    explorer: 'https://solscan.io',
    explorerTx: 'https://solscan.io/tx/{hash}',
    color: '#9945ff',
    testnet: false,
    canSend: true
  },
  {
    id: -195,
    key: 'tron',
    name: 'Tron',
    shortName: 'TRX',
    family: 'tron',
    nativeSymbol: 'TRX',
    nativeName: 'Tron',
    decimals: 6,
    rpcUrls: ['https://api.trongrid.io'],
    explorer: 'https://tronscan.org',
    explorerTx: 'https://tronscan.org/#/transaction/{hash}',
    color: '#eb0029',
    testnet: false,
    canSend: true
  },
  {
    id: -144,
    key: 'xrp',
    name: 'XRP Ledger',
    shortName: 'XRP',
    family: 'xrp',
    nativeSymbol: 'XRP',
    nativeName: 'XRP',
    decimals: 6,
    rpcUrls: ['https://xrplcluster.com', 'https://s1.ripple.com:51234'],
    explorer: 'https://livenet.xrpl.org',
    explorerTx: 'https://livenet.xrpl.org/transactions/{hash}',
    color: '#23292f',
    testnet: false,
    canSend: false
  }
]

/** Short labels for the networks above; the rest use their native symbol. */
const MORE_PRICE_IDS = new Map(MORE_EVM_CHAINS.map((c) => [c.id, c.priceId]))

const MORE_SEEDS: EvmSeed[] = MORE_EVM_CHAINS.map((c) => ({
  id: c.id,
  key: c.key,
  name: c.name,
  shortName: c.nativeSymbol.toUpperCase(),
  nativeSymbol: c.nativeSymbol,
  nativeName: c.nativeName,
  decimals: c.decimals,
  rpcUrls: c.rpcUrls,
  explorer: c.explorer,
  color: c.color,
  testnet: false
}))

export const CHAINS: Chain[] = [
  ...[...EVM_SEEDS, ...MORE_SEEDS].map<Chain>((c) => ({ ...c, family: 'evm', explorerTx: `${c.explorer}/tx/{hash}`, canSend: true })),
  ...OTHER_CHAINS
]

/** EVM networks turned on for a new install. Other chains are always on: they cost nothing until a wallet uses them. */
export const DEFAULT_CHAIN_IDS = [1, 8453, 42161, 10, 137]

/** Ids of the chains that aren't EVM, by name. */
export const CHAIN_IDS = { bitcoin: -1, litecoin: -2, dogecoin: -3, solana: -501, tron: -195, xrp: -144 } as const

export const CHAIN_BY_ID = new Map(CHAINS.map((c) => [c.id, c]))

export function getChain(id: number): Chain {
  const chain = CHAIN_BY_ID.get(id)
  if (!chain) throw new Error(`Unknown chain ${id}`)
  return chain
}

export function isEvm(chain: Chain): boolean {
  return chain.family === 'evm'
}

export function chainsOfFamily(family: ChainFamily): Chain[] {
  return CHAINS.filter((c) => c.family === family)
}

/**
 * The chains a wallet of `family` is scanned on: the enabled networks for EVM
 * wallets, and every chain of the family otherwise.
 */
export function chainIdsForFamily(family: ChainFamily, enabledChains: number[]): number[] {
  if (family !== 'evm') return chainsOfFamily(family).map((c) => c.id)
  const enabled = enabledChains.filter((id) => CHAIN_BY_ID.get(id)?.family === 'evm')
  return enabled.length ? enabled : [...DEFAULT_CHAIN_IDS]
}

export function txUrl(chain: Chain, hash: string): string {
  return chain.explorerTx.replace('{hash}', encodeURIComponent(hash))
}

/** Token keys lowercase EVM addresses only; base58 addresses are case-sensitive. */
export function tokenKey(chainId: number, address: string | null): string {
  if (!address) return `${chainId}:native`
  return `${chainId}:${address.startsWith('0x') ? address.toLowerCase() : address}`
}



interface Erc20Seed {
  chainId: number
  address: string
  symbol: string
  name: string
  decimals: number
  priceId: string
  color: string
}

const ERC20_SEEDS: Erc20Seed[] = [
  // Ethereum
  { chainId: 1, address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 1, address: '0xdAC17F958D2ee523a2206206994597C13D831ec7', symbol: 'USDT', name: 'Tether USD', decimals: 6, priceId: 'tether', color: '#26a17b' },
  { chainId: 1, address: '0x6B175474E89094C44Da98b954EedeAC495271d0F', symbol: 'DAI', name: 'Dai Stablecoin', decimals: 18, priceId: 'dai', color: '#f5ac37' },
  { chainId: 1, address: '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599', symbol: 'WBTC', name: 'Wrapped Bitcoin', decimals: 8, priceId: 'wrapped-bitcoin', color: '#f09242' },
  { chainId: 1, address: '0x514910771AF9Ca656af840dff83E8264EcF986CA', symbol: 'LINK', name: 'Chainlink', decimals: 18, priceId: 'chainlink', color: '#2a5ada' },
  { chainId: 1, address: '0x1f9840a85d5aF5bf1D1762F925BDADdC4201F984', symbol: 'UNI', name: 'Uniswap', decimals: 18, priceId: 'uniswap', color: '#ff007a' },
  { chainId: 1, address: '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0', symbol: 'wstETH', name: 'Wrapped stETH', decimals: 18, priceId: 'wrapped-steth', color: '#00a3ff' },
  // Base
  { chainId: 8453, address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 8453, address: '0x50c5725949A6F0c72E6C4a641F24049A917DB0Cb', symbol: 'DAI', name: 'Dai Stablecoin', decimals: 18, priceId: 'dai', color: '#f5ac37' },
  { chainId: 8453, address: '0x4200000000000000000000000000000000000006', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, priceId: 'weth', color: '#6b7fd7' },
  // Arbitrum
  { chainId: 42161, address: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 42161, address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', symbol: 'USDT', name: 'Tether USD', decimals: 6, priceId: 'tether', color: '#26a17b' },
  { chainId: 42161, address: '0x912CE59144191C1204E64559FE8253a0e49E6548', symbol: 'ARB', name: 'Arbitrum', decimals: 18, priceId: 'arbitrum', color: '#28a0f0' },
  { chainId: 42161, address: '0x2f2a2543B76A4166549F7aaB2e75Bef0aefC5B0f', symbol: 'WBTC', name: 'Wrapped Bitcoin', decimals: 8, priceId: 'wrapped-bitcoin', color: '#f09242' },
  // Optimism
  { chainId: 10, address: '0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 10, address: '0x94b008aA00579c1307B0EF2c499aD98a8ce58e58', symbol: 'USDT', name: 'Tether USD', decimals: 6, priceId: 'tether', color: '#26a17b' },
  { chainId: 10, address: '0x4200000000000000000000000000000000000042', symbol: 'OP', name: 'Optimism', decimals: 18, priceId: 'optimism', color: '#ff0420' },
  // Polygon
  { chainId: 137, address: '0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 137, address: '0xc2132D05D31c914a87C6611C10748AEb04B58e8F', symbol: 'USDT', name: 'Tether USD', decimals: 6, priceId: 'tether', color: '#26a17b' },
  { chainId: 137, address: '0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, priceId: 'weth', color: '#6b7fd7' },
  // BNB Smart Chain
  { chainId: 56, address: '0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d', symbol: 'USDC', name: 'USD Coin', decimals: 18, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 56, address: '0x55d398326f99059fF775485246999027B3197955', symbol: 'USDT', name: 'Tether USD', decimals: 18, priceId: 'tether', color: '#26a17b' },
  { chainId: 56, address: '0x2170Ed0880ac9A755fd29B2688956BD959F933F8', symbol: 'ETH', name: 'Binance-Peg Ether', decimals: 18, priceId: 'ethereum', color: '#6b7fd7' },
  // Avalanche
  { chainId: 43114, address: '0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 43114, address: '0x9702230A8Ea53601f5cD2dc00fDBc13d4dF4A8c7', symbol: 'USDT', name: 'Tether USD', decimals: 6, priceId: 'tether', color: '#26a17b' },
  // Stablecoins on more networks. Each contract's symbol and decimals were
  // read from the chain itself when this list was made.
  { chainId: 59144, address: '0x176211869cA2b568f2A7D4EE941E073a821EE1ff', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 59144, address: '0xA219439258ca9da29E9Cc4cE5596924745e12B93', symbol: 'USDT', name: 'Tether USD', decimals: 6, priceId: 'tether', color: '#26a17b' },
  { chainId: 324, address: '0x1d17CBcF0D6D143135aE902365D2E5e2A16538D4', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 324, address: '0x493257fD37EDB34451f62EDf8D2a0C418852bA4C', symbol: 'USDT', name: 'Tether USD', decimals: 6, priceId: 'tether', color: '#26a17b' },
  { chainId: 534352, address: '0x06eFdBFf2a14a7c8E15944D1F4A48F9F95F663A4', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 534352, address: '0xf55BEC9cafDbE8730f096Aa55dad6D22d44099Df', symbol: 'USDT', name: 'Tether USD', decimals: 6, priceId: 'tether', color: '#26a17b' },
  { chainId: 5000, address: '0x09Bc4E0D864854c6aFB6eB9A9cdF58aC190D0dF9', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 5000, address: '0x201EBa5CC46D216Ce6DC03F6a759e8E766e956aE', symbol: 'USDT', name: 'Tether USD', decimals: 6, priceId: 'tether', color: '#26a17b' },
  { chainId: 100, address: '0x2a22f9c3b484c3629090FeED35F17Ff8F88f76F0', symbol: 'USDC', name: 'USD Coin (bridged)', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 100, address: '0x4ECaBa5870353805a9F068101A40E0f32ed605C6', symbol: 'USDT', name: 'Tether USD', decimals: 6, priceId: 'tether', color: '#26a17b' },
  { chainId: 42220, address: '0xcebA9300f2b948710d2653dD7B07f33A8B32118C', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 42220, address: '0x48065fbBE25f71C9282ddf5e1cD6D6A887483D5e', symbol: 'USDT', name: 'Tether USD', decimals: 6, priceId: 'tether', color: '#26a17b' },
  { chainId: 146, address: '0x29219dd400f2Bf60E5a23d13Be72B486D4038894', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 130, address: '0x078D782b760474a361dDA0AF3839290b0EF57AD6', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 204, address: '0x9e5AAC1Ba1a2e6aEd6b32689DFcF62A509Ca96f3', symbol: 'USDT', name: 'Tether USD', decimals: 18, priceId: 'tether', color: '#26a17b' },
  { chainId: 8217, address: '0xd077A400968890Eacc75cdc901F0356c943e4fDb', symbol: 'USDT', name: 'Tether USD', decimals: 6, priceId: 'tether', color: '#26a17b' },
  { chainId: 25, address: '0xc21223249CA28397B4B6541dfFaEcC539BfF0c59', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 80094, address: '0x549943e04f40284185054145c6E4e9568C1D3241', symbol: 'USDC', name: 'USD Coin (bridged)', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 480, address: '0x79A02482A880bCE3F13e09Da970dC34db4CD24d1', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 1329, address: '0x3894085Ef7Ff0f0aeDf52E2A2704928d1Ec074F1', symbol: 'USDC', name: 'USD Coin (bridged)', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 999, address: '0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb', symbol: 'USDT', name: 'Tether USD (bridged)', decimals: 6, priceId: 'tether', color: '#26a17b' },
  { chainId: 9745, address: '0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb', symbol: 'USDT', name: 'Tether USD (bridged)', decimals: 6, priceId: 'tether', color: '#26a17b' },
  { chainId: 57073, address: '0x0200C29006150606B650577BBE7B6248F58470c1', symbol: 'USDT', name: 'Tether USD (bridged)', decimals: 6, priceId: 'tether', color: '#26a17b' },
  { chainId: 8453, address: '0xfde4C96c8593536E31F229EA8f37b2ADa2699bb2', symbol: 'USDT', name: 'Tether USD', decimals: 6, priceId: 'tether', color: '#26a17b' },
  { chainId: 143, address: '0x754704Bc059F8C67012fEd69BC8A327a5aafb603', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 1, address: '0x6c3ea9036406852006290770BEdFcAbA0e23A0e8', symbol: 'PYUSD', name: 'PayPal USD', decimals: 6, priceId: 'paypal-usd', color: '#0070e0' },
  { chainId: 1, address: '0x4c9EDD5852cd905f086C759E8383e09bff1E68B3', symbol: 'USDe', name: 'Ethena USDe', decimals: 18, priceId: 'ethena-usde', color: '#111111' },
  { chainId: 13371, address: '0x6de8aCC0D406837030CE4dd28e7c08C5a96a30d2', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 1088, address: '0xEA32A96608495e54156Ae48931A7c20f0dcc1a21', symbol: 'USDC', name: 'USD Coin (bridged)', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 2020, address: '0x0B7007c13325C48911F73A2daD5FA5dCBf808aDc', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 167000, address: '0x07d83526730c7438048D55A4fc0b850e2aaB6f0b', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 34443, address: '0xd988097fb8612cc24eeC14542bC03424c656005f', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  // Widely held tokens. Each address is the one CoinGecko lists for the
  // token on that chain, and each contract’s symbol and decimals were read
  // from the chain itself (scripts/verify-tokens.mjs checks them all again).
  // Ethereum
  { chainId: 1, address: '0xae7ab96520DE3A18E5e111B5EaAb095312D7fE84', symbol: 'stETH', name: 'Lido Staked Ether', decimals: 18, priceId: 'staked-ether', color: '#00a3ff' },
  { chainId: 1, address: '0xae78736Cd615f374D3085123A210448E74Fc6393', symbol: 'rETH', name: 'Rocket Pool ETH', decimals: 18, priceId: 'rocket-pool-eth', color: '#ff6e30' },
  { chainId: 1, address: '0xBe9895146f7AF43049ca1c1AE358B0541Ea49704', symbol: 'cbETH', name: 'Coinbase Wrapped Staked ETH', decimals: 18, priceId: 'coinbase-wrapped-staked-eth', color: '#0052ff' },
  { chainId: 1, address: '0xCd5fE23C85820F7B72D0926FC9b05b43E359b7ee', symbol: 'weETH', name: 'Wrapped eETH', decimals: 18, priceId: 'wrapped-eeth', color: '#5b4dc8' },
  { chainId: 1, address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, priceId: 'weth', color: '#6b7fd7' },
  { chainId: 1, address: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', symbol: 'cbBTC', name: 'Coinbase Wrapped BTC', decimals: 8, priceId: 'coinbase-wrapped-btc', color: '#0052ff' },
  { chainId: 1, address: '0x7Fc66500c84A76Ad7e9c93437bFc5Ac33E2DDaE9', symbol: 'AAVE', name: 'Aave', decimals: 18, priceId: 'aave', color: '#b6509e' },
  { chainId: 1, address: '0x5A98FcBEA516Cf06857215779Fd812CA3beF1B32', symbol: 'LDO', name: 'Lido DAO', decimals: 18, priceId: 'lido-dao', color: '#f69988' },
  { chainId: 1, address: '0x6982508145454Ce325dDbE47a25d4ec3d2311933', symbol: 'PEPE', name: 'Pepe', decimals: 18, priceId: 'pepe', color: '#4c9540' },
  { chainId: 1, address: '0x95aD61b0a150d79219dCF64E1E6Cc01f0B64C4cE', symbol: 'SHIB', name: 'Shiba Inu', decimals: 18, priceId: 'shiba-inu', color: '#ffa409' },
  { chainId: 1, address: '0x57e114B691Db790C35207b2e685D4A43181e6061', symbol: 'ENA', name: 'Ethena', decimals: 18, priceId: 'ethena', color: '#111111' },
  { chainId: 1, address: '0xfAbA6f8e4a5E8Ab82F62fe7C39859FA577269BE3', symbol: 'ONDO', name: 'Ondo', decimals: 18, priceId: 'ondo-finance', color: '#1f3c88' },
  { chainId: 1, address: '0x9D39A5DE30e57443BfF2A8307A4256c8797A3497', symbol: 'sUSDe', name: 'Ethena Staked USDe', decimals: 18, priceId: 'ethena-staked-usde', color: '#111111' },
  { chainId: 1, address: '0x9f8F72aA9304c8B593d555F12eF6589cC3A579A2', symbol: 'MKR', name: 'Maker', decimals: 18, priceId: 'maker', color: '#1aab9b' },
  { chainId: 1, address: '0x56072C95FAA701256059aa122697B133aDEd9279', symbol: 'SKY', name: 'Sky', decimals: 18, priceId: 'sky', color: '#6d5ae6' },
  { chainId: 1, address: '0xdC035D45d973E3EC169d2276DDab16f1e407384F', symbol: 'USDS', name: 'Sky Dollar', decimals: 18, priceId: 'usds', color: '#f5ac37' },
  { chainId: 1, address: '0x455e53CBB86018Ac2B8092FdCd39d8444aFFC3F6', symbol: 'POL', name: 'Polygon Ecosystem Token', decimals: 18, priceId: 'polygon-ecosystem-token', color: '#8247e5' },
  { chainId: 1, address: '0xc944E90C64B2c07662A292be6244BDf05Cda44a7', symbol: 'GRT', name: 'The Graph', decimals: 18, priceId: 'the-graph', color: '#6747ed' },
  { chainId: 1, address: '0xD533a949740bb3306d119CC777fa900bA034cd52', symbol: 'CRV', name: 'Curve DAO', decimals: 18, priceId: 'curve-dao-token', color: '#40649f' },
  { chainId: 1, address: '0xC18360217D8F7Ab5e7c516566761Ea12Ce7F9D72', symbol: 'ENS', name: 'Ethereum Name Service', decimals: 18, priceId: 'ethereum-name-service', color: '#5298ff' },
  { chainId: 1, address: '0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409', symbol: 'FDUSD', name: 'First Digital USD', decimals: 18, priceId: 'first-digital-usd', color: '#00c08b' },
  { chainId: 1, address: '0x8d0D000Ee44948FC98c9B98A4FA4921476f08B0d', symbol: 'USD1', name: 'USD1', decimals: 18, priceId: 'usd1-wlfi', color: '#d4a73a' },
  { chainId: 1, address: '0x8292Bb45bf1Ee4d140127049757C2E0fF06317eD', symbol: 'RLUSD', name: 'Ripple USD', decimals: 18, priceId: 'ripple-usd', color: '#23292f' },
  { chainId: 1, address: '0x1aBaEA1f7C830bD89Acc67eC4af516284b1bC33c', symbol: 'EURC', name: 'Euro Coin', decimals: 6, priceId: 'euro-coin', color: '#2775ca' },
  { chainId: 1, address: '0x45804880De22913dAFE09f4980848ECE6EcbAf78', symbol: 'PAXG', name: 'PAX Gold', decimals: 18, priceId: 'pax-gold', color: '#e4ce4d' },
  { chainId: 1, address: '0x68749665FF8D2d112Fa859AA293F07A622782F38', symbol: 'XAUt', name: 'Tether Gold', decimals: 6, priceId: 'tether-gold', color: '#d4a73a' },
  { chainId: 1, address: '0x3c3a81e81dc49A522A592e7622A7E711c06bf354', symbol: 'MNT', name: 'Mantle', decimals: 18, priceId: 'mantle', color: '#1b1b1b' },
  { chainId: 1, address: '0x163f8C2467924be0ae7B5347228CABF260318753', symbol: 'WLD', name: 'Worldcoin', decimals: 18, priceId: 'worldcoin-wld', color: '#1c1c1c' },
  { chainId: 1, address: '0x6De037ef9aD2725EB40118Bb1702EBb27e4Aeb24', symbol: 'RENDER', name: 'Render', decimals: 18, priceId: 'render-token', color: '#e33c3c' },
  { chainId: 1, address: '0xaea46A60368A7bD060eec7DF8CBa43b7EF41Ad85', symbol: 'FET', name: 'Artificial Superintelligence Alliance', decimals: 18, priceId: 'fetch-ai', color: '#1f2b66' },
  { chainId: 1, address: '0x4d224452801ACEd8B2F0aebE155379bb5D594381', symbol: 'APE', name: 'ApeCoin', decimals: 18, priceId: 'apecoin', color: '#0054fa' },
  { chainId: 1, address: '0xF57e7e7C23978C3cAEC3C3548E3D615c346e79fF', symbol: 'IMX', name: 'Immutable', decimals: 18, priceId: 'immutable-x', color: '#17b5cb' },
  { chainId: 1, address: '0x3845badAde8e6dFF049820680d1F14bD3903a5d0', symbol: 'SAND', name: 'The Sandbox', decimals: 18, priceId: 'the-sandbox', color: '#00adef' },
  { chainId: 1, address: '0x0F5D2fB29fb7d3CFeE444a200298f468908cC942', symbol: 'MANA', name: 'Decentraland', decimals: 18, priceId: 'decentraland', color: '#ff2d55' },
  { chainId: 1, address: '0xcf0C122c6b73ff809C693DB761e7BaeBe62b6a2E', symbol: 'FLOKI', name: 'Floki', decimals: 9, priceId: 'floki', color: '#f0a400' },
  { chainId: 1, address: '0xc00e94Cb662C3520282E6f5717214004A7f26888', symbol: 'COMP', name: 'Compound', decimals: 18, priceId: 'compound-governance-token', color: '#00d395' },
  { chainId: 1, address: '0xC011a73ee8576Fb46F5E1c5751cA3B9Fe0af2a6F', symbol: 'SNX', name: 'Synthetix', decimals: 18, priceId: 'havven', color: '#00d1ff' },
  { chainId: 1, address: '0x808507121B80c02388fAd14726482e061B8da827', symbol: 'PENDLE', name: 'Pendle', decimals: 18, priceId: 'pendle', color: '#3b4a8c' },
  { chainId: 1, address: '0x18084fbA666a33d37592fA2633fD49a74DD93a88', symbol: 'tBTC', name: 'tBTC', decimals: 18, priceId: 'tbtc', color: '#1d1d1d' },
  { chainId: 1, address: '0x8236a87084f8B84306f72007F36F2618A5634494', symbol: 'LBTC', name: 'Lombard Staked BTC', decimals: 8, priceId: 'lombard-staked-btc', color: '#f7931a' },
  { chainId: 1, address: '0xbf5495Efe5DB9ce00f80364C8B423567e58d2110', symbol: 'ezETH', name: 'Renzo Restaked ETH', decimals: 18, priceId: 'renzo-restaked-eth', color: '#9cd94b' },
  { chainId: 1, address: '0xA1290d69c65A6Fe4DF752f95823fae25cB99e5A7', symbol: 'rsETH', name: 'Kelp DAO Restaked ETH', decimals: 18, priceId: 'kelp-dao-restaked-eth', color: '#1c8b6f' },
  { chainId: 1, address: '0x40D16FC0246aD3160Ccc09B8D0D3A2cD28aE6C2f', symbol: 'GHO', name: 'GHO', decimals: 18, priceId: 'gho', color: '#c9b3f9' },
  { chainId: 1, address: '0xA0b73E1Ff0B80914AB6fe0444E65848C4C34450b', symbol: 'CRO', name: 'Cronos', decimals: 8, priceId: 'crypto-com-chain', color: '#002d74' },
  { chainId: 1, address: '0x75231F58b43240C9718Dd58B4967c5114342a86c', symbol: 'OKB', name: 'OKB', decimals: 18, priceId: 'okb', color: '#1b1b1b' },
  { chainId: 1, address: '0x0D8775F648430679A709E98d2b0Cb6250d2887EF', symbol: 'BAT', name: 'Basic Attention Token', decimals: 18, priceId: 'basic-attention-token', color: '#ff5000' },
  // Base
  { chainId: 8453, address: '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', symbol: 'cbBTC', name: 'Coinbase Wrapped BTC', decimals: 8, priceId: 'coinbase-wrapped-btc', color: '#0052ff' },
  { chainId: 8453, address: '0x940181a94A35A4569E4529A3CDfB74e38FD98631', symbol: 'AERO', name: 'Aerodrome', decimals: 18, priceId: 'aerodrome-finance', color: '#0433ff' },
  { chainId: 8453, address: '0x2Ae3F1Ec7F1F5012CFEab0185bfc7aa3cf0DEc22', symbol: 'cbETH', name: 'Coinbase Wrapped Staked ETH', decimals: 18, priceId: 'coinbase-wrapped-staked-eth', color: '#0052ff' },
  { chainId: 8453, address: '0xc1CBa3fCea344f92D9239c08C0568f6F2F0ee452', symbol: 'wstETH', name: 'Wrapped stETH', decimals: 18, priceId: 'wrapped-steth', color: '#00a3ff' },
  { chainId: 8453, address: '0x04C0599Ae5A44757c0af6F9eC3b93da8976c150A', symbol: 'weETH', name: 'Wrapped eETH', decimals: 18, priceId: 'wrapped-eeth', color: '#5b4dc8' },
  { chainId: 8453, address: '0xd9aAEc86B65D86f6A7B5B1b0c42FFA531710b6CA', symbol: 'USDbC', name: 'USD Base Coin (bridged)', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 8453, address: '0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed', symbol: 'DEGEN', name: 'Degen', decimals: 18, priceId: 'degen-base', color: '#a36efd' },
  { chainId: 8453, address: '0x532f27101965dd16442E59d40670FaF5eBB142E4', symbol: 'BRETT', name: 'Brett', decimals: 18, priceId: 'based-brett', color: '#01a0fc' },
  { chainId: 8453, address: '0x0b3e328455c4059EEb9e3f84b5543F74E24e7E1b', symbol: 'VIRTUAL', name: 'Virtuals Protocol', decimals: 18, priceId: 'virtual-protocol', color: '#47d1c6' },
  { chainId: 8453, address: '0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42', symbol: 'EURC', name: 'Euro Coin', decimals: 6, priceId: 'euro-coin', color: '#2775ca' },
  { chainId: 8453, address: '0x1111111111166b7FE7bd91427724B487980aFc69', symbol: 'ZORA', name: 'Zora', decimals: 18, priceId: 'zora', color: '#2b5df0' },
  { chainId: 8453, address: '0xAC1Bd2486aAf3B5C0fc3Fd868558b082a531B2B4', symbol: 'TOSHI', name: 'Toshi', decimals: 18, priceId: 'toshi', color: '#5a7cf0' },
  { chainId: 8453, address: '0xBAa5CC21fd487B8Fcc2F632f3F4E8D37262a0842', symbol: 'MORPHO', name: 'Morpho', decimals: 18, priceId: 'morpho', color: '#2470ff' },
  { chainId: 8453, address: '0x820C137fa70C8691f0e44Dc420a5e53c168921Dc', symbol: 'USDS', name: 'Sky Dollar', decimals: 18, priceId: 'usds', color: '#f5ac37' },
  { chainId: 8453, address: '0x2416092f143378750bb29b79eD961ab195CcEea5', symbol: 'ezETH', name: 'Renzo Restaked ETH', decimals: 18, priceId: 'renzo-restaked-eth', color: '#9cd94b' },
  { chainId: 8453, address: '0x88Fb150BDc53A65fe94Dea0c9BA0a6dAf8C6e196', symbol: 'LINK', name: 'Chainlink', decimals: 18, priceId: 'chainlink', color: '#2a5ada' },
  { chainId: 8453, address: '0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34', symbol: 'USDe', name: 'Ethena USDe', decimals: 18, priceId: 'ethena-usde', color: '#111111' },
  { chainId: 8453, address: '0x211Cc4DD073734dA055fbF44a2b4667d5E5fE5d2', symbol: 'sUSDe', name: 'Ethena Staked USDe', decimals: 18, priceId: 'ethena-staked-usde', color: '#111111' },
  // Arbitrum
  { chainId: 42161, address: '0xfc5A1A6EB076a2C7aD06eD22C90d7E710E35ad0a', symbol: 'GMX', name: 'GMX', decimals: 18, priceId: 'gmx', color: '#2d42fc' },
  { chainId: 42161, address: '0x0c880f6761F1af8d9Aa9C466984b80DAb9a8c9e8', symbol: 'PENDLE', name: 'Pendle', decimals: 18, priceId: 'pendle', color: '#3b4a8c' },
  { chainId: 42161, address: '0x82aF49447D8a07e3bd95BD0d56f35241523fBab1', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, priceId: 'weth', color: '#6b7fd7' },
  { chainId: 42161, address: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1', symbol: 'DAI', name: 'Dai Stablecoin', decimals: 18, priceId: 'dai', color: '#f5ac37' },
  { chainId: 42161, address: '0xf97f4df75117a78c1A5a0DBb814Af92458539FB4', symbol: 'LINK', name: 'Chainlink', decimals: 18, priceId: 'chainlink', color: '#2a5ada' },
  { chainId: 42161, address: '0x5979D7b546E38E414F7E9822514be443A4800529', symbol: 'wstETH', name: 'Wrapped stETH', decimals: 18, priceId: 'wrapped-steth', color: '#00a3ff' },
  { chainId: 42161, address: '0x35751007a407ca6FEFfE80b3cB397736D2cf4dbe', symbol: 'weETH', name: 'Wrapped eETH', decimals: 18, priceId: 'wrapped-eeth', color: '#5b4dc8' },
  { chainId: 42161, address: '0xFF970A61A04b1cA14834A43f5dE4533eBDDB5CC8', symbol: 'USDC.e', name: 'USD Coin (bridged)', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 42161, address: '0x539bdE0d7Dbd336b79148AA742883198BBF60342', symbol: 'MAGIC', name: 'Treasure', decimals: 18, priceId: 'magic', color: '#dc2626' },
  { chainId: 42161, address: '0xFa7F8980b0f1E64A2062791cc3b0871572f1F7f0', symbol: 'UNI', name: 'Uniswap', decimals: 18, priceId: 'uniswap', color: '#ff007a' },
  { chainId: 42161, address: '0xba5DdD1f9d7F570dc94a51479a000E3BCE967196', symbol: 'AAVE', name: 'Aave', decimals: 18, priceId: 'aave', color: '#b6509e' },
  { chainId: 42161, address: '0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34', symbol: 'USDe', name: 'Ethena USDe', decimals: 18, priceId: 'ethena-usde', color: '#111111' },
  { chainId: 42161, address: '0x11cDb42B0EB46D95f990BeDD4695A6e3fA034978', symbol: 'CRV', name: 'Curve DAO', decimals: 18, priceId: 'curve-dao-token', color: '#40649f' },
  { chainId: 42161, address: '0x13Ad51ed4F1B7e9Dc168d8a00cB3f4dDD85EfA60', symbol: 'LDO', name: 'Lido DAO', decimals: 18, priceId: 'lido-dao', color: '#f69988' },
  { chainId: 42161, address: '0x9623063377AD1B27544C965cCd7342f7EA7e88C7', symbol: 'GRT', name: 'The Graph', decimals: 18, priceId: 'the-graph', color: '#6747ed' },
  // Optimism
  { chainId: 10, address: '0x4200000000000000000000000000000000000006', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, priceId: 'weth', color: '#6b7fd7' },
  { chainId: 10, address: '0xDA10009cBd5D07dd0CeCc66161FC93D7c9000da1', symbol: 'DAI', name: 'Dai Stablecoin', decimals: 18, priceId: 'dai', color: '#f5ac37' },
  { chainId: 10, address: '0x1F32b1c2345538c0c6f582fCB022739c4A194Ebb', symbol: 'wstETH', name: 'Wrapped stETH', decimals: 18, priceId: 'wrapped-steth', color: '#00a3ff' },
  { chainId: 10, address: '0x68f180fcCe6836688e9084f035309E29Bf0A2095', symbol: 'WBTC', name: 'Wrapped Bitcoin', decimals: 8, priceId: 'wrapped-bitcoin', color: '#f09242' },
  { chainId: 10, address: '0x350a791Bfc2C21F9Ed5d10980Dad2e2638ffa7f6', symbol: 'LINK', name: 'Chainlink', decimals: 18, priceId: 'chainlink', color: '#2a5ada' },
  { chainId: 10, address: '0x9560e827aF36c94D2Ac33a39bCE1Fe78631088Db', symbol: 'VELO', name: 'Velodrome', decimals: 18, priceId: 'velodrome-finance', color: '#ff1100' },
  { chainId: 10, address: '0x8700dAec35aF8Ff88c16BdF0418774CB3D7599B4', symbol: 'SNX', name: 'Synthetix', decimals: 18, priceId: 'havven', color: '#00d1ff' },
  { chainId: 10, address: '0x7F5c764cBc14f9669B88837ca1490cCa17c31607', symbol: 'USDC.e', name: 'USD Coin (bridged)', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 10, address: '0x5A7fACB970D094B6C7FF1df0eA68D99E6e73CBFF', symbol: 'weETH', name: 'Wrapped eETH', decimals: 18, priceId: 'wrapped-eeth', color: '#5b4dc8' },
  // Polygon
  { chainId: 137, address: '0x1BFD67037B42Cf73acF2047067bd4F2C47D9BfD6', symbol: 'WBTC', name: 'Wrapped Bitcoin', decimals: 8, priceId: 'wrapped-bitcoin', color: '#f09242' },
  { chainId: 137, address: '0x8f3Cf7ad23Cd3CaDbD9735AFf958023239c6A063', symbol: 'DAI', name: 'Dai Stablecoin', decimals: 18, priceId: 'dai', color: '#f5ac37' },
  { chainId: 137, address: '0x53E0bca35eC356BD5ddDFebbD1Fc0fD03FaBad39', symbol: 'LINK', name: 'Chainlink', decimals: 18, priceId: 'chainlink', color: '#2a5ada' },
  { chainId: 137, address: '0xD6DF932A45C0f255f85145f286eA0b292B21C90B', symbol: 'AAVE', name: 'Aave', decimals: 18, priceId: 'aave', color: '#b6509e' },
  { chainId: 137, address: '0x2791Bca1f2de4661ED88A30C99A7a9449Aa84174', symbol: 'USDC.e', name: 'USD Coin (bridged)', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 137, address: '0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270', symbol: 'WPOL', name: 'Wrapped POL', decimals: 18, priceId: 'wmatic', color: '#8247e5' },
  { chainId: 137, address: '0x172370d5Cd63279eFa6d502DAB29171933a610AF', symbol: 'CRV', name: 'Curve DAO', decimals: 18, priceId: 'curve-dao-token', color: '#40649f' },
  { chainId: 137, address: '0x03b54A6e9a984069379fae1a4fC4dBAE93B3bCCD', symbol: 'wstETH', name: 'Wrapped stETH', decimals: 18, priceId: 'wrapped-steth', color: '#00a3ff' },
  { chainId: 137, address: '0xB5C064F955D8e7F38fE0460C556a72987494eE17', symbol: 'QUICK', name: 'Quickswap', decimals: 18, priceId: 'quickswap', color: '#418aca' },
  // BNB Smart Chain
  { chainId: 56, address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', symbol: 'WBNB', name: 'Wrapped BNB', decimals: 18, priceId: 'wbnb', color: '#f0b90b' },
  { chainId: 56, address: '0x7130d2A12B9BCbFAe4f2634d864A1Ee1Ce3Ead9c', symbol: 'BTCB', name: 'Binance-Peg BTC', decimals: 18, priceId: 'binance-bitcoin', color: '#f7931a' },
  { chainId: 56, address: '0x0E09FaBB73Bd3Ade0a17ECC321fD13a19e81cE82', symbol: 'Cake', name: 'PancakeSwap', decimals: 18, priceId: 'pancakeswap-token', color: '#1fc7d4' },
  { chainId: 56, address: '0x1AF3F329e8BE154074D8769D1FFa4eE058B1DBc3', symbol: 'DAI', name: 'Binance-Peg Dai', decimals: 18, priceId: 'dai', color: '#f5ac37' },
  { chainId: 56, address: '0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409', symbol: 'FDUSD', name: 'First Digital USD', decimals: 18, priceId: 'first-digital-usd', color: '#00c08b' },
  { chainId: 56, address: '0x1D2F0da169ceB9fC7B3144628dB156f3F6c60dBE', symbol: 'XRP', name: 'Binance-Peg XRP', decimals: 18, priceId: 'ripple', color: '#23292f' },
  { chainId: 56, address: '0xbA2aE424d960c26247Dd6c32edC70B295c744C43', symbol: 'DOGE', name: 'Binance-Peg Dogecoin', decimals: 8, priceId: 'dogecoin', color: '#c2a633' },
  { chainId: 56, address: '0x3EE2200Efb3400fAbB9AacF31297cBdD1d435D47', symbol: 'ADA', name: 'Binance-Peg Cardano', decimals: 18, priceId: 'cardano', color: '#0033ad' },
  { chainId: 56, address: '0x7083609fCE4d1d8Dc0C979AAb8c869Ea2C873402', symbol: 'DOT', name: 'Binance-Peg Polkadot', decimals: 18, priceId: 'polkadot', color: '#e6007a' },
  { chainId: 56, address: '0xF8A0BF9cF54Bb92F17374d9e9A321E6a111a51bD', symbol: 'LINK', name: 'Chainlink', decimals: 18, priceId: 'chainlink', color: '#2a5ada' },
  { chainId: 56, address: '0x4B0F1812e5Df2A09796481Ff14017e6005508003', symbol: 'TWT', name: 'Trust Wallet Token', decimals: 18, priceId: 'trust-wallet-token', color: '#3375bb' },
  { chainId: 56, address: '0x8d0D000Ee44948FC98c9B98A4FA4921476f08B0d', symbol: 'USD1', name: 'USD1', decimals: 18, priceId: 'usd1-wlfi', color: '#d4a73a' },
  { chainId: 56, address: '0xfb5B838b6cfEEdC2873aB27866079AC55363D37E', symbol: 'FLOKI', name: 'Floki', decimals: 9, priceId: 'floki', color: '#f0a400' },
  { chainId: 56, address: '0x5d3a1Ff2b6BAb83b63cd9AD0787074081a52ef34', symbol: 'USDe', name: 'Ethena USDe', decimals: 18, priceId: 'ethena-usde', color: '#111111' },
  // Avalanche
  { chainId: 43114, address: '0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7', symbol: 'WAVAX', name: 'Wrapped AVAX', decimals: 18, priceId: 'wrapped-avax', color: '#e84142' },
  { chainId: 43114, address: '0x152b9d0FdC40C096757F570A51E494bd4b943E50', symbol: 'BTC.b', name: 'Bitcoin (bridged)', decimals: 8, priceId: 'bitcoin-avalanche-bridged-btc-b', color: '#f7931a' },
  { chainId: 43114, address: '0x49D5c2BdFfac6CE2BFdB6640F4F80f226bc10bAB', symbol: 'WETH.e', name: 'Wrapped Ether (bridged)', decimals: 18, priceId: 'weth', color: '#6b7fd7' },
  { chainId: 43114, address: '0x6e84a6216eA6dACC71eE8E6b0a5B7322EEbC0fDd', symbol: 'JOE', name: 'JOE', decimals: 18, priceId: 'joe', color: '#f2716a' },
  { chainId: 43114, address: '0x2b2C81e08f1Af8835a78Bb2A90AE924ACE0eA4bE', symbol: 'sAVAX', name: 'BENQI Liquid Staked AVAX', decimals: 18, priceId: 'benqi-liquid-staked-avax', color: '#00b3ec' },
  { chainId: 43114, address: '0xA7D7079b0FEaD91F3e65f86E8915Cb59c1a4C664', symbol: 'USDC.e', name: 'USD Coin (bridged)', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: 43114, address: '0xd586E7F844cEa2F87f50152665BCbc2C279D8d70', symbol: 'DAI.e', name: 'Dai Stablecoin (bridged)', decimals: 18, priceId: 'dai', color: '#f5ac37' },
  { chainId: 43114, address: '0x5947BB275c521040051D82396192181b413227A3', symbol: 'LINK.e', name: 'Chainlink (bridged)', decimals: 18, priceId: 'chainlink', color: '#2a5ada' },
  { chainId: 43114, address: '0x63a72806098Bd3D9520cC43356dD78afe5D386D9', symbol: 'AAVE.e', name: 'Aave (bridged)', decimals: 18, priceId: 'aave', color: '#b6509e' },
  { chainId: 43114, address: '0x8729438EB15e2C8B576fCc6AeCdA6A148776C0F5', symbol: 'QI', name: 'BENQI', decimals: 18, priceId: 'benqi', color: '#00b3ec' },
  { chainId: 43114, address: '0xC891EB4cbdEFf6e073e859e987815Ed1505c2ACD', symbol: 'EURC', name: 'Euro Coin', decimals: 6, priceId: 'euro-coin', color: '#2775ca' },
  { chainId: 59144, address: '0xe5D7C2a44FfDDf6b295A15c148167daaAf5Cf34f', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, priceId: 'weth', color: '#6b7fd7' },
  { chainId: 324, address: '0x5AEa5775959fBC2557Cc8789bC1bf90A239D9a91', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, priceId: 'weth', color: '#6b7fd7' },
  { chainId: 324, address: '0x5A7d6b2F92C77FAD6CCaBd7EE0624E64907Eaf3E', symbol: 'ZK', name: 'ZKsync', decimals: 18, priceId: 'zksync', color: '#1e69ff' },
  { chainId: 534352, address: '0x5300000000000000000000000000000000000004', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, priceId: 'weth', color: '#6b7fd7' },
  { chainId: 534352, address: '0xd29687c813D741E2F938F4aC377128810E217b1b', symbol: 'SCR', name: 'Scroll', decimals: 18, priceId: 'scroll', color: '#ffeeda' },
  { chainId: 5000, address: '0x78c1b0C915c4FAA5FffA6CAbf0219DA63d7f4cb8', symbol: 'WMNT', name: 'Wrapped Mantle', decimals: 18, priceId: 'wrapped-mantle', color: '#1b1b1b' },
  { chainId: 5000, address: '0xdEAddEaDdeadDEadDEADDEAddEADDEAddead1111', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, priceId: 'weth', color: '#6b7fd7' },
  { chainId: 5000, address: '0xcDA86A272531e8640cD7F1a92c01839911B90bb0', symbol: 'mETH', name: 'Mantle Staked Ether', decimals: 18, priceId: 'mantle-staked-ether', color: '#1b1b1b' },
  { chainId: 100, address: '0x6A023CCd1ff6F2045C3309768eAd9E68F978f6e1', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, priceId: 'weth', color: '#6b7fd7' },
  { chainId: 100, address: '0x9C58BAcC331c9aa871AFD802DB6379a98e80CEdb', symbol: 'GNO', name: 'Gnosis', decimals: 18, priceId: 'gnosis', color: '#3e6957' },
  { chainId: 146, address: '0x039e2fB66102314Ce7b64Ce5Ce3E5183bc94aD38', symbol: 'wS', name: 'Wrapped Sonic', decimals: 18, priceId: 'wrapped-sonic', color: '#1e2a44' },
  { chainId: 146, address: '0x50c42dEAcD8Fc9773493ED674b675bE577f2634b', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, priceId: 'weth', color: '#6b7fd7' },
  { chainId: 130, address: '0x4200000000000000000000000000000000000006', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, priceId: 'weth', color: '#6b7fd7' },
  { chainId: 130, address: '0x8f187aA05619a017077f5308904739877ce9eA21', symbol: 'UNI', name: 'Uniswap', decimals: 18, priceId: 'uniswap', color: '#ff007a' },
  { chainId: 480, address: '0x2cFc85d8E48F8EAB294be644d9E25C3030863003', symbol: 'WLD', name: 'Worldcoin', decimals: 18, priceId: 'worldcoin-wld', color: '#1c1c1c' },
  { chainId: 480, address: '0x4200000000000000000000000000000000000006', symbol: 'WETH', name: 'Wrapped Ether', decimals: 18, priceId: 'weth', color: '#6b7fd7' },
  { chainId: 80094, address: '0x6969696969696969696969696969696969696969', symbol: 'WBERA', name: 'Wrapped Bera', decimals: 18, priceId: 'wrapped-bera', color: '#814625' },
  { chainId: 999, address: '0x5555555555555555555555555555555555555555', symbol: 'WHYPE', name: 'Wrapped HYPE', decimals: 18, priceId: 'wrapped-hype', color: '#97fce4' }
]

/** Tokens on chains that aren't EVM: SPL tokens on Solana, TRC-20 on Tron. */
const OTHER_TOKEN_SEEDS: Erc20Seed[] = [
  { chainId: -501, address: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', symbol: 'USDC', name: 'USD Coin', decimals: 6, priceId: 'usd-coin', color: '#2775ca' },
  { chainId: -501, address: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', symbol: 'USDT', name: 'Tether USD', decimals: 6, priceId: 'tether', color: '#26a17b' },
  { chainId: -195, address: 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t', symbol: 'USDT', name: 'Tether USD', decimals: 6, priceId: 'tether', color: '#26a17b' },
  // Solana
  { chainId: -501, address: 'JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN', symbol: 'JUP', name: 'Jupiter', decimals: 6, priceId: 'jupiter-exchange-solana', color: '#c7f284' },
  { chainId: -501, address: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263', symbol: 'Bonk', name: 'Bonk', decimals: 5, priceId: 'bonk', color: '#f8a51c' },
  { chainId: -501, address: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm', symbol: '$WIF', name: 'dogwifhat', decimals: 6, priceId: 'dogwifcoin', color: '#c49a6c' },
  { chainId: -501, address: 'jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL', symbol: 'JTO', name: 'Jito', decimals: 9, priceId: 'jito-governance-token', color: '#5f9e83' },
  { chainId: -501, address: 'mSoLzYCxHdYgdzU16g5QSh3i5K3z3KZK7ytfqcJm7So', symbol: 'mSOL', name: 'Marinade Staked SOL', decimals: 9, priceId: 'msol', color: '#308d8a' },
  { chainId: -501, address: 'J1toso1uCk3RLmjorhTtrVwY9HJ7X8V9yYac6Y7kGCPn', symbol: 'JitoSOL', name: 'Jito Staked SOL', decimals: 9, priceId: 'jito-staked-sol', color: '#5f9e83' },
  { chainId: -501, address: '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo', symbol: 'PYUSD', name: 'PayPal USD', decimals: 6, priceId: 'paypal-usd', color: '#0070e0' },
  { chainId: -501, address: '6p6xgHyF7AeE6TZkSmFsko444wqoP15icUSqi2jfGiPN', symbol: 'TRUMP', name: 'Official Trump', decimals: 6, priceId: 'official-trump', color: '#d4a73a' },
  // Tron
  { chainId: -195, address: 'TXDk8mbtRbXeYuMNS83CfKPaYYT8XWv9Hz', symbol: 'USDD', name: 'USDD', decimals: 18, priceId: 'usdd', color: '#216c58' }
]

const NATIVE_PRICE_IDS: Record<string, string> = {
  ETH: 'ethereum',
  POL: 'polygon-ecosystem-token',
  BNB: 'binancecoin',
  AVAX: 'avalanche-2',
  BTC: 'bitcoin',
  LTC: 'litecoin',
  DOGE: 'dogecoin',
  SOL: 'solana',
  TRX: 'tron',
  XRP: 'ripple'
}

/** Every token the app knows about: chain natives first, then ERC-20, SPL and TRC-20 tokens. */
export const TOKENS: TokenDef[] = [
  ...CHAINS.map<TokenDef>((chain) => ({
    key: tokenKey(chain.id, null),
    chainId: chain.id,
    address: null,
    symbol: chain.nativeSymbol,
    name: chain.nativeName,
    decimals: chain.decimals,
    priceId: chain.testnet ? null : (MORE_PRICE_IDS.get(chain.id) ?? NATIVE_PRICE_IDS[chain.nativeSymbol] ?? null),
    color: chain.color
  })),
  ...[...ERC20_SEEDS, ...OTHER_TOKEN_SEEDS].map<TokenDef>((t) => ({
    key: tokenKey(t.chainId, t.address),
    chainId: t.chainId,
    address: t.address,
    symbol: t.symbol,
    name: t.name,
    decimals: t.decimals,
    priceId: t.priceId,
    color: t.color
  }))
]

export const TOKEN_BY_KEY = new Map(TOKENS.map((t) => [t.key, t]))

export function tokensForChain(chainId: number): TokenDef[] {
  return TOKENS.filter((t) => t.chainId === chainId)
}

/** All tokens carrying a given symbol, across every chain. */
export function tokensBySymbol(symbol: string): TokenDef[] {
  const upper = symbol.toUpperCase()
  return TOKENS.filter((t) => t.symbol.toUpperCase() === upper)
}
