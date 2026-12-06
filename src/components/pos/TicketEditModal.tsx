import { useMemo, useState } from 'react'
import {
  X,
  Plus,
  Minus,
  Trash2,
  Search,
  Printer,
  Save,
  AlertTriangle,
  Ban,
  Loader2,
  Package,
  ArrowRight,
  ShieldCheck,
} from 'lucide-react'
import { Product } from '@/types/index'
import { useAppStore } from '@/store/appStore'
import supabaseService, {
  EditableFnbSaleRecord,
  FnbTicketItem,
  normalizePaymentBucket,
} from '@/services/supabaseService'
import printService, { getPrinterConfig } from '@/services/printService'
import terminalSyncService from '@/services/terminalSyncService'
import { buildTicketHTML } from '@/utils/ticketTemplates'
import {
  getTenantSettings,
  getTableDisplayName,
  FRIENDS_AND_FAMILY_DISCOUNT_PERCENT,
  calculateFriendsAndFamilyDiscount,
} from '@/config/tenantConfig'
import { formatBusinessDateTime } from '@/utils/timezone'

interface EditableLineItem extends FnbTicketItem {
  key: string
}

interface TicketEditModalProps {
  sale: EditableFnbSaleRecord
  products: Product[]
  hasPhysicalPrinter?: boolean
  stationId?: string
  onClose: () => void
  onSaved: (payload: {
    action: 'amended' | 'voided'
    saleId: string
    revision?: number
    newTotal?: number
    updatedSale?: EditableFnbSaleRecord
    ticketHtml?: string
  }) => void
}

const QUICK_REASONS = [
  'Error en platillo o cantidad',
  'Cambio de método de pago',
  'Aplicar/ajustar descuento F&F (5%)',
  'Agregó bebida o extra después de imprimir',
  'Corrección de notas / dirección',
]

function detectPhysicalPrinterDefault(): boolean {
  if (typeof window === 'undefined') return true
  const saved = localStorage.getItem('reisbloc_has_physical_printer')
  if (saved !== null) return saved === 'true'
  const isMobile =
    /iPad|iPhone|iPod|Android/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  return !isMobile
}

