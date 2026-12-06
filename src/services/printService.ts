import logger from '@/utils/logger'

/**
 * PrintService: Maneja impresión web, puente silencioso dual (80mm Ventas + 57/58mm Comandas)
 * y nativo (Capacitor Android USB).
 */

export type PrintJobType = 'receipt' | 'kitchen' | 'generic'
export type StationPrintRole = 'all' | 'receipts_only' | 'kitchen_only' | 'remote'

export interface PrinterRoutingConfig {
  stationRole: StationPrintRole
  receiptWidth: 80 | 58
  kitchenWidth: 58
  useSilentBridge: boolean
  bridgeUrl: string
  receiptPrinterName: string
  kitchenPrinterName: string
}

export interface PrintOptions {
  title?: string
  silent?: boolean
  width?: number // 80mm (ventas) o 58mm (comandas 57/58mm)
  jobType?: PrintJobType
  printerName?: string
}

const PRINTER_CONFIG_STORAGE_KEY = 'reisbloc_printer_config'
const LEGACY_PHYSICAL_PRINTER_KEY = 'reisbloc_has_physical_printer'
export const DEFAULT_BRIDGE_URL = 'http://127.0.0.1:1919'

function detectMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false
  return (
    /iPad|iPhone|iPod|Android/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  )
}

export function getPrinterConfig(): PrinterRoutingConfig {
  const defaultRole: StationPrintRole = detectMobileDevice() ? 'remote' : 'all'
  const defaults: PrinterRoutingConfig = {
    stationRole: defaultRole,
    receiptWidth: 80,
    kitchenWidth: 58,
    useSilentBridge: false,
    bridgeUrl: DEFAULT_BRIDGE_URL,
    receiptPrinterName: '',
    kitchenPrinterName: '',
  }

  if (typeof window === 'undefined') return defaults

  try {
    const raw = localStorage.getItem(PRINTER_CONFIG_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw)
      return {
        ...defaults,
        ...parsed,
        receiptWidth: parsed?.receiptWidth === 58 ? 58 : 80,
        kitchenWidth: 58,
        bridgeUrl: (parsed?.bridgeUrl || DEFAULT_BRIDGE_URL).replace(/\/+$/, ''),
      }
    }

    const legacyPhysical = localStorage.getItem(LEGACY_PHYSICAL_PRINTER_KEY)
    if (legacyPhysical !== null) {
      defaults.stationRole = legacyPhysical === 'true' ? 'all' : 'remote'
    }
  } catch {
    // Usar defaults si localStorage falla
  }

  return defaults
}

export function savePrinterConfig(next: Partial<PrinterRoutingConfig>): PrinterRoutingConfig {
  const merged: PrinterRoutingConfig = {
    ...getPrinterConfig(),
    ...next,
    receiptWidth: next.receiptWidth === 58 ? 58 : (next.receiptWidth === 80 ? 80 : getPrinterConfig().receiptWidth),
    kitchenWidth: 58,
  }
  merged.bridgeUrl = (merged.bridgeUrl || DEFAULT_BRIDGE_URL).replace(/\/+$/, '')

  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(PRINTER_CONFIG_STORAGE_KEY, JSON.stringify(merged))
      localStorage.setItem(
        LEGACY_PHYSICAL_PRINTER_KEY,
        String(merged.stationRole !== 'remote')
      )
    } catch {
      // Ignorar errores de almacenamiento
    }
  }
  return merged
}

