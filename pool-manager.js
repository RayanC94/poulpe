const config = require('./config')
const logger = require('./logger')

class PoolManager {
    constructor() {
        this.exchangeRegistry = {}
        this.assetsByExchange = new Map()
        this.balances = new Map()
        this.refreshIntervalMs = config.SIZING.POOL.REFRESH_INTERVAL_MS || 60000
        this.refreshTimer = null
    }

    async initialize({ exchangeRegistry, symbols }) {
        this.exchangeRegistry = exchangeRegistry
        this.assetsByExchange = this.buildAssetMap(symbols)

        await this.refreshAll({ reason: 'initialisation' })
        this.scheduleRefresh()
    }

    buildAssetMap(symbols) {
        const map = new Map()

        const assets = symbols.reduce((acc, symbol) => {
            const [base, quote] = this.parseSymbol(symbol)
            if (base) acc.add(base)
            if (quote) acc.add(quote)
            return acc
        }, new Set())

        Object.keys(this.exchangeRegistry).forEach((exchangeKey) => {
            map.set(exchangeKey, new Set(assets))
        })

        return map
    }

    parseSymbol(symbol) {
        if (!symbol) return [null, null]
        const parts = symbol.split('-').map((part) => part.toUpperCase())
        if (parts.length !== 2) return [null, null]
        return parts
    }

    scheduleRefresh() {
        if (this.refreshTimer) {
            clearInterval(this.refreshTimer)
            this.refreshTimer = null
        }

        if (!this.refreshIntervalMs || this.refreshIntervalMs <= 0) {
            return
        }

        this.refreshTimer = setInterval(() => {
            this.refreshAll({ reason: 'rafraîchissement périodique', silent: true })
                .catch((error) => logger.logError('rafraîchissement périodique des pools', error))
        }, this.refreshIntervalMs)
    }

    async refreshAll({ reason = 'rafraîchissement manuel', silent = false } = {}) {
        const tasks = Object.keys(this.exchangeRegistry).map((exchangeKey) =>
            this.refreshExchange(exchangeKey, { reason, silent })
        )

        await Promise.all(tasks)
    }

    async refreshExchange(exchangeKey, { reason, silent }) {
        const registryEntry = this.exchangeRegistry[exchangeKey]
        if (!registryEntry) return

        const adapter = registryEntry.adapter
        if (!adapter || typeof adapter.balance !== 'function') {
            return
        }

        const assets = this.assetsByExchange.get(exchangeKey)
        if (!assets || assets.size === 0) {
            return
        }

        const tasks = Array.from(assets).map((asset) =>
            this.refreshAsset(exchangeKey, asset, adapter, { reason, silent })
        )

        await Promise.all(tasks)
    }

    async refreshAsset(exchangeKey, asset, adapter, { reason, silent }) {
        try {
            const rawBalance = await adapter.balance(asset)
            const normalized = this.normalizeBalance(rawBalance)
            this.setBalance(exchangeKey, asset, normalized)

            if (!silent) {
                logger.debug(
                    `🤝 Pool ${exchangeKey.toUpperCase()} ${asset}: ${normalized.available.toFixed(6)} (motif: ${reason})`
                )
            }
        } catch (error) {
            logger.logError(`rafraîchissement pool ${exchangeKey} ${asset}`, error)
        }
    }

    normalizeBalance(rawBalance) {
        if (rawBalance === null || rawBalance === undefined) {
            return { available: 0, total: 0, raw: rawBalance, lastUpdated: Date.now() }
        }

        if (typeof rawBalance === 'number') {
            const value = Number.isFinite(rawBalance) ? rawBalance : 0
            return { available: value, total: value, raw: rawBalance, lastUpdated: Date.now() }
        }

        const extractNumber = (...keys) => {
            for (const key of keys) {
                if (rawBalance[key] !== undefined) {
                    const value = Number.parseFloat(rawBalance[key])
                    if (Number.isFinite(value)) {
                        return value
                    }
                }
            }
            return null
        }

        const available = extractNumber('available', 'free', 'availBal', 'cashBal', 'freeBalance')
        const locked = extractNumber('locked', 'frozen', 'hold') || 0
        const total = extractNumber('total', 'totalEq', 'eq', 'balance', 'totalBalance')

        let resolvedAvailable = available

        if (resolvedAvailable === null || resolvedAvailable === undefined) {
            if (total !== null && total !== undefined) {
                resolvedAvailable = Math.max(0, total - locked)
            } else {
                resolvedAvailable = 0
            }
        }

        const resolvedTotal = total !== null && total !== undefined
            ? total
            : resolvedAvailable + locked

        return {
            available: resolvedAvailable,
            total: resolvedTotal,
            raw: rawBalance,
            lastUpdated: Date.now()
        }
    }

    getBalance(exchangeKey, asset) {
        const exchangeBalances = this.balances.get(exchangeKey)
        if (!exchangeBalances) return null
        return exchangeBalances.get(asset) || null
    }

    getAvailable(exchangeKey, asset) {
        const balance = this.getBalance(exchangeKey, asset)
        return balance ? balance.available : 0
    }

    setBalance(exchangeKey, asset, balance) {
        if (!this.balances.has(exchangeKey)) {
            this.balances.set(exchangeKey, new Map())
        }

        const exchangeBalances = this.balances.get(exchangeKey)
        exchangeBalances.set(asset, balance)
    }

    adjustBalance(exchangeKey, asset, delta) {
        if (!delta) return

        const current = this.getBalance(exchangeKey, asset) || {
            available: 0,
            total: 0,
            raw: null,
            lastUpdated: Date.now()
        }

        const available = Math.max(0, current.available + delta)
        const total = Math.max(0, current.total + delta)

        this.setBalance(exchangeKey, asset, {
            ...current,
            available,
            total,
            lastUpdated: Date.now()
        })
    }

    stop() {
        if (this.refreshTimer) {
            clearInterval(this.refreshTimer)
            this.refreshTimer = null
        }
    }
}

module.exports = new PoolManager()

