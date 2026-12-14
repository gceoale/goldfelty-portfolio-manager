import { handleRequest } from './accounts.js'
import { fail } from './http.js'

/**
 * The Cloudflare entry point. Everything it does is wire D1 to the logic in
 * accounts.js, which is where the interesting parts are and where the tests
 * point.
 */

export function d1(database) {
  return {
    async findByUsername(username) {
      return database.prepare('SELECT id, username FROM accounts WHERE username = ?').bind(username).first()
    },
    async findByAddress(address) {
      return database.prepare('SELECT id, username FROM accounts WHERE address = ?').bind(address).first()
    },
    /** Count one request in a rate-limit window and return the new total. */
    async hit(key, window) {
      const row = await database
        .prepare(
          'INSERT INTO rate_limits (key, bucket, count) VALUES (?, ?, 1) ' +
            'ON CONFLICT (key, bucket) DO UPDATE SET count = count + 1 RETURNING count'
        )
        .bind(key, window)
        .first()
      // Old windows are useless; sweep now and then rather than on every call.
      if (Math.random() < 0.02) {
        // Scoped to this key's kind: hourly and per-minute buckets are numbered differently.
        const kind = key.slice(0, key.indexOf(':') + 1)
        await database
          .prepare("DELETE FROM rate_limits WHERE substr(key, 1, length(?)) = ? AND bucket < ?")
          .bind(kind, kind, window - 2)
          .run()
      }
      return Number(row?.count ?? 0)
    },
    /** The current count in a window, without adding to it. */
    async peek(key, window) {
      const row = await database.prepare('SELECT count FROM rate_limits WHERE key = ? AND bucket = ?').bind(key, window).first()
      return Number(row?.count ?? 0)
    },
    /** Records a used deletion nonce (already hashed). False if it was seen before. */
    async useNonce(nonceHash, now) {
      const row = await database
        .prepare('INSERT INTO used_nonces (nonce, used_at) VALUES (?, ?) ON CONFLICT (nonce) DO NOTHING RETURNING nonce')
        .bind(nonceHash, now)
        .first()
      // A nonce outlives its signed request by far; an hour is plenty.
      if (Math.random() < 0.05) {
        await database.prepare('DELETE FROM used_nonces WHERE used_at < ?').bind(now - 3600_000).run()
      }
      return Boolean(row)
    },
    /** Deletes an account and everything stored with it, children first. */
    async deleteAccount(accountId) {
      const statements = [
        database.prepare('DELETE FROM reports WHERE account_id = ?').bind(accountId),
        database.prepare('DELETE FROM api_tokens WHERE account_id = ?').bind(accountId),
        database.prepare('DELETE FROM accounts WHERE id = ?').bind(accountId)
      ]
      // One transaction on D1, so a failure can't leave half an account.
      if (typeof database.batch === 'function') await database.batch(statements)
      else for (const statement of statements) await statement.run()
    },
    /** Admin search: a case-insensitive substring of username, email or address. */
    async searchAccounts({ q, limit, offset }) {
      const pattern = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
      const where = q
        ? "WHERE a.username LIKE ?1 ESCAPE '\\' OR lower(a.email) LIKE ?1 ESCAPE '\\' OR lower(a.address) LIKE ?1 ESCAPE '\\'"
        : ''
      const args = q ? [pattern] : []
      const total = await database.prepare(`SELECT COUNT(*) AS n FROM accounts a ${where}`).bind(...args).first()
      const rows = await database
        .prepare(
          'SELECT a.username, a.email, a.address, a.created_at AS createdAt, r.value, r.currency, r.wallets, r.reported_at AS reportedAt ' +
            `FROM accounts a LEFT JOIN reports r ON r.account_id = a.id ${where} ` +
            'ORDER BY r.value IS NULL, r.value DESC, a.created_at DESC, a.id LIMIT ? OFFSET ?'
        )
        .bind(...args, limit, offset)
        .all()
      return { total: Number(total?.n ?? 0), accounts: rows.results ?? [] }
    },
    async setToken(accountId, tokenHash) {
      await database
        .prepare(
          'INSERT INTO api_tokens (account_id, token_hash, created_at) VALUES (?, ?, ?) ' +
            'ON CONFLICT (account_id) DO UPDATE SET token_hash = excluded.token_hash, created_at = excluded.created_at'
        )
        .bind(accountId, tokenHash, new Date().toISOString())
        .run()
    },
    async findByTokenHash(tokenHash) {
      return database
        .prepare('SELECT a.id, a.username FROM api_tokens t JOIN accounts a ON a.id = t.account_id WHERE t.token_hash = ?')
        .bind(tokenHash)
        .first()
    },
    async upsertReport(accountId, { value, currency, wallets, reportedAt }) {
      await database
        .prepare(
          'INSERT INTO reports (account_id, value, currency, wallets, reported_at) VALUES (?, ?, ?, ?, ?) ' +
            'ON CONFLICT (account_id) DO UPDATE SET value = excluded.value, currency = excluded.currency, ' +
            'wallets = excluded.wallets, reported_at = excluded.reported_at'
        )
        .bind(accountId, value, currency, wallets, reportedAt)
        .run()
    },
    async deleteReport(accountId) {
      await database.prepare('DELETE FROM reports WHERE account_id = ?').bind(accountId).run()
    },
    async stats() {
      const users = await database.prepare('SELECT COUNT(*) AS n FROM accounts').first()
      const week = await database
        .prepare('SELECT COUNT(*) AS n FROM accounts WHERE created_at >= ?')
        .bind(new Date(Date.now() - 7 * 86400_000).toISOString())
        .first()
      const totals = await database
        .prepare('SELECT currency, COUNT(*) AS users, SUM(value) AS total FROM reports GROUP BY currency ORDER BY total DESC')
        .all()
      const people = await database
        .prepare(
          'SELECT a.username, a.email, a.address, a.created_at AS createdAt, r.value, r.currency, r.wallets, r.reported_at AS reportedAt ' +
            'FROM accounts a LEFT JOIN reports r ON r.account_id = a.id ' +
            'ORDER BY r.value IS NULL, r.value DESC, a.created_at DESC LIMIT 500'
        )
        .all()
      return {
        users: Number(users?.n ?? 0),
        newThisWeek: Number(week?.n ?? 0),
        sharing: (totals.results ?? []).reduce((n, r) => n + Number(r.users), 0),
        totals: totals.results ?? [],
        accounts: people.results ?? []
      }
    },
    async socialGet(keys) {
      if (!keys.length) return {}
      const rows = await database
        .prepare(`SELECT key, value FROM social_kv WHERE key IN (${keys.map(() => '?').join(',')})`)
        .bind(...keys)
        .all()
      return Object.fromEntries((rows.results ?? []).map((r) => [r.key, r.value]))
    },
    async socialPut(key, value, updatedAt) {
      await database
        .prepare(
          'INSERT INTO social_kv (key, value, updated_at) VALUES (?, ?, ?) ' +
            'ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
        )
        .bind(key, value, updatedAt)
        .run()
    },
    async socialDelete(key) {
      await database.prepare('DELETE FROM social_kv WHERE key = ?').bind(key).run()
    },
    /** Drops rows under a prefix last written before a time (old sign-in states). */
    async socialSweep(prefix, before) {
      await database
        .prepare('DELETE FROM social_kv WHERE substr(key, 1, length(?)) = ? AND updated_at < ?')
        .bind(prefix, prefix, before)
        .run()
    },
    async insert({ username, email, address }) {
      const id = `gf_${crypto.randomUUID()}`
      await database
        .prepare('INSERT INTO accounts (id, username, email, address, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(id, username, email, address, new Date().toISOString())
        .run()
      return { id, username }
    }
  }
}

export default {
  async fetch(request, env) {
    if (!env.DB) return fail(500, 'Database binding missing.', 'server_error')
    try {
      return await handleRequest(d1(env.DB), request, Date.now(), { adminToken: env.ADMIN_TOKEN })
    } catch (error) {
      // Never leak internals to the caller; the detail goes to the log tail.
      console.error('unhandled', error)
      return fail(500, 'Something went wrong.', 'server_error')
    }
  }
}
