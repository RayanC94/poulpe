const axios = require('axios')
const { URLSearchParams } = require('url')

const config = require('./config')
const logger = require('./logger')

const MIN_REQUEST_INTERVAL_MS = 100
const TELEGRAM_API_BASE_URL = 'https://api.telegram.org'

let lastRequestTime = 0

const getUpdates = async () => request('getUpdates')

const getGroups = async () => {
    try {
        const updates = await getUpdates()
        const groups = []

        for (const update of updates?.result ?? []) {
            const chat = update?.message?.chat

            if (!chat) {
                continue
            }

            if (chat.type !== 'group' && chat.type !== 'supergroup') {
                continue
            }

            if (groups.some((existing) => existing.id === chat.id)) {
                continue
            }

            groups.push({
                id: chat.id,
                title: chat.title,
                type: chat.type,
                username: chat.username || null
            })
        }

        return groups
    } catch (error) {
        logger.logError('récupération groupes Telegram', error)
        return []
    }
}

const sendText = async (chatId, text) => {
    if (!text) {
        return { ok: false, error: 'empty-message' }
    }

    return request('sendMessage', {
        chat_id: chatId,
        text
    })
}

async function request(endpoint, params = {}) {
    const token = config.TELEGRAM.BOT_TOKEN

    if (!token) {
        logger.warn('Token Telegram manquant - requête ignorée')
        return { ok: false, error: 'missing-token' }
    }

    await enforceRateLimit()

    const url = `${TELEGRAM_API_BASE_URL}/bot${token}/${endpoint}`

    try {
        lastRequestTime = Date.now()
        const response = await axios.get(url, {
            params,
            paramsSerializer: (parameters) => new URLSearchParams(parameters).toString()
        })

        return response.data
    } catch (error) {
        const errorPayload = error.response?.data || error.message

        if (error.response?.status === 429) {
            const retryAfter = error.response?.data?.parameters?.retry_after || 30
            logger.warn(`Limite Telegram atteinte, pause de ${retryAfter} secondes`)
            await delay(retryAfter * 1000)
            return request(endpoint, params)
        }

        logger.logError('requête Telegram', errorPayload)
        return { ok: false, error: errorPayload }
    }
}

async function enforceRateLimit() {
    const now = Date.now()
    const elapsed = now - lastRequestTime

    if (elapsed < MIN_REQUEST_INTERVAL_MS) {
        await delay(MIN_REQUEST_INTERVAL_MS - elapsed)
    }
}

function delay(duration) {
    if (!duration || duration <= 0) {
        return Promise.resolve()
    }

    return new Promise((resolve) => setTimeout(resolve, duration))
}

module.exports = {
    sendText,
    getGroups,
    getUpdates
}
