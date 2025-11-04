const DEFAULT_MAX_ATTEMPTS = 10
const DEFAULT_RETRY_DELAY_MS = 50
const DEFAULT_FRESHNESS_MS = 5000

function createAdapterState(options = {}) {
    const {
        freshnessMs = DEFAULT_FRESHNESS_MS,
        maxAttempts = DEFAULT_MAX_ATTEMPTS,
        retryDelayMs = DEFAULT_RETRY_DELAY_MS
    } = options

    const orderBookCache = new Map()
    const connections = new Map()

    async function waitForFreshData(symbol) {
        let attempts = 0

        while (attempts < maxAttempts) {
            const cachedData = orderBookCache.get(symbol)

            if (cachedData && Date.now() - cachedData.timestamp < freshnessMs) {
                return cachedData
            }

            await delay(retryDelayMs)
            attempts++
        }

        return null
    }

    return {
        cache: orderBookCache,
        connections,
        setOrderBook(symbol, data) {
            orderBookCache.set(symbol, data)
        },
        getOrderBook(symbol) {
            return orderBookCache.get(symbol)
        },
        registerConnection(symbol, connection) {
            connections.set(symbol, connection)
        },
        removeConnection(symbol) {
            connections.delete(symbol)
        },
        clearSymbol(symbol, connectionKey = symbol) {
            orderBookCache.delete(symbol)
            connections.delete(connectionKey)
        },
        async waitForFreshData(symbol) {
            return waitForFreshData(symbol)
        },
        closeAllConnections() {
            connections.forEach(connection => {
                if (typeof connection?.close === 'function') {
                    connection.close()
                }
            })

            connections.clear()
            orderBookCache.clear()
        },
        getConnectionStatus() {
            return {
                activeConnections: connections.size,
                cachedSymbols: Array.from(orderBookCache.keys()),
                connections: Array.from(connections.keys())
            }
        }
    }
}

function delay(ms) {
    if (!ms || ms <= 0) {
        return Promise.resolve()
    }

    return new Promise(resolve => setTimeout(resolve, ms))
}

module.exports = {
    createAdapterState,
    DEFAULT_MAX_ATTEMPTS,
    DEFAULT_RETRY_DELAY_MS,
    DEFAULT_FRESHNESS_MS
}