export default function TicketEditModal({
  sale,
  products,
  hasPhysicalPrinter,
  stationId,
  onClose,
  onSaved,
}: TicketEditModalProps) {
  const { currentUser } = useAppStore()
  const tenant = getTenantSettings()
  const authorized = currentUser?.role === 'admin' || currentUser?.role === 'capitan'

  const initialItems: EditableLineItem[] = useMemo(() => {
    const raw = sale.items || []
    if (raw.length > 0) {
      return raw.map((it, idx) => ({
        key: `${it.id || it.productId || 'line'}-${idx}`,
        id: it.id,
        productId: it.productId || null,
        productName: it.productName || 'Platillo / Consumo',
        category: it.category,
        quantity: Number(it.quantity || 1),
        unitPrice: Number(it.unitPrice || 0),
        notes: it.notes || '',
      }))
    }
    // Respaldo para ventas antiguas sin desglose de orden
    if (Number(sale.total || 0) > 0) {
      return [
        {
          key: `legacy-${sale.id}`,
          productId: null,
          productName: 'Consumo General',
          quantity: 1,
          unitPrice: Number(sale.subtotal || sale.total || 0),
          notes: '',
        },
      ]
    }
    return []
  }, [sale.items, sale.id, sale.subtotal, sale.total])

  const [items, setItems] = useState<EditableLineItem[]>(initialItems)
  const [paymentBucket, setPaymentBucket] = useState<'cash' | 'clip' | 'digital'>(() =>
    normalizePaymentBucket(sale.paymentMethod)
  )
  const [applyFF, setApplyFF] = useState<boolean>(
    sale.discountType === 'FRIENDS_AND_FAMILY'
  )
  const [discounts, setDiscounts] = useState<number>(Number(sale.discounts || 0))
  const [customNotes, setCustomNotes] = useState<string>(sale.customNotes || '')
  const [reason, setReason] = useState<string>('')
  const [productSearch, setProductSearch] = useState<string>('')
  const [saving, setSaving] = useState<boolean>(false)
  const [showVoidSection, setShowVoidSection] = useState<boolean>(false)
  const [voidReason, setVoidReason] = useState<string>('')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const shortFolio = sale.folio || sale.id.slice(-8).toUpperCase()
  const currentRevision = Number(sale.revision || 1)
  const locationLabel = getTableDisplayName(sale.tableNumber ?? 0)
  const useLocalPrinter = hasPhysicalPrinter ?? detectPhysicalPrinterDefault()

  const newSubtotal = useMemo(
    () =>
      Math.round(
        items.reduce((sum, it) => sum + Number(it.quantity || 0) * Number(it.unitPrice || 0), 0) * 100
      ) / 100,
    [items]
  )

  const effectiveDiscount = useMemo(() => {
    if (applyFF) return calculateFriendsAndFamilyDiscount(newSubtotal)
    return Math.max(0, Math.round(Number(discounts || 0) * 100) / 100)
  }, [applyFF, discounts, newSubtotal])

  const newTotal = useMemo(
    () => Math.max(0, Math.round((newSubtotal - effectiveDiscount) * 100) / 100),
    [newSubtotal, effectiveDiscount]
  )
  const totalDiff = Math.round((newTotal - Number(sale.total || 0)) * 100) / 100

  // Delta de inventario para productos con hasInventory
  const inventoryDeltas = useMemo(() => {
    const oldMap = new Map<string, { name: string; qty: number }>()
    const newMap = new Map<string, { name: string; qty: number }>()

    for (const it of initialItems) {
      if (!it.productId) continue
      const prev = oldMap.get(it.productId)
      oldMap.set(it.productId, { name: it.productName, qty: (prev?.qty || 0) + Number(it.quantity || 0) })
    }
    for (const it of items) {
      if (!it.productId) continue
      const prev = newMap.get(it.productId)
      newMap.set(it.productId, { name: it.productName, qty: (prev?.qty || 0) + Number(it.quantity || 0) })
    }

    const deltas: Array<{ productId: string; name: string; oldQty: number; newQty: number; stockChange: number }> = []
    const allIds = new Set([...oldMap.keys(), ...newMap.keys()])
    allIds.forEach(pid => {
      const prod = products.find(p => p.id === pid)
      if (prod && !prod.hasInventory) return
      const o = oldMap.get(pid)?.qty || 0
      const n = newMap.get(pid)?.qty || 0
      const stockChange = o - n
      if (stockChange !== 0) {
        deltas.push({
          productId: pid,
          name: prod?.name || newMap.get(pid)?.name || oldMap.get(pid)?.name || 'Producto',
          oldQty: o,
          newQty: n,
          stockChange,
        })
      }
    })
    return deltas
  }, [initialItems, items, products])

  const searchResults = useMemo(() => {
    const q = productSearch.trim().toLowerCase()
    if (!q) return []
    return (products || [])
      .filter(
        p =>
          p.active !== false &&
          (p.name?.toLowerCase().includes(q) || p.category?.toLowerCase().includes(q))
      )
      .slice(0, 6)
  }, [productSearch, products])

  if (!authorized) {
    return (
      <div className="fixed inset-0 bg-black/70 z-[70] flex items-center justify-center p-4">
        <div className="bg-slate-900 text-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-800">
          <div className="flex items-center gap-3 text-rose-400 mb-3">
            <Ban size={24} />
            <h3 className="font-black text-lg">Acceso Restringido</h3>
          </div>
          <p className="text-sm text-slate-300 mb-5">
            Solo <strong>Administración y Capitanía</strong> pueden modificar o anular tickets impresos.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl font-bold text-sm"
          >
            Entendido
          </button>
        </div>
      </div>
    )
  }

  const handleAddProduct = (prod: Product) => {
    setItems(prev => {
      const idx = prev.findIndex(
        it => it.productId === prod.id && Math.abs(Number(it.unitPrice) - Number(prod.price)) < 0.01
      )
      if (idx >= 0) {
        return prev.map((it, i) => (i === idx ? { ...it, quantity: it.quantity + 1 } : it))
      }
      return [
        ...prev,
        {
          key: `${prod.id}-${Date.now()}`,
          productId: prod.id,
          productName: prod.name,
          category: prod.category,
          quantity: 1,
          unitPrice: Number(prod.price || 0),
          notes: '',
        },
      ]
    })
    setProductSearch('')
  }

  const updateItem = (key: string, patch: Partial<EditableLineItem>) => {
    setItems(prev => prev.map(it => (it.key === key ? { ...it, ...patch } : it)))
  }

  const removeItem = (key: string) => {
    setItems(prev => prev.filter(it => it.key !== key))
  }

  const handleSave = async (shouldPrint: boolean) => {
    setErrorMsg(null)
    if (items.length === 0) {
      setErrorMsg('El ticket debe tener al menos un producto. Si deseas cancelarlo completo, usa "Anular Ticket".')
      return
    }
    if (items.some(it => Number(it.quantity) <= 0 || Number(it.unitPrice) < 0)) {
      setErrorMsg('Todas las cantidades deben ser mayores a 0 y los precios no pueden ser negativos.')
      return
    }
    if (newTotal <= 0) {
      setErrorMsg('El total corregido debe ser mayor a $0.00. Para dejarlo en $0, anula el ticket.')
      return
    }
    if (!reason.trim()) {
      setErrorMsg('Debes indicar el motivo de la modificación para el registro de auditoría.')
      return
    }

    setSaving(true)
    try {
      const discountType = applyFF ? 'FRIENDS_AND_FAMILY' : effectiveDiscount > 0 ? 'CUSTOM_ADJUSTMENT' : undefined
      const discountName = applyFF
        ? `Friends & Family (${FRIENDS_AND_FAMILY_DISCOUNT_PERCENT}%)`
        : undefined
      const paymentForTicket =
        paymentBucket === 'clip' ? 'card' : paymentBucket === 'digital' ? 'transfer' : 'cash'

      const res = await supabaseService.amendFnbSale(
        sale.id,
        {
          paymentMethod: paymentBucket,
          discounts: effectiveDiscount,
          discountType,
          discountName,
          adjustmentReason: reason.trim(),
          customNotes: customNotes.trim(),
          folio: shortFolio,
        },
        items.map(it => ({
          id: it.id,
          productId: it.productId,
          productName: it.productName,
          category: it.category,
          quantity: Number(it.quantity),
          unitPrice: Number(it.unitPrice),
          notes: it.notes?.trim() || undefined,
        })),
        reason.trim()
      )

      const ticketItems = items.map(it => ({
        quantity: Number(it.quantity),
        productName: it.productName,
        unitPrice: Number(it.unitPrice),
        notes: it.notes?.trim() || undefined,
      }))

      const receiptWidth = getPrinterConfig().receiptWidth
      const ticketHTML = buildTicketHTML({
        title: 'TICKET DE COMPRA',
        ticketFolio: shortFolio,
        locationLabel,
        dateStr: formatBusinessDateTime(sale.created_at),
        cashierName: currentUser?.username || currentUser?.name || sale.cashierName || `Personal ${tenant.clientName}`,
        customNotes: customNotes.trim() || undefined,
        items: ticketItems,
        subtotal: newSubtotal,
        discountAmount: effectiveDiscount,
        discountType,
        discountName,
        adjustmentReason: reason.trim(),
        finalTotal: newTotal,
        paymentMethod: paymentForTicket,
        tenant,
        revision: res.revision,
        editReason: reason.trim(),
        width: receiptWidth,
      })

      if (shouldPrint) {
        if (useLocalPrinter) {
          await printService.printReceipt(ticketHTML, {
            title: `Ticket_Corregido_${shortFolio}_Rev${res.revision}`,
            width: receiptWidth,
          })
        } else {
          await terminalSyncService.sendReceiptPrint({
            ticketFolio: shortFolio,
            locationLabel,
            cashierName: currentUser?.username || currentUser?.name || `Personal ${tenant.clientName}`,
            customNotes: customNotes.trim() || undefined,
            items: ticketItems,
            subtotal: newSubtotal,
            finalTotal: newTotal,
            paymentMethod: paymentForTicket,
            discountAmount: effectiveDiscount,
            discountType,
            discountName,
            adjustmentReason: reason.trim(),
            revision: res.revision,
            editReason: reason.trim(),
            timestamp: new Date().toISOString(),
            originStation: stationId,
          })
        }
      }

      onSaved({
        action: 'amended',
        saleId: sale.id,
        revision: res.revision,
        newTotal: res.total,
        updatedSale: res.updatedSale,
        ticketHtml: ticketHTML,
      })
      onClose()
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo guardar la modificación del ticket.')
    } finally {
      setSaving(false)
    }
  }

  const handleVoid = async () => {
    setErrorMsg(null)
    if (!voidReason.trim()) {
      setErrorMsg('Debes escribir el motivo de anulación del ticket.')
      return
    }
    const ok = window.confirm(
      `¿Confirmas ANULAR el ticket #${shortFolio} (${locationLabel}) por $${Number(sale.total || 0).toFixed(2)} MXN?\n\nSe reintegrará el stock de productos con inventario y quedará registrado en Auditoría.`
    )
    if (!ok) return

    setSaving(true)
    try {
      await supabaseService.voidFnbSale(sale.id, voidReason.trim())
      onSaved({
        action: 'voided',
        saleId: sale.id,
      })
      onClose()
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo anular el ticket.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm z-[70] flex items-center justify-center p-3 sm:p-4">
      <div className="bg-slate-900 text-slate-100 rounded-3xl shadow-2xl max-w-3xl w-full max-h-[92vh] flex flex-col overflow-hidden border border-slate-700">
        {/* Header */}
        <div className="px-5 py-4 bg-slate-950 border-b border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <ShieldCheck size={18} className="text-amber-400" />
              <h2 className="font-black text-base sm:text-lg tracking-tight text-white">
                Modificar Ticket #{shortFolio}
              </h2>
              <span className="text-[10px] font-black uppercase px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/40">
                Rev. {currentRevision} → {currentRevision + 1}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              {locationLabel} · {formatBusinessDateTime(sale.created_at)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="p-2 rounded-xl hover:bg-slate-800 text-slate-400 hover:text-white transition-colors"
          >
            <X size={20} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-950/70 border border-rose-500/50 text-rose-200 text-xs font-bold flex items-start gap-2">
              <AlertTriangle size={16} className="shrink-0 mt-0.5 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Buscar y agregar producto del menú */}
          <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-3.5">
            <label className="block text-[11px] font-black text-teal-400 uppercase tracking-wider mb-2">
              Agregar platillo o bebida del menú
            </label>
            <div className="relative">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
              <input
                type="text"
                value={productSearch}
                onChange={e => setProductSearch(e.target.value)}
                placeholder="Buscar por nombre o categoría..."
                className="w-full pl-9 pr-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-sm text-white placeholder:text-slate-500 outline-none focus:border-teal-500"
              />
            </div>
            {searchResults.length > 0 && (
              <div className="mt-2 divide-y divide-slate-800 bg-slate-900 border border-slate-700 rounded-xl overflow-hidden">
                {searchResults.map(prod => (
                  <button
                    key={prod.id}
                    type="button"
                    onClick={() => handleAddProduct(prod)}
                    className="w-full px-3 py-2 flex items-center justify-between text-left text-xs hover:bg-slate-800 transition-colors"
                  >
                    <div>
                      <p className="font-bold text-white">{prod.name}</p>
                      <p className="text-[11px] text-slate-400">
                        {prod.category} · ${Number(prod.price || 0).toFixed(2)} MXN
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-teal-600 text-white font-bold flex items-center gap-1">
                      <Plus size={12} /> Agregar
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Partidas del Ticket */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-black text-slate-300 uppercase tracking-wider">
                Consumos del Ticket ({items.length})
              </h3>
              <button
                type="button"
                onClick={() =>
                  setItems(prev => [
                    ...prev,
                    {
                      key: `manual-${Date.now()}`,
                      productId: null,
                      productName: 'Consumo adicional',
                      quantity: 1,
                      unitPrice: 0,
                      notes: '',
                    },
                  ])
                }
                className="text-xs font-bold text-amber-400 hover:text-amber-300 flex items-center gap-1"
              >
                <Plus size={13} /> Concepto manual
              </button>
            </div>

            {items.map(it => (
              <div
                key={it.key}
                className="p-3 bg-slate-950/70 border border-slate-800 rounded-2xl space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <input
                    type="text"
                    value={it.productName}
                    onChange={e => updateItem(it.key, { productName: e.target.value })}
                    className="flex-1 min-w-[160px] px-2.5 py-1 bg-slate-900 border border-slate-800 rounded-lg text-sm font-bold text-white focus:outline-none focus:border-teal-500"
                  />

                  {/* Cantidad */}
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => updateItem(it.key, { quantity: Math.max(1, it.quantity - 1) })}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                    >
                      <Minus size={13} />
                    </button>
                    <input
                      type="number"
                      min={1}
                      value={it.quantity}
                      onChange={e => updateItem(it.key, { quantity: Math.max(1, Number(e.target.value) || 1) })}
                      className="w-12 text-center py-1 bg-slate-900 border border-slate-800 rounded-lg text-xs font-black text-white"
                    />
                    <button
                      type="button"
                      onClick={() => updateItem(it.key, { quantity: it.quantity + 1 })}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200"
                    >
                      <Plus size={13} />
                    </button>
                  </div>

                  {/* Precio unitario */}
                  <div className="flex items-center gap-1 text-xs">
                    <span className="text-slate-400">$</span>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={it.unitPrice}
                      onChange={e => updateItem(it.key, { unitPrice: Math.max(0, Number(e.target.value) || 0) })}
                      className="w-20 text-right px-2 py-1 bg-slate-900 border border-slate-800 rounded-lg text-xs font-bold text-emerald-400"
                    />
                  </div>

                  <span className="text-xs font-black text-white w-20 text-right">
                    ${(it.quantity * it.unitPrice).toFixed(2)}
                  </span>

                  <button
                    type="button"
                    onClick={() => removeItem(it.key)}
                    className="p-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-600 text-rose-400 hover:text-white"
                    title="Eliminar línea"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>

                <input
                  type="text"
                  value={it.notes || ''}
                  onChange={e => updateItem(it.key, { notes: e.target.value })}
                  placeholder="Nota opcional del platillo (sin cebolla, extra salsa...)"
                  className="w-full px-2.5 py-1 bg-slate-900/70 border border-slate-800/80 rounded-lg text-[11px] text-slate-300 placeholder:text-slate-600 focus:outline-none focus:border-teal-500"
                />
              </div>
            ))}
          </div>

          {/* Método de Pago, F&F 5% / Descuento y Notas */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-3.5 space-y-3">
              <div>
                <label className="block text-[11px] font-black text-slate-400 uppercase mb-1.5">
                  Forma de Pago
                </label>
                <div className="grid grid-cols-3 gap-1.5">
                  {[
                    { id: 'cash' as const, label: '💵 Efectivo' },
                    { id: 'clip' as const, label: '💳 Tarjeta' },
                    { id: 'digital' as const, label: '📲 Transf.' },
                  ].map(m => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setPaymentBucket(m.id)}
                      className={`py-2 px-2 rounded-xl text-xs font-black border transition-all ${
                        paymentBucket === m.id
                          ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                          : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="pt-2 border-t border-slate-800 space-y-2">
                <label className="flex items-center justify-between text-xs font-bold text-amber-400 cursor-pointer">
                  <span className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={applyFF}
                      onChange={e => {
                        const checked = e.target.checked
                        setApplyFF(checked)
                        if (checked) {
                          setDiscounts(calculateFriendsAndFamilyDiscount(newSubtotal))
                        } else {
                          setDiscounts(0)
                        }
                      }}
                      className="rounded w-4 h-4"
                    />
                    🎁 Friends & Family ({FRIENDS_AND_FAMILY_DISCOUNT_PERCENT}%)
                  </span>
                  {applyFF && (
                    <span className="font-black">-${effectiveDiscount.toFixed(2)}</span>
                  )}
                </label>

                {!applyFF && (
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-slate-400 font-semibold">Descuento / Ajuste ($):</span>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={discounts}
                      onChange={e => setDiscounts(Math.max(0, Number(e.target.value) || 0))}
                      className="w-28 text-right px-2.5 py-1 bg-slate-900 border border-slate-700 rounded-lg text-amber-300 font-bold"
                    />
                  </div>
                )}
              </div>
            </div>

            <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-3.5 space-y-2">
              <label className="block text-[11px] font-black text-slate-400 uppercase">
                Notas / Dirección para el Ticket
              </label>
              <textarea
                rows={4}
                value={customNotes}
                onChange={e => setCustomNotes(e.target.value)}
                placeholder="Dirección de entrega o notas especiales..."
                className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-teal-500"
              />
            </div>
          </div>

          {/* Resumen de Diferencia y Delta de Inventario */}
          <div className="bg-slate-950 border border-slate-800 rounded-2xl p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-slate-400">Total Anterior:</span>
              <span className="font-bold text-slate-300">${Number(sale.total || 0).toFixed(2)} MXN</span>
            </div>
            {effectiveDiscount > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-400">
                <span>Descuento aplicado:</span>
                <span className="font-bold">-${effectiveDiscount.toFixed(2)} MXN</span>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-800">
              <span className="text-sm font-black text-white flex items-center gap-2">
                Nuevo Total
                <ArrowRight size={14} className="text-teal-400" />
                <span className="text-lg text-emerald-400">${newTotal.toFixed(2)} MXN</span>
              </span>
              <span
                className={`text-xs font-black px-2.5 py-1 rounded-full ${
                  totalDiff > 0
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : totalDiff < 0
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-slate-800 text-slate-300'
                }`}
              >
                Diferencia: {totalDiff >= 0 ? '+' : ''}${totalDiff.toFixed(2)} MXN
              </span>
            </div>

            {inventoryDeltas.length > 0 && (
              <div className="pt-2 border-t border-slate-800 text-[11px] space-y-1">
                <p className="font-bold text-teal-400 flex items-center gap-1">
                  <Package size={12} /> Ajuste automático de inventario:
                </p>
                {inventoryDeltas.map(d => (
                  <div key={d.productId} className="flex justify-between text-slate-300">
                    <span>{d.name} ({d.oldQty} → {d.newQty})</span>
                    <span className={d.stockChange > 0 ? 'text-emerald-400 font-bold' : 'text-amber-400 font-bold'}>
                      {d.stockChange > 0 ? `+${d.stockChange} regresa a stock` : `${d.stockChange} descuenta de stock`}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Motivo obligatorio de auditoría */}
          <div className="bg-slate-950/70 border border-amber-500/30 rounded-2xl p-3.5 space-y-2">
            <label className="block text-xs font-black text-amber-400">
              Motivo de la modificación * <span className="text-rose-400">(Obligatorio para auditoría)</span>
            </label>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_REASONS.map(q => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setReason(q)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
                    reason === q
                      ? 'bg-amber-500 text-slate-950 border-amber-400'
                      : 'bg-slate-900 text-slate-300 border-slate-700 hover:bg-slate-800'
                  }`}
                >
                  {q}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={reason}
              onChange={e => setReason(e.target.value)}
              placeholder="Describe el motivo de la corrección..."
              className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-amber-500"
            />
          </div>

          {/* Anulación de Ticket */}
          <div className="border-t border-slate-800 pt-3">
            {!showVoidSection ? (
              <button
                type="button"
                onClick={() => setShowVoidSection(true)}
                className="text-xs font-bold text-rose-400 hover:text-rose-300 flex items-center gap-1.5"
              >
                <Ban size={14} /> Anular este ticket completo
              </button>
            ) : (
              <div className="p-3.5 bg-rose-950/40 border border-rose-500/40 rounded-2xl space-y-2.5">
                <p className="text-xs font-black text-rose-300">
                  ⚠️ Anulación Total del Ticket #{shortFolio}
                </p>
                <input
                  type="text"
                  value={voidReason}
                  onChange={e => setVoidReason(e.target.value)}
                  placeholder="Motivo de anulación (obligatorio)..."
                  className="w-full px-3 py-2 bg-slate-900 border border-rose-500/40 rounded-xl text-xs text-white"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleVoid}
                    disabled={saving || !voidReason.trim()}
                    className="px-4 py-2 bg-rose-600 hover:bg-rose-500 disabled:opacity-50 text-white rounded-xl text-xs font-black"
                  >
                    Confirmar Anulación
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowVoidSection(false)
                      setVoidReason('')
                    }}
                    className="px-4 py-2 bg-slate-800 text-slate-300 rounded-xl text-xs font-bold"
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-4 bg-slate-950 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold"
          >
            Cerrar
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleSave(false)}
              disabled={saving}
              className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 disabled:opacity-50"
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
              <span>Guardar Cambios</span>
            </button>
            <button
              type="button"
              onClick={() => handleSave(true)}
              disabled={saving}
              className="px-4 py-2.5 bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 rounded-xl text-xs font-black flex items-center gap-1.5 shadow-lg disabled:opacity-50"
            >
              {saving ? <Loader2 size={14} className="animate-spin" /> : <Printer size={14} />}
              <span>Guardar y Reimprimir Corregido</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
