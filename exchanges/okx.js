const axios = require('axios')
const crypto = require('crypto')
const WebSocket = require('ws')
const EventEmitter = require('events')

const logger = require('../logger')
const {
    createAdapterState,
    DEFAULT_MAX_ATTEMPTS,
    DEFAULT_RETRY_DELAY_MS
} = require('./shared/adapter-state')

const adapterState = createAdapterState()
const dataEmitter = new EventEmitter()
const WAIT_TIMEOUT_MS = DEFAULT_MAX_ATTEMPTS * DEFAULT_RETRY_DELAY_MS

const formatSymbol = (symbol) => symbol

const parseNumeric = (value) => {
    if (value === null || value === undefined) {
        return null
    }

    const parsed = Number.parseFloat(value)
    return Number.isFinite(parsed) ? parsed : null
}

const initWebSocket = (symbol) => {
    const formattedSymbol = formatSymbol(symbol)

    if (adapterState.connections.has(formattedSymbol)) {
        return adapterState.connections.get(formattedSymbol)
    }

    const ws = new WebSocket('wss://ws.okx.com:8443/ws/v5/public')

    ws.on('open', () => {
        logger.info(`WebSocket OKX ouvert pour ${symbol}`)

        const subscribeMessage = {
            op: 'subscribe',
            args: [
                {
                    channel: 'books',
                    instId: formattedSymbol
                }
            ]
        }

        ws.send(JSON.stringify(subscribeMessage))
    })

    ws.on('message', (payload) => {
        try {
            const message = JSON.parse(payload)

            if (message.event === 'subscribe') {
                logger.info(`Abonnement OKX réussi pour ${symbol}`)
                return
            }

            const orderBookData = message?.data?.[0]

            if (!orderBookData?.bids?.length || !orderBookData?.asks?.length) {
                return
            }

            const formattedData = {
                achat: {
                    price: orderBookData.bids[0][0],
                    quantity: orderBookData.bids[0][1]
                },
                vente: {
                    price: orderBookData.asks[0][0],
                    quantity: orderBookData.asks[0][1]
                },
                timestamp: Date.now()
            }

            adapterState.setOrderBook(symbol, formattedData)
            dataEmitter.emit('newData', symbol, 'okx', formattedData)

            logger.debug(`📊 Données OKX reçues pour ${symbol}: ${formattedData.achat.price} / ${formattedData.vente.price}`)
        } catch (error) {
            logger.logError('parsing WebSocket OKX', error)
        }
    })

    ws.on('error', (error) => {
        logger.logError(`WebSocket OKX pour ${symbol}`, error)
    })

    ws.on('close', () => {
        logger.info(`WebSocket OKX fermé pour ${symbol}`)
        adapterState.clearSymbol(symbol, formattedSymbol)
    })

    adapterState.registerConnection(formattedSymbol, ws)
    return ws
}

const placeOrder = async (symbol, side, quantity, price) => {
    const body = {
        instId: formatSymbol(symbol),
        tdMode: 'cross',
        side,
        ordType: 'limit',
        sz: quantity,
        px: price
    }

    try {
        return await request('/api/v5/trade/order', 'POST', body)
    } catch (error) {
        logger.logError('placeOrder OKX', error)
        return null
    }
}

const awaitingOrders = async (symbol) => {
    try {
        const orders = await request(`/api/v5/trade/orders-pending?instType=SPOT&instId=${formatSymbol(symbol)}`, 'GET')
        return orders?.data || []
    } catch (error) {
        logger.logError('awaitingOrders OKX', error)
        return []
    }
}

const ordersHistory = async (symbol) => {
    try {
        const orders = await request(`/api/v5/trade/orders-history?instId=${formatSymbol(symbol)}&ordType=post_only,fok,ioc&instType=SPOT`, 'GET')
        return orders?.data || []
    } catch (error) {
        logger.logError('ordersHistory OKX', error)
        return []
    }
}

const balance = async (asset) => {
    try {
        const balanceResponse = await request(`/api/v5/account/balance?ccy=${asset}`, 'GET')
        const data = Array.isArray(balanceResponse?.data) ? balanceResponse.data : []
        const firstEntry = data[0] || {}

        const details = Array.isArray(firstEntry.details) ? firstEntry.details : []
        const detailEntry = details.find((entry) => entry.ccy === asset)

        const available = parseNumeric(detailEntry?.availBal)
            ?? parseNumeric(detailEntry?.cashBal)
            ?? parseNumeric(firstEntry?.availBal)
            ?? parseNumeric(firstEntry?.cashBal)

        const total = parseNumeric(detailEntry?.eq)
            ?? parseNumeric(detailEntry?.balance)
            ?? parseNumeric(firstEntry?.totalEq)
            ?? parseNumeric(firstEntry?.eq)
            ?? available

        return {
            asset,
            available: available ?? 0,
            free: available ?? 0,
            locked: Math.max(0, (total ?? 0) - (available ?? 0)),
            total: total ?? available ?? 0,
            raw: balanceResponse
        }
    } catch (error) {
        logger.logError('balance OKX', error)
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
        logger.logError(`orderBook OKX pour ${symbol}`, error)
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

function sign(secretKey, preHash) {
    return crypto
        .createHmac('sha256', secretKey)
        .update(preHash)
        .digest('base64')
}

const request = async (path, method, body) => {
    const apiKey = process.env.OKX_API_KEY
    const secretKey = process.env.OKX_API_SECRET
    const passphrase = process.env.OKX_PASSPHRASE
    const timestamp = new Date().toISOString()
    const preHash = timestamp + method + path + (body ? JSON.stringify(body) : '')
    const signature = sign(secretKey, preHash)

    const options = {
        method,
        url: 'https://www.okx.com' + path,
        headers: {
            'OK-ACCESS-KEY': apiKey,
            'OK-ACCESS-SIGN': signature,
            'OK-ACCESS-TIMESTAMP': timestamp,
            'OK-ACCESS-PASSPHRASE': passphrase
        }
    }

    if (method === 'POST') {
        options.headers['Content-Type'] = 'application/json'
        options.data = body
    }

    try {
        const response = await axios(options)
        return response.data
    } catch (error) {
        logger.logError('request OKX', error.response?.data || error.message)
        throw error
    }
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