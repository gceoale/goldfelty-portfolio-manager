import { useCallback, useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react'
import type { RouteOption, SendableAsset, SendQuote, SendResult, WalletKind } from '@shared/types.ts'
import { FEE_CAP_USD, FEE_TIERS, formatFeeRate } from '@shared/fees.ts'
import { CHAIN_BY_ID, TOKEN_BY_KEY } from '@shared/chains.ts'
import { useApp } from '../state/app.tsx'
import { AssetGlyph, Button, Empty, Field, Notice, Segmented, Sheet, Spinner, StatusDot, TextInput, Toolbar, WalletGlyph } from '../components/ui.tsx'
import { WarningIcon } from '../components/Icons.tsx'
import { money, shortAddress, tokenAmount } from '../lib/format.ts'
import {
  OVER_BALANCE,
  addressGroups,
  amountKeystrokes,
  amountProblem,
  fiatToToken,
  isBalanceWarningFor,
  isRecipientDanger,
  looksLikeAddress,
  maxSendable,
  parseAmount,
  recipientProblem,
  reviewTotals,
  shortfall,
  tokenToFiat
} from '../lib/sendForm.ts'
import '../styles/send.css'

const api = window.goldfelty

/** Exactly what was quoted. Sending uses this, never the form as it is now. */
interface Quoted {
  quote: SendQuote
  input: { walletId: string; tokenKey: string; to: string; amount: string }
  /** What was typed in the display currency, when the amount was entered that way. */
  fiat: number | null
}

type Phase =
  | { name: 'edit' }
  | { name: 'sending'; quote: SendQuote; walletKind: WalletKind }
  | { name: 'done'; quote: SendQuote; result: SendResult }

type Unit = 'token' | 'fiat'

/** Nothing to do while the wallet is asking: the way to stop is to decline there. */
const stayOpen = (): void => undefined

export function Send({ symbol: initialSymbol }: { symbol?: string }): JSX.Element {
  const { settings, wallets, run, go, openConnect, refreshPortfolio, fee: feeInfo } = useApp()
  const currency = settings?.currency ?? 'USD'
  const [assets, setAssets] = useState<SendableAsset[] | null>(null)
  const [symbol, setSymbol] = useState(initialSymbol ?? '')
  const [routes, setRoutes] = useState<RouteOption[] | null>(null)
  const [routeKey, setRouteKey] = useState<string | null>(null)
  const [to, setTo] = useState('')
  const [toTouched, setToTouched] = useState(false)
  const [amountText, setAmountText] = useState('')
  const [amountTouched, setAmountTouched] = useState(false)
  const [unit, setUnit] = useState<Unit>('token')
  const [quoted, setQuoted] = useState<Quoted | null>(null)
  const [quoteError, setQuoteError] = useState<string | null>(null)
  const [sendError, setSendError] = useState<{ message: string; code?: string } | null>(null)
  const [quoting, setQuoting] = useState(false)
  const [acknowledged, setAcknowledged] = useState(false)
  const [phase, setPhase] = useState<Phase>({ name: 'edit' })
  /** Bumped by every edit, so a quote that arrives after one is dropped. */
  const requestRef = useRef(0)
  const sendingRef = useRef(false)
  const reviewHeading = useRef<HTMLHeadingElement | null>(null)

  useEffect(() => {
    void run(api.send.assets()).then((list) => {
      setAssets(list ?? [])
      if (list && list.length && !list.some((a) => a.symbol === symbol)) setSymbol(list[0].symbol)
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const loadRoutes = useCallback(async (forSymbol: string): Promise<RouteOption[]> => (await run(api.send.routes(forSymbol, 0))) ?? [], [run])

  useEffect(() => {
    if (!symbol) return
    let current = true
    setRoutes(null)
    setRouteKey(null)
    // An amount typed for one asset means nothing for another.
    setAmountText('')
    setAmountTouched(false)
    void loadRoutes(symbol).then((list) => {
      if (!current) return
      setRoutes(list)
      // Only one wallet holds it: nothing to choose. Several: the user picks.
      if (list.length === 1) setRouteKey(keyOf(list[0]))
    })
    return () => {
      current = false
    }
  }, [symbol, loadRoutes])

  const route = routes?.find((r) => keyOf(r) === routeKey) ?? null
  const asset = assets?.find((a) => a.symbol === symbol) ?? null
  // Every route for a symbol is on the same kind of network, so the first one says how addresses look.
  const chain = CHAIN_BY_ID.get((route ?? routes?.[0])?.chainId ?? NaN) ?? null
  const family = chain?.family ?? 'evm'
  const token = route ? (TOKEN_BY_KEY.get(route.tokenKey) ?? null) : null
  const decimals = token?.decimals ?? 18
  const feeBps = feeInfo?.enabled ? feeInfo.maxBps : 0

  // The display-currency price of one token, from the balances Goldfelty last read. Only
  // for converting what's typed; the review shows the quote's own figures.
  const price = route && route.amount > 0 && route.value > 0 ? route.value / route.amount : asset && asset.amount > 0 && asset.value > 0 ? asset.value / asset.amount : 0
  const canUseFiat = price > 0
  const inFiat = unit === 'fiat' && canUseFiat

  const parsed = parseAmount(amountText)
  const typed = parsed.ok ? parsed.value : ''
  const tokenText = !typed ? '' : inFiat ? fiatToToken(Number(typed), price, decimals) : typed

  let amountError: string | null = null
  if (parsed.ok === false) amountError = parsed.error
  else if (typed) {
    if (inFiat && Number(typed) > 0 && tokenText === '0') amountError = `That’s less than the smallest amount of ${symbol} that can be sent.`
    else {
      const problem = amountProblem(tokenText, { decimals, symbol, available: route ? route.amount : null })
      if (problem === OVER_BALANCE && route) amountError = `${problem} Available: ${tokenAmount(route.amount, symbol)}.`
      // "Above zero" only once they've left the field, not while "0.0" is on its way to "0.05".
      else if (problem && (Number(tokenText) > 0 || amountTouched)) amountError = problem
    }
  }

  const toText = to.trim()
  const toProblem = recipientProblem(family, chain?.name ?? 'this network', toText)
  const ready = !!route && looksLikeAddress(family, toText) && !toProblem && !!tokenText && !amountError && Number(tokenText) > 0

  const missing = !route
    ? routes && routes.length > 1
      ? 'Choose the wallet to send from.'
      : null
    : !toText
      ? 'Enter who it’s going to.'
      : toProblem || !looksLikeAddress(family, toText)
        ? 'Check the address.'
        : !tokenText || (!amountError && !(Number(tokenText) > 0))
          ? 'Enter an amount.'
          : amountError
            ? 'Check the amount.'
            : null

  const ownAddresses = useMemo(
    () => wallets.filter((w) => !w.archived && route && w.address !== route.address && w.chainIds.includes(route.chainId)),
    [wallets, route]
  )

  // Any edit invalidates the review, and drops a quote still on its way.
  useEffect(() => {
    requestRef.current += 1
    setQuoted(null)
    setQuoteError(null)
    setQuoting(false)
    setAcknowledged(false)
  }, [routeKey, toText, tokenText])

  const review = async (): Promise<void> => {
    if (!route || !ready) return
    const input = { walletId: route.walletId, tokenKey: route.tokenKey, to: toText, amount: tokenText }
    const fiat = inFiat ? Number(typed) : null
    const id = ++requestRef.current
    setQuoting(true)
    setQuoteError(null)
    setSendError(null)
    let result: Awaited<ReturnType<typeof api.send.quote>>
    try {
      result = await api.send.quote(input)
    } catch {
      result = { ok: false, error: 'Goldfelty couldn’t check this transfer. Try Review again.' }
    }
    if (id !== requestRef.current) return
    setQuoting(false)
    if (result.ok) {
      setQuoted({ quote: result.data, input, fiat })
      // Keyboard users land on the review, one Tab from the send button.
      requestAnimationFrame(() => reviewHeading.current?.focus())
    } else setQuoteError(result.error)
  }

  const send = async (): Promise<void> => {
    if (!quoted || !route || sendingRef.current) return
    sendingRef.current = true
    const { quote, input } = quoted
    setSendError(null)
    setPhase({ name: 'sending', quote, walletKind: route.walletKind })
    try {
      let result: Awaited<ReturnType<typeof api.send.execute>>
      try {
        result = await api.send.execute({
          walletId: input.walletId,
          tokenKey: input.tokenKey,
          // The address the review showed, already resolved from any ENS name.
          to: quote.to,
          amount: input.amount,
          // The fee the review showed; the main process never charges more.
          feeUnits: quote.fee?.units ?? '0'
        })
      } catch {
        result = {
          ok: false,
          error: `Goldfelty lost track of the request to ${quote.providerName}. Check Activity and your wallet before trying again, in case it went through.`
        }
      }
      if (result.ok) {
        setPhase({ name: 'done', quote, result: result.data })
        const forSymbol = symbol
        void refreshPortfolio().then(async () => setRoutes(await loadRoutes(forSymbol)))
      } else {
        setPhase({ name: 'edit' })
        setQuoted(null)
        setSendError({ message: result.error, code: result.code })
      }
    } finally {
      sendingRef.current = false
    }
  }

  const switchUnit = (next: Unit): void => {
    if (next === unit) return
    // Carry the amount across so the number on screen keeps meaning the same thing.
    if (typed) setAmountText(next === 'fiat' ? tokenToFiat(Number(tokenText), price) : tokenText === '0' ? '' : tokenText)
    setUnit(next)
  }

  const setMax = (): void => {
    if (!route) return
    // Leave room for Goldfelty's fee, which comes out of the same balance.
    const max = maxSendable(route.amount, { feeBps, decimals })
    setUnit('token')
    setAmountText(max === '0' ? '' : max)
    setAmountTouched(true)
  }

  // Stable, so the sheet doesn't pull focus back to itself on every render.
  const finish = useCallback((): void => {
    setPhase({ name: 'edit' })
    setQuoted(null)
    setAmountText('')
    setAmountTouched(false)
  }, [])

  /** Enter or Review with something missing: show every problem and go to the first. */
  const showProblems = (): void => {
    setToTouched(true)
    setAmountTouched(true)
    const first = !toText || toProblem || !looksLikeAddress(family, toText) ? 'send-to' : 'send-amount'
    document.getElementById(first)?.focus()
  }

  if (assets && assets.length === 0) {
    return (
      <div className="page">
        <Toolbar title="Send" />
        <div className="page-body">
          <Empty title="Nothing to send yet">
            <p>Send works from wallets that are connected and hold a balance.</p>
            <Button variant="primary" onClick={() => openConnect(true)}>
              Connect a wallet
            </Button>
          </Empty>
        </div>
      </div>
    )
  }

  const quote = quoted?.quote ?? null
  const figures = quote ? reviewFigures(quote, route, feeBps) : null
  const dangers = quote ? quote.warnings.filter(isRecipientDanger) : []
  // When the review already says the wallet is short of this coin, and offers an amount that fits, don't say it twice.
  const notes = quote
    ? quote.warnings.filter((w) => !isRecipientDanger(w) && !(figures?.gap?.short && figures.sameAsset && isBalanceWarningFor(w, quote.symbol)))
    : []

  const amountHint = ((): string | undefined => {
    const parts: string[] = []
    if (typed && Number(tokenText) > 0 && canUseFiat) {
      parts.push(inFiat ? `≈ ${tokenAmount(Number(tokenText), symbol)}` : `≈ ${money(Number(tokenText) * price, currency)}`)
    }
    if (route) parts.push(`Available: ${tokenAmount(route.amount, symbol)}`)
    return parts.length ? parts.join(' · ') : undefined
  })()

  return (
    <div className="page">
      <Toolbar title="Send" />
      <div className="page-body split">
        <form
          className="form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            if (quoting) return
            if (ready) void review()
            else showProblems()
          }}
        >
          <Field label="Asset" htmlFor="send-asset">
            <select id="send-asset" className="input" value={symbol} onChange={(e) => setSymbol(e.target.value)}>
              {(assets ?? []).map((a) => (
                <option key={a.symbol} value={a.symbol}>
                  {a.symbol}: {tokenAmount(a.amount)}
                  {a.value > 0 ? ` (${money(a.value, currency)})` : ''} in {a.routes} place{a.routes === 1 ? '' : 's'}
                </option>
              ))}
            </select>
          </Field>

          <Field
            label="From"
            hint={routes && routes.length > 1 ? `${routes.length} wallets hold ${symbol}. Choose which one sends it.` : undefined}
          >
            {!routes || routes.length === 0 ? (
              <span className="muted">{assets && routes ? 'No connected wallet holds this.' : 'Loading…'}</span>
            ) : (
              <div className="route-list" role="radiogroup" aria-label="Send from">
                {routes.map((r) => {
                  const k = keyOf(r)
                  return (
                    <label key={k} className={`route${routeKey === k ? ' selected' : ''}${!r.reachable ? ' unreachable' : ''}`}>
                      <input type="radio" name="route" checked={routeKey === k} onChange={() => setRouteKey(k)} />
                      <WalletGlyph name={r.providerName ?? r.walletLabel} color={r.walletColor} size={20} />
                      <span className="route-text">
                        <span>
                          {r.walletLabel} <span className="muted">on {r.chainName}</span>
                        </span>
                        <span className="muted small">
                          {shortAddress(r.address)} · {r.reachable ? `via ${r.providerName ?? 'wallet'}` : r.walletKind === 'browser' ? `via ${r.providerName ?? 'wallet'} (reconnects when you send)` : `${r.providerName ?? 'Wallet'} isn’t reachable right now`}
                        </span>
                      </span>
                      <span className="route-amount">
                        <span className="send-route-figures">
                          {tokenAmount(r.amount, symbol)}
                          {r.value > 0 ? <span className="muted small">{money(r.value, currency)}</span> : null}
                        </span>
                        <StatusDot on={r.reachable} label={r.reachable ? 'Reachable' : 'Not reachable'} />
                      </span>
                    </label>
                  )
                })}
              </div>
            )}
            {route && !route.reachable && route.walletKind !== 'browser' ? (
              <p className="muted small send-route-note">{unreachableHint(route)}</p>
            ) : null}
          </Field>

          <Field
            label="To"
            htmlFor="send-to"
            error={toTouched ? toProblem : null}
            hint={family === 'evm' ? 'Paste the full address, or an ENS name like name.eth. Check it character by character.' : 'Paste the full address and check it character by character.'}
          >
            <TextInput
              id="send-to"
              mono
              placeholder={PLACEHOLDER[family] ?? '0x…'}
              value={to}
              aria-invalid={toTouched && !!toProblem ? true : undefined}
              onChange={(e) => setTo(e.target.value.trim())}
              onBlur={() => setToTouched(!!to)}
            />
            {ownAddresses.length > 0 ? (
              <select
                className="input input-quiet"
                aria-label="Send to one of your wallets"
                value=""
                onChange={(e) => {
                  if (!e.target.value) return
                  setTo(e.target.value)
                  setToTouched(true)
                }}
              >
                <option value="">Or one of your wallets…</option>
                {ownAddresses.map((w) => (
                  <option key={w.id} value={w.address}>
                    {w.label} ({shortAddress(w.address)})
                  </option>
                ))}
              </select>
            ) : null}
          </Field>

          <Field label="Amount" htmlFor="send-amount" error={amountError} hint={amountHint}>
            <div className="input-with">
              <TextInput
                id="send-amount"
                inputMode="decimal"
                placeholder={inFiat ? '0.00' : '0.00'}
                value={amountText}
                aria-invalid={amountError ? true : undefined}
                onChange={(e) => setAmountText(amountKeystrokes(e.target.value))}
                onBlur={() => setAmountTouched(!!amountText)}
              />
              {canUseFiat && symbol ? (
                <Segmented<Unit>
                  label="Amount in"
                  value={inFiat ? 'fiat' : 'token'}
                  options={[
                    { value: 'token', label: symbol },
                    { value: 'fiat', label: currency }
                  ]}
                  onChange={switchUnit}
                />
              ) : (
                <span className="input-suffix">{symbol}</span>
              )}
              <Button small onClick={setMax} disabled={!route} title="The most this wallet can send, leaving room for the Goldfelty fee">
                Max
              </Button>
            </div>
          </Field>

          <div className="form-actions send-actions">
            {missing && !quoting ? <span className="muted small">{missing}</span> : null}
            <Button type="submit" variant="primary" disabled={!route} busy={quoting}>
              Review
            </Button>
          </div>
        </form>

        <aside className="review send-review" aria-label="Review">
          <h2 className="section-title" tabIndex={-1} ref={reviewHeading}>
            Review
          </h2>
          <div aria-live="polite">
            {sendError ? (
              <Notice tone={sendError.code === 'DECLINED' ? 'warn' : 'bad'}>
                <strong className="send-notice-title">{sendError.code === 'DECLINED' ? 'Declined' : 'Not sent'}</strong>
                {sendError.message}
                <span className="send-notice-actions">
                  <Button small onClick={() => void review()} disabled={!ready}>
                    Review again
                  </Button>
                </span>
              </Notice>
            ) : null}
            {quoteError ? <Notice tone="bad">{quoteError}</Notice> : null}
            {quoting ? (
              <p className="muted send-checking">
                <Spinner /> {/\.eth$/i.test(toText) ? `Looking up ${toText}…` : 'Checking the address and the network fee…'}
              </p>
            ) : null}
          </div>
          {!quote ? (
            quoting ? null : (
              <p className="muted">
                {asset ? <AssetGlyph symbol={asset.symbol} color={asset.color} size={18} /> : null} Fill in the form and choose Review. Nothing is sent until
                you approve it in your wallet.
              </p>
            )
          ) : (
            <QuoteSummary
              quoted={quoted!}
              figures={figures!}
              route={route}
              currency={currency}
              capUsd={feeInfo?.capUsd ?? FEE_CAP_USD}
              feeEnabled={!!feeInfo?.enabled}
              onUseAmount={(amount) => {
                setUnit('token')
                setAmountText(amount)
                document.getElementById('send-amount')?.focus()
              }}
            >
              {dangers.map((w) => (
                <Notice key={w} tone="bad">
                  <WarningIcon size={12} /> {w}
                </Notice>
              ))}
              {notes.map((w) => (
                <Notice key={w} tone="warn">
                  <WarningIcon size={12} /> {w}
                </Notice>
              ))}
              {dangers.length ? (
                <label className="check send-ack">
                  <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} />
                  <span>I’ve checked the address character by character and want to send to it.</span>
                </label>
              ) : null}
              <p className="muted small">
                {quote.fee
                  ? quote.approvals === 'one'
                    ? `${quote.providerName} will ask you to approve once, paying both the recipient and the Goldfelty fee. `
                    : `${quote.providerName} will ask you to approve two transactions: your transfer, then the Goldfelty fee. `
                  : `${quote.providerName} will show you the transfer to approve. `}
                Check the address there too.
              </p>
              <Button variant="primary" className="wide" disabled={dangers.length > 0 && !acknowledged} onClick={() => void send()}>
                Send with {quote.providerName}
              </Button>
            </QuoteSummary>
          )}
        </aside>
      </div>

      {phase.name === 'sending' ? (
        <Sheet title={`Approve in ${phase.quote.providerName}`} onClose={stayOpen}>
          <Waiting quote={phase.quote} walletKind={phase.walletKind} />
        </Sheet>
      ) : null}

      {phase.name === 'done' ? (
        <Sheet
          title="Sent"
          onClose={finish}
          footer={
            <>
              <Button
                onClick={() => {
                  finish()
                  go({ name: 'activity' })
                }}
              >
                View in Activity
              </Button>
              <Button variant="primary" onClick={finish}>
                Done
              </Button>
            </>
          }
        >
          <Done quote={phase.quote} result={phase.result} />
        </Sheet>
      ) : null}
    </div>
  )
}

/* ---- review ------------------------------------------------------------------------- */

interface Figures {
  sameAsset: boolean
  total: number
  totalValue: number
  /** Against the balance Goldfelty last read for the sending wallet. */
  gap: { needed: number; short: boolean } | null
  /** When short: an amount that fits, rounded down. */
  fits: string | null
}

function reviewFigures(quote: SendQuote, route: RouteOption | null, feeBps: number): Figures {
  const token = TOKEN_BY_KEY.get(quote.tokenKey)
  // The network fee comes out of the same balance only when it's paid in the coin being sent.
  const { sameAsset, total, totalValue } = reviewTotals(quote, !!token && token.address === null)
  const gap =
    route && route.walletId === quote.walletId && route.tokenKey === quote.tokenKey
      ? shortfall({ available: route.amount, amount: quote.amount, fee: quote.fee?.amount ?? 0, networkFee: quote.networkFee, networkFeeInSameAsset: sameAsset })
      : null
  // A little over the quoted network fee, since it moves between now and sending.
  const fits =
    route && gap?.short ? maxSendable(route.amount, { feeBps, decimals: token?.decimals ?? 18, networkFee: sameAsset ? quote.networkFee * 1.25 : 0 }) : null
  return { sameAsset, total, totalValue, gap, fits }
}

function QuoteSummary({
  quoted,
  figures,
  route,
  currency,
  capUsd,
  feeEnabled,
  onUseAmount,
  children
}: {
  quoted: Quoted
  figures: Figures
  route: RouteOption | null
  currency: string
  capUsd: number
  feeEnabled: boolean
  onUseAmount: (amount: string) => void
  children: ReactNode
}): JSX.Element {
  const { quote, fiat } = quoted
  const chain = CHAIN_BY_ID.get(quote.chainId)
  const { sameAsset, total, totalValue, gap, fits } = figures
  const blended = !!quote.fee && !quote.fee.capped && quote.fee.ppm < (FEE_TIERS[0].bps * 1_000_000) / 10_000

  return (
    <>
      <dl className="review-list">
        <dt>Recipient gets</dt>
        <dd>
          <strong>{tokenAmount(quote.amount, quote.symbol)}</strong>
          {quote.totalValue ? <span className="muted">{money(quote.totalValue, currency)}</span> : null}
        </dd>
        <dt>To</dt>
        <dd className="mono wrap">
          {quote.toName ? <strong className="ens-name">{quote.toName}</strong> : null}
          <span className="send-address" title={quote.to}>
            {addressGroups(quote.to).map((g, i) => (
              <span key={i}>{g}</span>
            ))}
          </span>
        </dd>
        <dt>From</dt>
        <dd>
          <span>
            {quote.walletLabel} <span className="muted">on {quote.chainName}</span>
          </span>
          <span className="muted small mono">{shortAddress(quote.from)}</span>
        </dd>
        <dt>Network fee</dt>
        <dd>
          about {tokenAmount(quote.networkFee, quote.networkFeeSymbol)}
          {quote.networkFeeValue ? <span className="muted">{money(quote.networkFeeValue, currency)}</span> : null}
        </dd>
        {quote.fee ? (
          <>
            <dt>Goldfelty fee ({quote.fee.capped ? `capped at $${capUsd}` : formatFeeRate(quote.fee.ppm)})</dt>
            <dd>
              {tokenAmount(quote.fee.amount, quote.fee.symbol)}
              {quote.fee.value ? <span className="muted">{money(quote.fee.value, currency)}</span> : null}
              {quote.fee.capped ? <span className="muted small send-fee-note">The fee never goes above ${capUsd} per send.</span> : null}
              {blended ? <span className="muted small send-fee-note">{tierSentence()}, so this send works out at {formatFeeRate(quote.fee.ppm)}.</span> : null}
            </dd>
          </>
        ) : feeEnabled ? (
          <>
            <dt>Goldfelty fee</dt>
            <dd>
              None
              <span className="muted small send-fee-note">There’s no fee on test networks, very small sends, or tokens Goldfelty can’t price.</span>
            </dd>
          </>
        ) : null}
        <dt className="send-total">Total from wallet</dt>
        <dd className="send-total">
          <strong>
            {sameAsset ? 'about ' : ''}
            {tokenAmount(total, quote.symbol)}
          </strong>
          {totalValue ? <span className="muted">{money(totalValue, currency)}</span> : null}
          {!sameAsset ? <span className="muted small">plus the network fee in {quote.networkFeeSymbol}</span> : null}
        </dd>
      </dl>

      {fiat !== null ? (
        <p className="muted small">
          You entered {money(fiat, currency)}, converted at the price Goldfelty last saw. The recipient gets exactly the {quote.symbol} amount above.
        </p>
      ) : null}

      {route && gap?.short ? (
        <Notice tone="warn">
          <WarningIcon size={12} /> {route.walletLabel} holds {tokenAmount(route.amount, quote.symbol)} on {chain?.name ?? quote.chainName}. This send needs{' '}
          {sameAsset ? 'about ' : ''}
          {tokenAmount(gap.needed, quote.symbol)} including fees, so {quote.providerName} is likely to refuse it.
          {fits && Number(fits) > 0 ? (
            <span className="send-notice-actions">
              <Button small onClick={() => onUseAmount(fits)}>
                Send {tokenAmount(Number(fits), quote.symbol)} instead
              </Button>
            </span>
          ) : null}
        </Notice>
      ) : null}

      {children}
    </>
  )
}

function tierSentence(): string {
  const [first, rest] = FEE_TIERS
  return `${first.bps / 100}% of the first $${first.upToUsd.toLocaleString('en-US')} and ${rest.bps / 100}% above that`
}

/* ---- waiting for the wallet ---------------------------------------------------------------- */

function Waiting({ quote, walletKind }: { quote: SendQuote; walletKind: WalletKind }): JSX.Element {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 45_000)
    return () => window.clearTimeout(timer)
  }, [])
  const name = quote.providerName
  const isLedger = /ledger/i.test(name)
  const fee = quote.fee

  return (
    <div className="waiting-block send-waiting">
      <Spinner />
      <div>
        <p>
          {walletKind === 'hardware'
            ? `Check the screen of your ${name}: it should show a request to send `
            : walletKind === 'walletconnect'
              ? `Check your phone: ${name} should be showing a request to send `
              : `${name} should be showing a request to send `}
          {tokenAmount(quote.amount, quote.symbol)} to <span className="mono">{shortAddress(quote.to)}</span>. Check the address matches before you approve.
        </p>
        {fee && quote.approvals === 'two' ? (
          <ol className="send-steps">
            <li>Your transfer of {tokenAmount(quote.amount, quote.symbol)}</li>
            <li>Then the Goldfelty fee of {tokenAmount(fee.amount, fee.symbol)}, as its own request</li>
          </ol>
        ) : null}
        {fee && quote.approvals === 'one' ? (
          <p className="muted">The same approval pays the Goldfelty fee of {tokenAmount(fee.amount, fee.symbol)}.</p>
        ) : null}
        {walletKind === 'browser' ? <p className="muted small">Your wallet’s approval window appears on screen. If you don’t see it, look behind other windows or click the wallet’s icon in your browser.</p> : null}
        {walletKind === 'frame' ? <p className="muted small">Frame shows the request in its own window.</p> : null}
        {walletKind === 'hardware' && isLedger ? <p className="muted small">Keep it plugged in and unlocked, with the Ethereum app open.</p> : null}
        {walletKind === 'hardware' && !isLedger ? <p className="muted small">Keep it plugged in and unlocked.</p> : null}
        {slow ? (
          <p className="small send-slow">
            Still waiting.{' '}
            {walletKind === 'walletconnect'
              ? `Open ${name} on your phone; requests sometimes only appear once the app is in front.`
              : walletKind === 'hardware'
                ? `If the ${name} shows nothing, unplug it, plug it back in, unlock it and try again.`
                : `If ${name} shows nothing, open it from your browser’s toolbar.`}
          </p>
        ) : null}
        <p className="muted small">To cancel, decline the request in {name}. Nothing is sent until you approve it there.</p>
      </div>
    </div>
  )
}

