/**
 * Wording for the lock screen's wait after too many wrong passwords.
 * Kept apart from the view so it can be tested without a DOM.
 */

/** Whole seconds until `retryAt`, rounded up; 0 once it has passed. */
export function secondsUntil(retryAt: number | null, now: number): number {
  if (retryAt === null || !Number.isFinite(retryAt)) return 0
  return Math.max(0, Math.ceil((retryAt - now) / 1000))
}

const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`

/** “30 seconds”, “1 minute”, “2 minutes 5 seconds”. Never “0 seconds”. */
export function formatWait(seconds: number): string {
  const s = Math.max(1, Math.ceil(seconds))
  if (s < 60) return plural(s, 'second')
  const m = Math.floor(s / 60)
  const rest = s % 60
  return rest === 0 ? plural(m, 'minute') : `${plural(m, 'minute')} ${plural(rest, 'second')}`
}

/** How much of the wait is left, from 1 down to 0, for the draining bar. */
export function waitFraction(retryAt: number | null, startedAt: number | null, now: number): number {
  if (retryAt === null || startedAt === null || retryAt <= startedAt) return 0
  return Math.min(1, Math.max(0, (retryAt - now) / (retryAt - startedAt)))
}
