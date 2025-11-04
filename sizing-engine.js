const config = require('./config')
const poolManager = require('./pool-manager')

const EPSILON = 1e-9

const clamp = (value, min = 0, max = 1) => {
    if (!Number.isFinite(value)) return min
    return Math.min(Math.max(value, min), max)
}

const toNumber = (value) => {
    const parsed = Number.parseFloat(value)
    return Number.isFinite(parsed) ? parsed : 0
}

function computeProfitFactor(pct) {
    const {
        P_MIN,
        P_MAX,
        F_MIN,
        F_MAX,
        K_CURVE
    } = config.SIZING.PROFIT_CURVE

    if (pct <= 0) {
        return { factor: 0, raw: 0, normalized: 0 }
    }

    const range = Math.max(EPSILON, P_MAX - P_MIN)
    const normalized = clamp((pct - P_MIN) / range, 0, 1)

    if (Math.abs(K_CURVE) < EPSILON) {
        const rawLinear = F_MIN + (F_MAX - F_MIN) * normalized
        const factorLinear = clamp(rawLinear, 0, 1)
        return { factor: factorLinear, raw: rawLinear, normalized }
    }

    const numerator = Math.exp(K_CURVE * normalized) - 1
    const denominator = Math.exp(K_CURVE) - 1
    const g = denominator === 0 ? normalized : numerator / denominator
    const raw = F_MIN + (F_MAX - F_MIN) * g
    const factor = clamp(raw, 0, 1)

    return { factor, raw, normalized, g }
}

function computeVolumeFactor(qAvail) {
    const { Q_REF, BETA, F_VOL_MIN, F_VOL_MAX } = config.SIZING.VOLUME
    const safeRef = Q_REF + EPSILON
    const ratio = Math.max(qAvail, 0) / safeRef
    const powered = Math.pow(ratio, clamp(BETA, EPSILON, 1))
    const raw = powered
    const factor = clamp(raw, F_VOL_MIN, F_VOL_MAX)
    return { factor, raw }
}

function computePoolCaps({
    buyExchangeKey,
    sellExchangeKey,
    quoteAsset,
    baseAsset,
    buyAskPrice,
    sellBidPrice
}) {
    const { POOL_KEEP } = config.SIZING.POOL
    const keepRatio = clamp(POOL_KEEP, 0, 1)

    const quotePoolBefore = poolManager.getAvailable(buyExchangeKey, quoteAsset)
    const quoteCap = Math.max(0, quotePoolBefore * (1 - keepRatio))

    const basePoolBefore = poolManager.getAvailable(sellExchangeKey, baseAsset)
    const baseCapUnits = Math.max(0, basePoolBefore * (1 - keepRatio))
    const baseCapInQuote = baseCapUnits * sellBidPrice

    return {
        quotePoolBefore,
        basePoolBefore,
        quoteCap,
        baseCapUnits,
        baseCapInQuote
    }
}

function computeSizing(params) {
    const {
        symbol,
        pct,
        qAvail,
        qBuy,
        qSell,
        buyExchangeKey,
        sellExchangeKey,
        buyAskPrice,
        sellBidPrice,
        baseAsset,
        quoteAsset
    } = params

    const pctValue = Math.max(0, pct)
    const profitFactorData = computeProfitFactor(pctValue)
    const volumeFactorData = computeVolumeFactor(qAvail)

    const fraction = clamp(profitFactorData.factor * volumeFactorData.factor, 0, 1)
    const sizeUsdtRaw = fraction * qAvail

    const poolCaps = computePoolCaps({
        buyExchangeKey,
        sellExchangeKey,
        quoteAsset,
        baseAsset,
        buyAskPrice,
        sellBidPrice
    })

    const { CAP_TRADE } = config.SIZING.CAPS
    const tradeCap = Number.isFinite(CAP_TRADE) && CAP_TRADE > 0
        ? CAP_TRADE
        : Number.POSITIVE_INFINITY

    const poolLimiters = [sizeUsdtRaw]

    if (Number.isFinite(poolCaps.quoteCap)) {
        poolLimiters.push(poolCaps.quoteCap)
    }

    if (Number.isFinite(poolCaps.baseCapInQuote)) {
        poolLimiters.push(poolCaps.baseCapInQuote)
    }

    const poolLimitedSize = Math.max(0, Math.min(...poolLimiters))

    const sizeFinal = Math.max(0, Math.min(poolLimitedSize, tradeCap))
    const minQty = config.SIZING.SANITY.MIN_QTY_USDT || 0
    const allowed = sizeFinal >= minQty && sizeFinal > 0

    const stakeFinal = allowed ? sizeFinal : 0
    const baseVolume = buyAskPrice > 0 ? stakeFinal / buyAskPrice : 0
    const expectedProfit = stakeFinal * pctValue

    return {
        symbol,
        pct: pctValue,
        qAvail,
        qBuy,
        qSell,
        fraction,
        profitFactor: profitFactorData,
        volumeFactor: volumeFactorData,
        size: {
            raw: sizeUsdtRaw,
            afterPool: poolLimitedSize,
            final: stakeFinal
        },
        caps: {
            poolQuote: poolCaps.quoteCap,
            poolBaseQuote: poolCaps.baseCapInQuote,
            poolBaseUnits: poolCaps.baseCapUnits,
            trade: tradeCap,
            minQty
        },
        poolBefore: {
            buyQuote: poolCaps.quotePoolBefore,
            sellBase: poolCaps.basePoolBefore
        },
        baseVolume,
        expectedProfit,
        allowed,
        assets: {
            base: baseAsset,
            quote: quoteAsset
        }
    }
}

module.exports = {
    computeSizing,
    clamp,
    toNumber
}

