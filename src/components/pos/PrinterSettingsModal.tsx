import { useEffect, useState } from 'react'
import {
  X,
  Printer,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Monitor,
  ChefHat,
  Smartphone,
  Layers,
  Zap,
} from 'lucide-react'
import printService, {
  PrinterRoutingConfig,
  StationPrintRole,
  getPrinterConfig,
  savePrinterConfig,
} from '@/services/printService'
import { buildTicketHTML, buildKitchenTicketHTML } from '@/utils/ticketTemplates'
import { getTenantSettings } from '@/config/tenantConfig'

interface PrinterSettingsModalProps {
  isOpen: boolean
  onClose: () => void
  onSaved: (config: PrinterRoutingConfig) => void
}

const ROLE_OPTIONS: Array<{
  id: StationPrintRole
  title: string
  subtitle: string
  icon: typeof Printer
}> = [
  {
    id: 'all',
    title: 'Caja Todo-en-Uno (80mm + 57mm)',
    subtitle: 'Imprime Tickets de Venta (80mm) y Comandas (57mm) desde esta PC (ideal con Puente Silencioso).',
    icon: Layers,
  },
  {
    id: 'receipts_only',
    title: 'Solo Ventas / Cobros (80mm)',
    subtitle: 'Imprime únicamente Tickets de Cobro 80mm aquí; las comandas se envían a Cocina 57mm.',
    icon: Printer,
  },
  {
    id: 'kitchen_only',
    title: 'Solo Comandas Cocina (57mm)',
    subtitle: 'Auto-imprime únicamente Comandas 57mm aquí; los cobros se envían a Caja 80mm.',
    icon: ChefHat,
  },
  {
    id: 'remote',
    title: 'iPad / Móvil (Sin ventanas)',
    subtitle: 'No abre diálogos en este dispositivo; manda Ventas a Caja (80mm) y Comandas a Cocina (57mm).',
    icon: Smartphone,
  },
]

