const fs = require('fs')
const path = require('path')
const config = require('./config')

class OutputManager {
    constructor() {
        this.outputDir = 'output'
        this.csvFile = path.join(this.outputDir, `arbitrage-${new Date().toISOString().split('T')[0]}.csv`)
        
        // Créer le dossier output s'il n'existe pas
        if (!fs.existsSync(this.outputDir)) {
            fs.mkdirSync(this.outputDir, { recursive: true })
        }
        
        // Initialiser le fichier CSV avec les en-têtes
        this.initializeCSV()
    }

    // Initialiser le fichier CSV avec les en-têtes
    initializeCSV() {
        if (!config.LOGGING.ENABLE_OUTPUT) return

        const headers = [
            'Timestamp',
            'Symbol',
            'Direction',
            'Spread',
            'Volume',
            'Profit_USDT',
            'Mise_USDT',
            'Pourcentage'
        ].join(',')

        // Écrire les en-têtes seulement si le fichier n'existe pas
        if (!fs.existsSync(this.csvFile)) {
            try {
                fs.writeFileSync(this.csvFile, headers + '\n')
            } catch (error) {
                console.error('Erreur création fichier CSV:', error.message)
            }
        }
    }

    // Ajouter une opportunité au fichier CSV
    addOpportunity(symbol, opportunities) {
        if (!config.LOGGING.ENABLE_OUTPUT || !opportunities || opportunities.length === 0) return

        const timestamp = new Date().toISOString()
        
        opportunities.forEach(opp => {
            const csvLine = [
                timestamp,
                symbol,
                opp.direction,
                opp.spread.toFixed(10),
                opp.volume.toFixed(6),
                opp.profit.toFixed(6),
                opp.stake.toFixed(4),
                opp.percentage
            ].join(',')

            try {
                fs.appendFileSync(this.csvFile, csvLine + '\n')
            } catch (error) {
                console.error('Erreur écriture CSV:', error.message)
            }
        })
    }

    // Obtenir le chemin du fichier CSV
    getCSVFilePath() {
        return this.csvFile
    }

    // Nettoyer les anciens fichiers (garder 30 jours)
    cleanOldFiles() {
        if (!config.LOGGING.ENABLE_OUTPUT) return

        try {
            const files = fs.readdirSync(this.outputDir)
            const now = new Date()
            const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)

            files.forEach(file => {
                const filePath = path.join(this.outputDir, file)
                const stats = fs.statSync(filePath)
                
                if (stats.mtime < thirtyDaysAgo) {
                    fs.unlinkSync(filePath)
                    console.log(`🗑️ Fichier output supprimé: ${file}`)
                }
            })
        } catch (error) {
            console.error(`Erreur nettoyage output: ${error.message}`)
        }
    }

    // Obtenir les statistiques du fichier CSV
    getStats() {
        if (!fs.existsSync(this.csvFile)) {
            return { lines: 0, size: 0 }
        }

        try {
            const content = fs.readFileSync(this.csvFile, 'utf8')
            const lines = content.split('\n').filter(line => line.trim()).length - 1 // -1 pour l'en-tête
            const stats = fs.statSync(this.csvFile)
            
            return {
                lines: lines,
                size: stats.size,
                filePath: this.csvFile
            }
        } catch (error) {
            console.error('Erreur lecture stats CSV:', error.message)
            return { lines: 0, size: 0 }
        }
    }
}

// Créer une instance singleton
const outputManager = new OutputManager()

// Nettoyer les anciens fichiers au démarrage
outputManager.cleanOldFiles()

module.exports = outputManager 