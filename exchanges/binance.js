const Binance = require('binance-api-node').default
const WebSocket = require('ws')
const EventEmitter = require('events')

const logger = require('../logger')
const {
    createAdapterState,
    DEFAULT_MAX_ATTEMPTS,
    DEFAULT_RETRY_DELAY_MS
} = require('./shared/adapter-state')

const client = Binance({
    apiKey: process.env.BINANCE_API_KEY,
    apiSecret: process.env.BINANCE_API_SECRET
})

const adapterState = createAdapterState()
const dataEmitter = new EventEmitter()
const WAIT_TIMEOUT_MS = DEFAULT_MAX_ATTEMPTS * DEFAULT_RETRY_DELAY_MS

const formatSymbol = (symbol) => symbol.replace('-', '')

const initWebSocket = (symbol) => {
    const formattedSymbol = formatSymbol(symbol)

    if (adapterState.connections.has(formattedSymbol)) {
        return adapterState.connections.get(formattedSymbol)
    }

    const ws = new WebSocket(`wss://stream.binance.com:9443/ws/${formattedSymbol.toLowerCase()}@depth20@100ms`)

    ws.on('open', () => {
        logger.info(`WebSocket Binance ouvert pour ${symbol}`)
    })

    ws.on('message', (payload) => {
        try {
            const orderBook = JSON.parse(payload)

            if (!orderBook?.bids?.length || !orderBook?.asks?.length) {
                return
            }

            const formattedData = {
                achat: {
                    price: orderBook.bids[0][0],
                    quantity: orderBook.bids[0][1]
                },
                vente: {
                    price: orderBook.asks[0][0],
                    quantity: orderBook.asks[0][1]
                },
                timestamp: Date.now()
            }

            adapterState.setOrderBook(symbol, formattedData)
            dataEmitter.emit('newData', symbol, 'binance', formattedData)

            logger.debug(`📊 Données Binance reçues pour ${symbol}: ${formattedData.achat.price} / ${formattedData.vente.price}`)
        } catch (error) {
            logger.logError('parsing WebSocket Binance', error)
        }
    })

    ws.on('error', (error) => {
        logger.logError(`WebSocket Binance pour ${symbol}`, error)
    })

    ws.on('close', () => {
        logger.info(`WebSocket Binance fermé pour ${symbol}`)
        adapterState.clearSymbol(symbol, formattedSymbol)
    })

    adapterState.registerConnection(formattedSymbol, ws)
    return ws
}

const placeOrder = async (symbol, side, quantity, price) => {
    const formattedSymbol = formatSymbol(symbol)

    try {
        return await client.order({
            symbol: formattedSymbol,
            side,
            type: 'LIMIT',
            quantity,
            price
        })
    } catch (error) {
        logger.logError('placeOrder Binance', error)
        return null
    }
}

const awaitingOrders = async (symbol) => {
    const formattedSymbol = formatSymbol(symbol)

    try {
        return await client.openOrders({ symbol: formattedSymbol })
    } catch (error) {
        logger.logError('awaitingOrders Binance', error)
        return []
    }
}

const ordersHistory = async (symbol) => {
    const formattedSymbol = formatSymbol(symbol)

    try {
        return await client.allOrders({ symbol: formattedSymbol })
    } catch (error) {
        logger.logError('ordersHistory Binance', error)
        return []
    }
}

const balance = async (asset) => {
    try {
        const account = await client.accountInfo()
        const entry = account.balances.find((balanceEntry) => balanceEntry.asset === asset)

        if (!entry) {
            return {
                asset,
                available: 0,
                free: 0,
                locked: 0,
                total: 0,
                raw: null
            }
        }

        const free = Number.parseFloat(entry.free || '0')
        const locked = Number.parseFloat(entry.locked || '0')

        return {
            asset,
            available: Number.isFinite(free) ? free : 0,
            free: Number.isFinite(free) ? free : 0,
            locked: Number.isFinite(locked) ? locked : 0,
            total: (Number.isFinite(free) ? free : 0) + (Number.isFinite(locked) ? locked : 0),
            raw: entry
        }
    } catch (error) {
        logger.logError('balance Binance', error)
        return {
            asset,
            available: 0,
            free: 0,
            locked: 0,
            total: 0,
            raw: null
        }
    }
}

const orderBook = async (symbol) => {
    try {
        initWebSocket(symbol)

        const cachedData = await adapterState.waitForFreshData(symbol)

        if (cachedData) {
            return cachedData
        }

        logger.warn(`Pas de données WebSocket pour ${symbol} après ${WAIT_TIMEOUT_MS}ms`)
        return null
    } catch (error) {
        logger.logError(`orderBook Binance pour ${symbol}`, error)
        return null
    }
}

const fees = async (amount) => amount * 0.001

const closeAllConnections = () => {
    adapterState.closeAllConnections()
}

const getConnectionStatus = () => {
    return adapterState.getConnectionStatus()
}

module.exports = {
    placeOrder,
    awaitingOrders,
    ordersHistory,
    balance,
    orderBook,
    fees,
    closeAllConnections,
    getConnectionStatus,
    dataEmitter
}