class PrintService {
  /**
   * Verifica si el puente local de impresión silenciosa está activo y lista impresoras del sistema.
   */
  async inspectLocalBridge(bridgeUrl?: string): Promise<{
    online: boolean
    platform?: string
    printers: string[]
    error?: string
  }> {
    const url = (bridgeUrl || getPrinterConfig().bridgeUrl || DEFAULT_BRIDGE_URL).replace(/\/+$/, '')
    try {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 2500)
      const res = await fetch(`${url}/printers`, {
        method: 'GET',
        signal: controller.signal,
      })
      clearTimeout(timeout)
      if (!res.ok) {
        return { online: false, printers: [], error: `HTTP ${res.status}` }
      }
      const data = await res.json()
      return {
        online: true,
        platform: data.platform,
        printers: Array.isArray(data.printers) ? data.printers : [],
      }
    } catch (err: any) {
      return {
        online: false,
        printers: [],
        error: err?.message || 'Puente local no detectado',
      }
    }
  }

  private wrapDocumentHTML(htmlContent: string, title: string, width: number): string {
    const is80 = width >= 70
    const printableMm = is80 ? 74 : 50
    return `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8">
        <title>${title}</title>
        <style>
          * {
            margin: 0;
            padding: 0;
            box-sizing: border-box !important;
            color: #000000 !important;
            -webkit-font-smoothing: none !important;
            text-rendering: geometricPrecision !important;
          }
          html, body {
            font-family: 'Arial Black', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
            font-weight: 800;
            font-size: ${is80 ? '12.5px' : '11px'};
            width: ${width}mm;
            max-width: ${printableMm}mm;
            margin: 0 auto;
            padding: 1.5mm;
            color: #000000 !important;
            background: #ffffff !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
          }
          @media print {
            html, body {
              width: ${width}mm;
              max-width: ${printableMm}mm;
              margin: 0 auto;
              padding: 0;
              color: #000000 !important;
              background: #ffffff !important;
            }
            @page {
              size: ${width}mm auto;
              margin: 0mm;
            }
          }
        </style>
      </head>
      <body>
        ${htmlContent}
      </body>
      </html>
    `
  }

  private async tryPrintViaBridge(
    htmlContent: string,
    options: PrintOptions
  ): Promise<boolean> {
    const config = getPrinterConfig()
    if (!config.useSilentBridge) return false

    const jobType: PrintJobType = options.jobType || 'generic'
    const width = options.width || (jobType === 'kitchen' ? config.kitchenWidth : config.receiptWidth)
    const targetPrinter =
      options.printerName ||
      (jobType === 'kitchen'
        ? config.kitchenPrinterName
        : jobType === 'receipt'
        ? config.receiptPrinterName
        : config.receiptPrinterName)

    const fullHtml = this.wrapDocumentHTML(htmlContent, options.title || 'Ticket', width)

    try {
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 5000)
      const res = await fetch(`${config.bridgeUrl}/print`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          html: fullHtml,
          width,
          jobType,
          printerName: targetPrinter || undefined,
          title: options.title || 'Ticket',
        }),
        signal: controller.signal,
      })
      clearTimeout(timeout)

      if (!res.ok) {
        const errData = await res.json().catch(() => ({}))
        throw new Error(errData?.error || `Bridge HTTP ${res.status}`)
      }

      logger.info('print', `✅ Impresión silenciosa vía Bridge (${jobType} · ${width}mm · ${targetPrinter || 'default'})`)
      return true
    } catch (err) {
      logger.warn('print', 'Puente local no disponible, usando impresión de navegador como respaldo:', err as any)
      return false
    }
  }

  /**
   * Imprimir desde HTML (web / bridge silencioso / iOS Safari / escritorio)
   */
  async printHTML(
    htmlContent: string,
    options: PrintOptions = {}
  ): Promise<void> {
    try {
      const config = getPrinterConfig()
      const jobType = options.jobType || 'generic'
      const width = options.width ?? (jobType === 'kitchen' ? config.kitchenWidth : config.receiptWidth)
      const title = options.title || 'Ticket'

      // 0. Si el Puente Silencioso Local está activado, imprimir directo a la impresora asignada sin abrir ventanas
      const printedByBridge = await this.tryPrintViaBridge(htmlContent, {
        ...options,
        width,
        jobType,
        title,
      })
      if (printedByBridge) return

      // 1. Preparar contenedor aislado #thermal-print-area en el DOM principal (iOS Safari)
      let printContainer = document.getElementById('thermal-print-area')
      if (!printContainer) {
        printContainer = document.createElement('div')
        printContainer.id = 'thermal-print-area'
        document.body.appendChild(printContainer)
      }
      printContainer.setAttribute('data-print-width', String(width))
      printContainer.innerHTML = htmlContent

      const isIOS =
        /iPad|iPhone|iPod/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

      if (isIOS) {
        logger.info('print', 'Imprimiendo en iOS Safari con aislamiento térmico', { title, width })
        window.print()
        setTimeout(() => {
          if (printContainer) {
            printContainer.innerHTML = ''
            printContainer.removeAttribute('data-print-width')
          }
        }, 1500)
        return
      }

      // 2. Navegadores de escritorio (Chrome/Edge con --kiosk-printing imprime directo sin diálogo)
      const iframe = document.createElement('iframe')
      iframe.style.position = 'fixed'
      iframe.style.top = '-9999px'
      iframe.style.left = '-9999px'
      iframe.style.width = `${width}mm`
      iframe.style.height = '100px'
      iframe.style.opacity = '0.01'
      iframe.style.pointerEvents = 'none'
      iframe.style.border = 'none'
      document.body.appendChild(iframe)

      const doc = iframe.contentDocument || iframe.contentWindow?.document
      if (!doc) throw new Error('No se pudo acceder al documento del iframe')

      const printHTML = this.wrapDocumentHTML(htmlContent, title, width)

      doc.open()
      doc.write(printHTML)
      doc.close()

      setTimeout(() => {
        try {
          iframe.contentWindow?.focus()
          iframe.contentWindow?.print()
        } catch (printErr) {
          logger.warn('print', 'Fallback a impresión directa', printErr as any)
          window.print()
        } finally {
          setTimeout(() => {
            if (document.body.contains(iframe)) {
              document.body.removeChild(iframe)
            }
            if (printContainer) {
              printContainer.innerHTML = ''
              printContainer.removeAttribute('data-print-width')
            }
          }, 1500)
        }
      }, 300)

      logger.info('print', 'Impresión iniciada (web)', { title, width, jobType })
    } catch (error) {
      logger.error('print', 'Error en impresión web', error as any)
      throw error
    }
  }

  /**
   * Imprimir a impresora térmica USB (Android vía Capacitor)
   */
  async printToUSBThermal(
    htmlContent: string,
    options: PrintOptions = {}
  ): Promise<void> {
    try {
      if (typeof (window as any).CapacitorUSBPrinter === 'undefined') {
        logger.warn('print', 'Plugin USB no disponible, usando web print', {})
        return this.printHTML(htmlContent, options)
      }

      const plugin = (window as any).CapacitorUSBPrinter
      const { title = 'Ticket', width = 80 } = options

      const result = await plugin.print({
        content: htmlContent,
        title,
        width,
        encoding: 'UTF-8',
      })

      logger.info('print', 'Impresión a térmica completada', result)
    } catch (error) {
      logger.error('print', 'Error en impresión térmica', error as any)
      return this.printHTML(htmlContent, options)
    }
  }

  /**
   * Imprimir comprobante de venta / cobro (por defecto 80mm)
   */
  async printReceipt(
    receiptHTML: string,
    options: PrintOptions = {}
  ): Promise<void> {
    const config = getPrinterConfig()
    const width = options.width ?? config.receiptWidth ?? 80
    logger.info('print', `Preparando impresión de ticket de venta (${width}mm)`, {})
    return this.printHTML(receiptHTML, {
      title: 'Ticket de Venta',
      ...options,
      width,
      jobType: 'receipt',
    })
  }

  /**
   * Imprimir comanda de cocina/bar (estrictamente 57/58mm)
   */
  async printKitchenTicket(
    ticketHTML: string,
    options: PrintOptions = {}
  ): Promise<void> {
    const config = getPrinterConfig()
    const width = options.width ?? config.kitchenWidth ?? 58
    logger.info('print', `Preparando impresión de comanda (${width}mm)`, {})
    return this.printHTML(ticketHTML, {
      title: 'Comanda',
      ...options,
      width,
      jobType: 'kitchen',
    })
  }

  isNative(): boolean {
    return typeof (window as any).Capacitor !== 'undefined'
  }

  async checkUSBPrinterAvailable(): Promise<boolean> {
    try {
      if (!this.isNative()) return false
      const plugin = (window as any).CapacitorUSBPrinter
      if (!plugin) return false
      const result = await plugin.checkPrinter()
      return result.available || false
    } catch (error) {
      logger.warn('print', 'Error verificando impresora USB', error as any)
      return false
    }
  }
}

export default new PrintService()