export default function PrinterSettingsModal({
  isOpen,
  onClose,
  onSaved,
}: PrinterSettingsModalProps) {
  const tenant = getTenantSettings()
  const [config, setConfig] = useState<PrinterRoutingConfig>(() => getPrinterConfig())
  const [bridgeOnline, setBridgeOnline] = useState<boolean | null>(null)
  const [detectedPrinters, setDetectedPrinters] = useState<string[]>([])
  const [checkingBridge, setCheckingBridge] = useState(false)
  const [testingKind, setTestingKind] = useState<'receipt' | 'kitchen' | null>(null)

  const checkBridge = async (urlOverride?: string) => {
    setCheckingBridge(true)
    const res = await printService.inspectLocalBridge(urlOverride || config.bridgeUrl)
    setBridgeOnline(res.online)
    setDetectedPrinters(res.printers)
    setCheckingBridge(false)
  }

  useEffect(() => {
    if (isOpen) {
      setConfig(getPrinterConfig())
      checkBridge()
    }
  }, [isOpen])

  if (!isOpen) return null

  const handleSave = () => {
    const saved = savePrinterConfig(config)
    onSaved(saved)
    onClose()
  }

  const handleTestPrint = async (kind: 'receipt' | 'kitchen') => {
    setTestingKind(kind)
    try {
      savePrinterConfig(config)
      if (kind === 'receipt') {
        const html = buildTicketHTML({
          title: 'PRUEBA TICKET 80MM',
          ticketFolio: 'TEST-80',
          locationLabel: '🏪 Caja / Mostrador',
          cashierName: 'Prueba Sistema',
          items: [
            { quantity: 2, productName: 'Quesadilla de Chicharrón', unitPrice: 45 },
            { quantity: 1, productName: 'Agua de Horchata 500ml', unitPrice: 30 },
          ],
          subtotal: 120,
          discountAmount: 6,
          discountType: 'FRIENDS_AND_FAMILY',
          discountName: 'Friends & Family (5%)',
          finalTotal: 114,
          paymentMethod: 'cash',
          cashReceived: 150,
          changeAmount: 36,
          tenant,
          width: config.receiptWidth,
        })
        await printService.printReceipt(html, {
          title: 'Prueba Venta 80mm',
          width: config.receiptWidth,
          printerName: config.receiptPrinterName || undefined,
        })
      } else {
        const html = buildKitchenTicketHTML({
          orderId: 'TEST57',
          locationLabel: 'Mesa 12',
          waiterName: 'Prueba Cocina',
          notes: 'Prueba de impresora 57/58mm',
          items: [
            { quantity: 2, productName: 'Sope de Tinga', notes: 'Sin cebolla' },
            { quantity: 1, productName: 'Gordita de Chicharrón' },
          ],
          tenant,
        })
        await printService.printKitchenTicket(html, {
          title: 'Prueba Comanda 57mm',
          width: 58,
          printerName: config.kitchenPrinterName || undefined,
        })
      }
    } catch (err: any) {
      alert(`Error al imprimir prueba: ${err?.message || err}`)
    } finally {
      setTestingKind(null)
    }
  }

  return (
    <div className="fixed inset-0 z-[75] bg-slate-950/85 backdrop-blur-md flex items-center justify-center p-3 sm:p-4">
      <div className="bg-slate-900 border border-slate-700 rounded-3xl max-w-2xl w-full max-h-[92vh] flex flex-col overflow-hidden shadow-2xl text-slate-100">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
          <div>
            <h2 className="text-lg font-black text-white flex items-center gap-2">
              <Printer size={18} className="text-emerald-400" />
              <span>Configuración de Impresoras (80mm Ventas · 57mm Comandas)</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Separa las impresoras para que nunca se confundan y habilita impresión directa sin ventanas.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white"
          >
            <X size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {/* 1. Rol de estación */}
          <div className="space-y-2">
            <label className="block font-black text-slate-300 uppercase tracking-wider text-[11px]">
              1. ¿Qué imprime este dispositivo?
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {ROLE_OPTIONS.map(opt => {
                const Icon = opt.icon
                const active = config.stationRole === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setConfig(prev => ({ ...prev, stationRole: opt.id }))}
                    className={`p-3 rounded-2xl border text-left transition-all flex items-start gap-2.5 ${
                      active
                        ? 'bg-emerald-950/60 border-emerald-500 text-white shadow-lg'
                        : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <Icon size={18} className={active ? 'text-emerald-400 shrink-0 mt-0.5' : 'text-slate-400 shrink-0 mt-0.5'} />
                    <div>
                      <p className="font-black text-xs">{opt.title}</p>
                      <p className="text-[11px] text-slate-400 mt-0.5 leading-snug">{opt.subtitle}</p>
                    </div>
                  </button>
                )
              })}
            </div>
          </div>

          {/* 2. Ancho de Ticket de Cobro */}
          <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-black text-white">Formato de Tickets de Venta / Cobro</p>
              <p className="text-[11px] text-slate-400">
                Las comandas de cocina siempre salen en 57/58mm; los cobros usan 80mm por defecto.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {([80, 58] as const).map(w => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setConfig(prev => ({ ...prev, receiptWidth: w }))}
                  className={`px-3 py-1.5 rounded-xl font-black border ${
                    config.receiptWidth === w
                      ? 'bg-amber-500 text-slate-950 border-amber-400'
                      : 'bg-slate-900 text-slate-300 border-slate-700'
                  }`}
                >
                  {w}mm {w === 80 ? '(Recomendado)' : ''}
                </button>
              ))}
            </div>
          </div>

          {/* 3. Puente de Impresión Silenciosa Dual (Sin diálogos) */}
          <div className="bg-slate-950 border border-teal-500/30 rounded-2xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Zap size={16} className="text-amber-400" />
                <div>
                  <p className="font-black text-white text-sm">
                    Impresión Silenciosa Dual (Sin Ventana de Selección)
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Envía Ventas directo a tu impresora 80mm y Comandas directo a tu impresora 57mm usando el puente local.
                  </p>
                </div>
              </div>

              <label className="inline-flex items-center gap-2 cursor-pointer select-none bg-slate-900 px-3 py-1.5 rounded-xl border border-slate-700">
                <input
                  type="checkbox"
                  checked={config.useSilentBridge}
                  onChange={e => setConfig(prev => ({ ...prev, useSilentBridge: e.target.checked }))}
                  className="rounded w-4 h-4 accent-emerald-500"
                />
                <span className="font-black text-emerald-300">Activar Puente</span>
              </label>
            </div>

            {/* Estado del bridge */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900/90 p-2.5 rounded-xl border border-slate-800">
              <div className="flex items-center gap-2">
                {bridgeOnline ? (
                  <>
                    <CheckCircle2 size={15} className="text-emerald-400" />
                    <span className="text-emerald-300 font-bold">
                      Puente local conectado ({detectedPrinters.length} impresora(s) detectadas)
                    </span>
                  </>
                ) : (
                  <>
                    <AlertTriangle size={15} className="text-amber-400" />
                    <span className="text-amber-200">
                      Puente local no detectado en {config.bridgeUrl} (si usas Chrome <code>--kiosk-printing</code> no lo necesitas).
                    </span>
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => checkBridge()}
                disabled={checkingBridge}
                className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-teal-300 font-bold flex items-center gap-1"
              >
                <RefreshCw size={12} className={checkingBridge ? 'animate-spin' : ''} />
                <span>Detectar Impresoras</span>
              </button>
            </div>

            {/* Selectores de Impresora 80mm vs 57mm */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block font-bold text-amber-300">
                  🧾 Impresora VENTAS (80mm)
                </label>
                {detectedPrinters.length > 0 ? (
                  <select
                    value={config.receiptPrinterName}
                    onChange={e => setConfig(prev => ({ ...prev, receiptPrinterName: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white font-semibold"
                  >
                    <option value="">(Predeterminada del sistema)</option>
                    {detectedPrinters.map(name => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={config.receiptPrinterName}
                    onChange={e => setConfig(prev => ({ ...prev, receiptPrinterName: e.target.value }))}
                    placeholder="Ej. POS-80 o EPSON TM-T20"
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                  />
                )}
                <button
                  type="button"
                  onClick={() => handleTestPrint('receipt')}
                  disabled={testingKind !== null}
                  className="w-full py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 font-bold"
                >
                  {testingKind === 'receipt' ? 'Imprimiendo prueba...' : '🖨️ Probar Ticket Ventas 80mm'}
                </button>
              </div>

              <div className="space-y-1.5">
                <label className="block font-bold text-teal-300">
                  🍳 Impresora COMANDAS (57/58mm)
                </label>
                {detectedPrinters.length > 0 ? (
                  <select
                    value={config.kitchenPrinterName}
                    onChange={e => setConfig(prev => ({ ...prev, kitchenPrinterName: e.target.value }))}
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white font-semibold"
                  >
                    <option value="">(Predeterminada del sistema)</option>
                    {detectedPrinters.map(name => (
                      <option key={name} value={name}>{name}</option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={config.kitchenPrinterName}
                    onChange={e => setConfig(prev => ({ ...prev, kitchenPrinterName: e.target.value }))}
                    placeholder="Ej. POS-58 o XP-58"
                    className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white"
                  />
                )}
                <button
                  type="button"
                  onClick={() => handleTestPrint('kitchen')}
                  disabled={testingKind !== null}
                  className="w-full py-1.5 rounded-lg bg-teal-500/15 hover:bg-teal-500/25 border border-teal-500/40 text-teal-300 font-bold"
                >
                  {testingKind === 'kitchen' ? 'Imprimiendo prueba...' : '🍳 Probar Comanda 57mm'}
                </button>
              </div>
            </div>

            {/* Nota rápida de Chrome --kiosk-printing */}
            <div className="p-3 bg-slate-900/70 border border-slate-800 rounded-xl text-[11px] text-slate-300 space-y-1">
              <p className="font-bold text-white flex items-center gap-1.5">
                <Monitor size={13} className="text-teal-400" />
                ¿Por qué salía la ventana de impresora en Chrome/Edge?
              </p>
              <p className="text-slate-400 leading-relaxed">
                Los navegadores bloquean la impresión silenciosa a menos que abras Chrome/Edge con el parámetro{' '}
                <code className="text-amber-300 bg-slate-950 px-1 py-0.5 rounded">--kiosk-printing</code> o ejecutes el puente local{' '}
                <code className="text-teal-300 bg-slate-950 px-1 py-0.5 rounded">scripts/iniciar-impresoras-windows.bat</code> (incluido en el proyecto).
                Con el puente local activo, una sola ventana imprime Ventas en 80mm y Comandas en 57mm sin preguntar nada.
              </p>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-4 bg-slate-950 border-t border-slate-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleSave}
            className="px-5 py-2 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 text-slate-950 font-black text-xs shadow-lg"
          >
            Guardar Configuración
          </button>
        </div>
      </div>
    </div>
  )
}
