const fs = require('fs')
const path = require('path')
const config = require('./config')

class Logger {
    constructor() {
        this.logDir = 'logs'
        this.logFile = path.join(this.logDir, `poolpe-${new Date().toISOString().split('T')[0]}.log`)
        
        // Créer le dossier logs s'il n'existe pas
        if (!fs.existsSync(this.logDir)) {
            fs.mkdirSync(this.logDir, { recursive: true })
        }
    }

    // Fonction pour écrire dans le fichier de log
    writeToFile(level, message) {
        if (!config.LOGGING.ENABLE_FILE) return

        const timestamp = new Date().toISOString()
        const logEntry = `[${timestamp}] [${level.toUpperCase()}] ${message}\n`
        
        try {
            fs.appendFileSync(this.logFile, logEntry)
        } catch (error) {
            console.error('Erreur écriture log fichier:', error.message)
        }
    }

    // Fonction pour afficher dans la console
    writeToConsole(level, message) {
        if (!config.LOGGING.ENABLE_CONSOLE) return

        const timestamp = new Date().toISOString()
        const logEntry = `[${timestamp}] [${level.toUpperCase()}] ${message}`
        
        switch (level) {
            case 'error':
                console.error(logEntry)
                break
            case 'warn':
                console.warn(logEntry)
                break
            default:
                console.log(logEntry)
        }
    }

    // Fonction principale de logging
    log(level, message) {
        // Vérifier le niveau de log configuré
        const levels = ['debug', 'info', 'warn', 'error']
        const configLevel = levels.indexOf(config.LOGGING.LOG_LEVEL)
        const currentLevel = levels.indexOf(level)
        
        if (currentLevel >= configLevel) {
            this.writeToConsole(level, message)
            this.writeToFile(level, message)
        }
    }

    // Méthodes de convenance
    debug(message) {
        this.log('debug', message)
    }

    info(message) {
        this.log('info', message)
    }

    warn(message) {
        this.log('warn', message)
    }

    error(message) {
        this.log('error', message)
    }

    // Fonction pour logger les opportunités d'arbitrage
    logOpportunity(symbol, opportunities) {
        if (!opportunities || opportunities.length === 0) return

        const message = `🎯 [${symbol}] Opportunités détectées: ${opportunities.length}`
        this.info(message)
        
        opportunities.forEach(opportunity => {
            const spread = Number.isFinite(opportunity.spread) ? opportunity.spread.toFixed(10) : '0.0000000000'
            const percentage = opportunity.percentage ?? '0.000000'
            const oppMessage = `  ${opportunity.direction}: ${spread} (${percentage}%)`

            this.info(oppMessage)
        })
    }

    // Fonction pour logger les données WebSocket
    logWebSocketData(exchange, symbol, data) {
        const message = `📊 ${exchange} [${symbol}]: ${data.achat.price} / ${data.vente.price}`
        this.debug(message)
    }

    // Fonction pour logger les erreurs
    logError(context, error) {
        const message = `❌ Erreur ${context}: ${error.message || error}`
        this.error(message)
    }

    // Fonction pour logger les succès
    logSuccess(context, details = '') {
        const message = `✅ ${context}${details ? ' - ' + details : ''}`
        this.info(message)
    }

    // Fonction pour logger les avertissements
    logWarning(context, details = '') {
        const message = `⚠️ ${context}${details ? ' - ' + details : ''}`
        this.warn(message)
    }

    // Fonction pour obtenir le chemin du fichier de log
    getLogFilePath() {
        return this.logFile
    }

    // Fonction pour nettoyer les anciens logs (garder 7 jours)
    cleanOldLogs() {
        if (!config.LOGGING.ENABLE_FILE) return

        try {
            const files = fs.readdirSync(this.logDir)
            const now = new Date()
            const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000)

            files.forEach(file => {
                const filePath = path.join(this.logDir, file)
                const stats = fs.statSync(filePath)
                
                if (stats.mtime < sevenDaysAgo) {
                    fs.unlinkSync(filePath)
                    this.info(`🗑️ Fichier log supprimé: ${file}`)
                }
            })
        } catch (error) {
            this.error(`Erreur nettoyage logs: ${error.message}`)
        }
    }
}

// Créer une instance singleton
const logger = new Logger()

// Nettoyer les anciens logs au démarrage
logger.cleanOldLogs()

module.exports = logger 