/* ---- sent ----------------------------------------------------------------------------------- */

function Done({ quote, result }: { quote: SendQuote; result: SendResult }): JSX.Element {
  const chain = CHAIN_BY_ID.get(quote.chainId)
  const fee = result.fee
  const [copied, setCopied] = useState(false)
  return (
    <>
      <p>
        {tokenAmount(quote.amount, quote.symbol)} to <span className="mono">{shortAddress(quote.to)}</span> is on its way.{' '}
        {chain?.family === 'utxo'
          ? `${chain.name} usually confirms within an hour, sometimes longer; `
          : 'It usually confirms within a minute; '}
        Activity shows when it does.
      </p>
      <dl className="review-list send-done-list">
        <dt>Transaction</dt>
        <dd>
          <span className="send-hash">
            <span className="mono" title={result.hash}>
              {shortAddress(result.hash, 10, 8)}
            </span>
            <Button small onClick={() => void api.app.copy(result.hash).then((r) => r.ok && setCopied(true))}>
              {copied ? 'Copied' : 'Copy'}
            </Button>
          </span>
        </dd>
      </dl>
      <p>
        <button type="button" className="link" onClick={() => void api.app.openExternal(result.explorerUrl)}>
          View it on the block explorer
        </button>
      </p>
      {fee?.status === 'sent' ? (
        <p className="muted small">
          {fee.hash === result.hash ? (
            'The Goldfelty fee was part of the same transaction.'
          ) : (
            <>
              The Goldfelty fee was sent as a separate transaction.{' '}
              <button type="button" className="link" onClick={() => void api.app.openExternal(fee.explorerUrl)}>
                View the fee
              </button>
            </>
          )}
        </p>
      ) : null}
      {fee && fee.status !== 'sent' ? (
        <Notice tone="warn">
          The Goldfelty fee wasn’t sent: {fee.message} Your transfer went through either way.
        </Notice>
      ) : null}
    </>
  )
}

const PLACEHOLDER: Record<string, string> = { evm: '0x…', utxo: 'bc1…', solana: 'Solana address', tron: 'T…' }

function unreachableHint(route: RouteOption): string {
  const name = route.providerName ?? 'the wallet'
  if (route.walletKind === 'walletconnect') return `Open ${name} on your phone so Goldfelty can reach it, or reconnect it in Settings.`
  if (route.walletKind === 'hardware') return `Plug in your ${name} and unlock it.`
  if (route.walletKind === 'frame') return 'Open Frame on this computer.'
  return `Reconnect ${name} in Settings to send from it.`
}

function keyOf(r: RouteOption): string {
  return `${r.walletId}|${r.tokenKey}`
}
