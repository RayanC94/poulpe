const path = require('path')

const config = require('./config')
const logger = require('./logger')
const telegramClient = require('./telegram')
const outputManager = require('./output-manager')
const poolManager = require('./pool-manager')
const sizingEngine = require('./sizing-engine')

const exchangeRegistry = loadExchangeRegistry()
const exchangeKeys = Object.keys(exchangeRegistry)
const opportunityPairs = buildOpportunityPairs(exchangeKeys)

const lastOpportunityTime = new Map()
const lastOrderBooks = new Map()

function loadExchangeRegistry() {
    const registry = {}

    Object.entries(config.EXCHANGES).forEach(([exchangeName, exchangeConfig]) => {
        if (exchangeConfig?.ENABLED === false) {
            logger.info(`Exchange ${exchangeName} désactivé via la configuration`)
            return
        }

        const adapterReference = exchangeConfig?.ADAPTER || exchangeConfig?.FILE

        if (!adapterReference) {
            logger.logWarning(`Configuration exchange incomplète (${exchangeName}): propriété ADAPTER/FILE manquante`)
            return
        }

        const normalizedKey = exchangeName.toLowerCase()
        const normalizedPath = adapterReference.replace(/^\//, '')
        const resolvedPath = normalizedPath.endsWith('.js')
            ? path.join(__dirname, 'exchanges', normalizedPath)
            : path.join(__dirname, 'exchanges', `${normalizedPath}.js`)

        try {
            const adapter = require(resolvedPath)
            registry[normalizedKey] = {
                key: normalizedKey,
                name: exchangeName,
                adapter,
                fee: config.FEES?.[exchangeName.toUpperCase()] ?? 0
            }
        } catch (error) {
            logger.logWarning(`Module exchange introuvable pour ${exchangeName}: ${error.message || error}`)
        }
    })

    if (Object.keys(registry).length === 0) {
        logger.error('Aucun exchange actif. Vérifiez la configuration.')
        process.exit(1)
    }

    return registry
}

function buildOpportunityPairs(keys) {
    const pairs = []

    for (let i = 0; i < keys.length; i++) {
        for (let j = 0; j < keys.length; j++) {
            if (i === j) continue
            pairs.push([keys[i], keys[j]])
        }
    }

    return pairs
}

function toNumber(value) {
    const parsed = Number.parseFloat(value)
    return Number.isFinite(parsed) ? parsed : 0
}

function formatNumber(value, decimals = 2, fallback = 'n/a') {
    if (value === Number.POSITIVE_INFINITY) {
        return '∞'
    }

    if (!Number.isFinite(value)) {
        return fallback
    }

    return value.toFixed(decimals)
}

function computeNetSpread(sellBidPrice, buyAskPrice, feeRate = 0) {
    return sellBidPrice - buyAskPrice - (sellBidPrice + buyAskPrice) * feeRate
}

function calculateArbitrageOpportunities(symbol, orderBooksByExchange) {
    const opportunities = []

    for (const [buyKey, sellKey] of opportunityPairs) {
        const buyExchange = exchangeRegistry[buyKey]
        const sellExchange = exchangeRegistry[sellKey]
        const buyBook = orderBooksByExchange[buyKey]
        const sellBook = orderBooksByExchange[sellKey]

        if (!buyExchange || !sellExchange || !buyBook || !sellBook) {
            continue
        }

        const opportunity = computeDirectionalOpportunity({
            symbol,
            buyExchange,
            sellExchange,
            buyBook,
            sellBook
        })

        if (opportunity) {
            opportunities.push(opportunity)
        }
    }

    return opportunities
}

function computeDirectionalOpportunity({ symbol, buyExchange, sellExchange, buyBook, sellBook }) {
    const [baseAsset, quoteAsset] = symbol.split('-').map((part) => part?.toUpperCase?.() || '')

    const buyAskPrice = toNumber(buyBook?.vente?.price)
    const buyAskQuantity = toNumber(buyBook?.vente?.quantity)
    const sellBidPrice = toNumber(sellBook?.achat?.price)
    const sellBidQuantity = toNumber(sellBook?.achat?.quantity)

    if (!buyAskPrice || !sellBidPrice) {
        return null
    }

    const availableVolumeBase = Math.min(buyAskQuantity, sellBidQuantity)

    if (!Number.isFinite(availableVolumeBase) || availableVolumeBase <= 0) {
        return null
    }

    const netSpread = computeNetSpread(sellBidPrice, buyAskPrice, buyExchange.fee)

    if (netSpread <= 0) {
        return null
    }

    const stakeFull = availableVolumeBase * buyAskPrice
    const profitFull = availableVolumeBase * netSpread
    const pct = buyAskPrice > 0 ? netSpread / buyAskPrice : 0
    const qSell = availableVolumeBase * sellBidPrice
    const qAvail = Math.min(stakeFull, qSell)

    if (!stakeFull || !profitFull) {
        return null
    }

    const percentage = pct

    if (percentage < config.THRESHOLDS.MIN_PROFIT_PERCENT || profitFull < config.THRESHOLDS.MIN_PROFIT_AMOUNT) {
        return null
    }

    const sizing = sizingEngine.computeSizing({
        symbol,
        pct: percentage,
        qAvail,
        qBuy: stakeFull,
        qSell,
        buyExchangeKey: buyExchange.key,
        sellExchangeKey: sellExchange.key,
        buyAskPrice,
        sellBidPrice,
        baseAsset,
        quoteAsset
    })

    if (!sizing.allowed) {
        return null
    }

    const stakeFinal = sizing.size.final
    const baseVolume = sizing.baseVolume
    const profitFinal = sizing.expectedProfit

    if (profitFinal < config.THRESHOLDS.MIN_PROFIT_AMOUNT) {
        return null
    }

    return {
        direction: `${buyExchange.name} → ${sellExchange.name}`,
        spread: netSpread,
        volume: baseVolume,
        profit: profitFinal,
        stake: stakeFinal,
        percentage: percentage.toFixed(6),
        sizing,
        prices: {
            buyAsk: buyAskPrice,
            sellBid: sellBidPrice
        }
    }
}

async function sendArbitrageAlert(symbol, opportunities) {
    if (!config.TELEGRAM.ENABLE_ALERTS) return

    const now = Date.now()
    const lastAlert = lastOpportunityTime.get(symbol) || 0
    
    if (now - lastAlert < config.DELAYS.ALERT_COOLDOWN_MS) {
        return
    }

    for (const opportunity of opportunities) {
        const message = `[${symbol}] ${opportunity.direction} | ` +
            `Spread: ${opportunity.spread.toFixed(10)} | ` +
            `Volume: ${opportunity.volume.toFixed(6)} | ` +
            `Profit: ${opportunity.profit.toFixed(6)} USDT | ` +
            `Mise: ${opportunity.stake.toFixed(4)} USDT | ` +
            `%: ${opportunity.percentage}`

        try {
            await telegramClient.sendText(config.TELEGRAM.CHAT_ID, message)
            lastOpportunityTime.set(symbol, now)
        } catch (error) {
            logger.logError('envoi Telegram', error)
        }
    }
}

async function processSymbolUpdate(symbol, exchangeKey, data) {
    try {
        const currentData = lastOrderBooks.get(symbol) || {}
        currentData[exchangeKey] = data
        lastOrderBooks.set(symbol, currentData)

        const opportunities = calculateArbitrageOpportunities(symbol, currentData)

        if (opportunities.length === 0) {
            return
        }

        await sendArbitrageAlert(symbol, opportunities)
        logger.logOpportunity(symbol, opportunities)

        opportunities.forEach((opportunity) => {
            if (!opportunity.sizing) {
                return
            }

            const { sizing } = opportunity
            logger.debug(
                `⚖️ ${symbol} ${opportunity.direction} | pct=${formatNumber(sizing.pct * 100, 3)}% | ` +
                `Q_avail=${formatNumber(sizing.qAvail, 2)} | f_profit=${formatNumber(sizing.profitFactor.factor, 4)} | ` +
                `f_vol=${formatNumber(sizing.volumeFactor.factor, 4)} | fraction=${formatNumber(sizing.fraction, 4)} | ` +
                `size_raw=${formatNumber(sizing.size.raw, 2)} | size_final=${formatNumber(sizing.size.final, 2)} | ` +
                `cap_pool=${formatNumber(sizing.caps.poolQuote, 2)} | cap_base=${formatNumber(sizing.caps.poolBaseQuote, 2)} | ` +
                `cap_trade=${formatNumber(sizing.caps.trade, 2, '∞')} | pool_quote=${formatNumber(sizing.poolBefore.buyQuote, 2)} | ` +
                `pool_base=${formatNumber(sizing.poolBefore.sellBase, 6)}`
            )
        })

        outputManager.addOpportunity(symbol, opportunities)
    } catch (error) {
        logger.logError(`traitement mise à jour ${symbol} (${exchangeKey})`, error)
    }
}

function setupWebSocketListeners() {
    Object.values(exchangeRegistry).forEach(({ key, name, adapter }) => {
        if (!adapter?.dataEmitter?.on) {
            logger.logWarning(`Exchange ${name} ne fournit pas d'émetteur de données`)
            return
        }

        adapter.dataEmitter.on('newData', (symbol, _exchangeLabel, data) => {
            logger.logWebSocketData(name, symbol, data)
            processSymbolUpdate(symbol, key, data)
        })
    })
}

async function initializeWebSockets() {
    logger.info('🔌 Initialisation des WebSockets...')
    
    setupWebSocketListeners()
    
    const bootstrapDelay = config.DELAYS.SYMBOL_BOOTSTRAP_DELAY_MS ?? 0

    for (const symbol of config.SYMBOLS_TO_MONITOR) {
        for (const { name, adapter } of Object.values(exchangeRegistry)) {
            try {
                adapter.orderBook(symbol)
            } catch (error) {
                logger.logError(`initialisation WebSocket ${name} (${symbol})`, error)
            }
        }

        if (bootstrapDelay > 0) {
            await delay(bootstrapDelay)
        }
    }
    
    logger.logSuccess('WebSockets initialisés pour tous les symboles')
}

function buildStatusMessage() {
    const lines = ['=== STATUT DES CONNEXIONS ===']

    Object.values(exchangeRegistry).forEach(({ name, adapter }) => {
        if (typeof adapter.getConnectionStatus !== 'function') {
            lines.push(`${name}: statut indisponible`)
            return
        }

        const status = adapter.getConnectionStatus()
        const activeConnections = status?.activeConnections ?? 0
        lines.push(`${name}: ${activeConnections} connexions actives`)
    })

    lines.push(`Symboles surveillés: ${config.SYMBOLS_TO_MONITOR.join(', ')}`)
    lines.push('============================')

    return lines.join('\n')
}

function startStatusDisplay() {
    const interval = config.DELAYS.STATUS_REPORT_INTERVAL_MS || 5000

    setInterval(() => {
        logger.info(buildStatusMessage())
    }, interval)
}

function closeAllExchanges() {
    Object.values(exchangeRegistry).forEach(({ name, adapter }) => {
        if (typeof adapter.closeAllConnections === 'function') {
            adapter.closeAllConnections()
        } else {
            logger.logWarning(`Exchange ${name} ne dispose pas de closeAllConnections`)
        }
    })
}

function delay(ms) {
    return new Promise(resolve => setTimeout(resolve, ms))
}

process.on('SIGINT', () => {
    logger.info('🛑 Arrêt en cours...')
    closeAllExchanges()
    poolManager.stop()
    process.exit(0)
})

process.on('SIGTERM', () => {
    logger.info('🛑 Arrêt en cours...')
    closeAllExchanges()
    poolManager.stop()
    process.exit(0)
})

async function startSystem() {
    logger.info('🚀 Démarrage du système d\'arbitrage Poolpe (WebSocket Event-Driven)...')
    logger.info(`📊 Surveillance de ${config.SYMBOLS_TO_MONITOR.length} symboles:`)
    config.SYMBOLS_TO_MONITOR.forEach(symbol => logger.info(`  - ${symbol}`))
    logger.info(`💰 Seuil minimum: ${config.THRESHOLDS.MIN_PROFIT_PERCENT * 100}%`)
    logger.info('⚡ Mode: WebSocket Event-Driven (temps réel)')

    const activeExchangeNames = Object.values(exchangeRegistry).map(({ name }) => name).join(', ')
    logger.info(`🤝 Exchanges actifs: ${activeExchangeNames}`)
    
    if (config.LOGGING.ENABLE_FILE) {
        logger.info(`📝 Logs sauvegardés dans: ${logger.getLogFilePath()}`)
    }
    
    if (config.LOGGING.ENABLE_OUTPUT) {
        logger.info(`📊 Output CSV: ${outputManager.getCSVFilePath()}`)
    }

    await initializeWebSockets()
    startStatusDisplay()
    
    logger.logSuccess('Système prêt - Surveillance en temps réel active!')
    logger.info('📡 Les opportunités seront détectées automatiquement dès qu\'elles apparaissent')
}

async function bootstrap() {
    await poolManager.initialize({
        exchangeRegistry,
        symbols: config.SYMBOLS_TO_MONITOR
    })

    await startSystem()
}

bootstrap().catch((error) => {
    logger.logError('démarrage système', error)
    process.exit(1)
})