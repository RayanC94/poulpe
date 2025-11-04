require('dotenv').config()

// Validation des variables d'environnement requises
const requiredEnvVars = [
    'BINANCE_API_KEY',
    'BINANCE_API_SECRET',
    'OKX_API_KEY',
    'OKX_API_SECRET',
    'OKX_PASSPHRASE',
    'TELEGRAM_CHAT_ID',
    'TELEGRAM_BOT_TOKEN'
]

const missingVars = requiredEnvVars.filter(varName => !process.env[varName])

if (missingVars.length > 0) {
    console.error('❌ Variables d\'environnement manquantes:')
    missingVars.forEach(varName => {
        console.error(`   - ${varName}`)
    })
    console.error('\n📝 Veuillez créer un fichier .env basé sur env.example')
    process.exit(1)
}

module.exports = {
    SYMBOLS_TO_MONITOR: [
        'MOVE-USDT',
        'GALA-USDT',
        'FLOKI-USDT',
        'HBAR-USDT',
        'HUMA-USDT',
        'SAHARA-USDT',
        'WIF-USDT',
        'W-USDT',
        'APT-USDT',
        'SAND-USDT',
        'AAVE-USDT',
        'ARB-USDT',
        'PEPE-USDT',
        'BONK-USDT',
        'TRUMP-USDT',
        'WLFI-USDT',
        'INJ-USDT',
        'SHIB-USDT'
    ],

    DELAYS: {
        ALERT_COOLDOWN_MS: 5,
        STATUS_REPORT_INTERVAL_MS: 5000,
        SYMBOL_BOOTSTRAP_DELAY_MS: 100
    },

    THRESHOLDS: {
        MIN_PROFIT_PERCENT: 0.000000001,
        MIN_PROFIT_AMOUNT: 0.001,
        CACHE_VALIDITY_MS: 10
    },

    TELEGRAM: {
        CHAT_ID: process.env.TELEGRAM_CHAT_ID,
        BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
        ENABLE_ALERTS: false
    },

    SIZING: {
        PROFIT_CURVE: {
            P_MIN: 0.002,
            P_MAX: 0.04,
            F_MIN: 0.2,
            F_MAX: 1,
            K_CURVE: -0.2109161074
        },
        VOLUME: {
            Q_REF: 2000,
            BETA: 0.5,
            F_VOL_MIN: 0.1,
            F_VOL_MAX: 1
        },
        POOL: {
            POOL_KEEP: 0.1,
            REFRESH_INTERVAL_MS: 60000
        },
        CAPS: {
            CAP_TRADE: 250
        },
        SANITY: {
            MIN_QTY_USDT: 20
        }
    },

    EXCHANGES: {
        BINANCE: {
            ADAPTER: 'binance',
            WEBSOCKET_URL: 'wss://stream.binance.com:9443/ws/',
            REST_URL: 'https://api.binance.com'
        },
        OKX: {
            ADAPTER: 'okx',
            WEBSOCKET_URL: 'wss://ws.okx.com:8443/ws/v5/public',
            REST_URL: 'https://www.okx.com'
        },
        FAMEEX: {
            ADAPTER: 'fameex',
            ENABLED: false
        },
        XT: {
            ADAPTER: 'xt',
            ENABLED: false
        }
    },

    FEES: {
        BINANCE: 0.001,
        OKX: 0.0008,
        FAMEEX: 0,
        XT: 0
    },

    LOGGING: {
        ENABLE_CONSOLE: true,
        ENABLE_FILE: false,
        LOG_LEVEL: 'warn',
        ENABLE_OUTPUT: true
    }
}