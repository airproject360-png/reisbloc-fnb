import { useCallback, useEffect, useMemo, useState } from 'react'
import { Search, Eye, X, User, Clock, Printer, Loader2, Pencil } from 'lucide-react'
import supabaseService, {
  EditableFnbSaleRecord,
  normalizePaymentBucket,
} from '@/services/supabaseService'
import { useAppStore } from '@/store/appStore'
import TicketEditModal from '@/components/pos/TicketEditModal'
import printService, { getPrinterConfig } from '@/services/printService'
import { buildTicketHTML } from '@/utils/ticketTemplates'
import { getTenantSettings, getTableDisplayName } from '@/config/tenantConfig'
import { getBusinessDateRange, formatBusinessDateTime } from '@/utils/timezone'

interface SalesHistoryTabProps {
  dateRange: { from: string; to: string }
}

interface UserInfo {
  id: string
  name?: string
  username?: string
}

export default function SalesHistoryTab({ dateRange }: SalesHistoryTabProps) {
  const { currentUser, products, setProducts } = useAppStore()
  const tenant = getTenantSettings()
  const canEditTickets = currentUser?.role === 'admin' || currentUser?.role === 'capitan'

  const [sales, setSales] = useState<EditableFnbSaleRecord[]>([])
  const [users, setUsers] = useState<UserInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [search, setSearch] = useState('')
  const [paymentFilter, setPaymentFilter] = useState<'all' | 'cash' | 'digital' | 'clip'>('all')
  const [employeeFilter, setEmployeeFilter] = useState<'all' | string>('all')
  const [selectedSale, setSelectedSale] = useState<EditableFnbSaleRecord | null>(null)
  const [editingSale, setEditingSale] = useState<EditableFnbSaleRecord | null>(null)
  const [reprintingId, setReprintingId] = useState<string | null>(null)

  useEffect(() => {
    if (products.length === 0) {
      supabaseService
        .getAllProducts()
        .then(prods => {
          if (prods && prods.length > 0) setProducts(prods)
        })
        .catch(() => {})
    }
  }, [products.length, setProducts])

  const loadSales = useCallback(async () => {
    setLoading(true)
    try {
      const { startDate, endDate } = getBusinessDateRange(dateRange.from, dateRange.to)
      const [saleData, userData] = await Promise.all([
        supabaseService.getSalesWithDetails(startDate, endDate, { includeCancelled: true }),
        supabaseService.getAllUsers(),
      ])
      setSales(saleData)
      setUsers(userData as UserInfo[])
    } catch (e) {
      console.error('Error loading sales history', e)
    } finally {
      setLoading(false)
    }
  }, [dateRange])

  useEffect(() => {
    loadSales()
  }, [loadSales])

  const userMap = useMemo(() => {
    const map: Record<string, string> = {}
    users.forEach(u => {
      map[u.id] = u.username || u.name || '—'
    })
    return map
  }, [users])

  const filteredSales = useMemo(() => {
    return sales.filter(s => {
      const bucket = normalizePaymentBucket(s.paymentMethod)
      if (paymentFilter !== 'all' && bucket !== paymentFilter) return false
      const cashier = s.cashierName || userMap[s.saleBy] || ''
      if (employeeFilter !== 'all' && cashier !== employeeFilter) return false
      if (!search.trim()) return true
      const q = search.toLowerCase()
      const loc = getTableDisplayName(s.tableNumber).toLowerCase()
      if (`${s.folio} ${loc} ${s.customNotes || ''}`.toLowerCase().includes(q)) return true
      if (s.items?.some(it => it.productName.toLowerCase().includes(q))) return true
      return false
    })
  }, [sales, paymentFilter, employeeFilter, search, userMap])

  const totalAmount = useMemo(() => {
    return filteredSales
      .filter(s => s.status !== 'cancelled')
      .reduce((sum, s) => sum + (s.total ?? 0), 0)
  }, [filteredSales])

  const paymentBadge = (method: string) => {
    const bucket = normalizePaymentBucket(method)
    if (bucket === 'cash') {
      return <span className="px-2 py-0.5 bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 rounded-full text-xs font-bold">💵 Efectivo</span>
    }
    if (bucket === 'digital') {
      return <span className="px-2 py-0.5 bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 rounded-full text-xs font-bold">📲 Transfer</span>
    }
    return <span className="px-2 py-0.5 bg-amber-500/15 text-amber-300 border border-amber-500/30 rounded-full text-xs font-bold">💳 Tarjeta</span>
  }

  const handleReprintTicket = async (sale: EditableFnbSaleRecord) => {
    setReprintingId(sale.id)
    try {
      const bucket = normalizePaymentBucket(sale.paymentMethod)
      const paymentForTicket = bucket === 'clip' ? 'card' : bucket === 'digital' ? 'transfer' : 'cash'
      const receiptWidth = getPrinterConfig().receiptWidth
      const ticketHTML = buildTicketHTML({
        title: 'TICKET DE COMPRA',
        ticketFolio: sale.folio,
        locationLabel: getTableDisplayName(sale.tableNumber),
        dateStr: formatBusinessDateTime(sale.created_at),
        cashierName: sale.cashierName || userMap[sale.saleBy] || `Personal ${tenant.clientName}`,
        customNotes: sale.customNotes,
        items: (sale.items || []).map(it => ({
          quantity: it.quantity,
          productName: it.productName,
          unitPrice: it.unitPrice,
          notes: it.notes,
        })),
        subtotal: sale.subtotal,
        discountAmount: sale.discounts,
        discountType: sale.discountType,
        discountName: sale.discountName,
        adjustmentReason: sale.adjustmentReason,
        finalTotal: sale.total,
        paymentMethod: paymentForTicket,
        tenant,
        isReprint: true,
        revision: sale.revision,
        editReason: sale.editReason || undefined,
        width: receiptWidth,
      })

      await printService.printReceipt(ticketHTML, {
        title: `Reimpresion_${sale.folio}`,
        width: receiptWidth,
      })
    } catch (err: any) {
      alert('Error al reimprimir ticket: ' + (err?.message || err))
    } finally {
      setReprintingId(null)
    }
  }

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-3 bg-slate-900/80 backdrop-blur-md p-4 rounded-2xl border border-slate-800">
        <div className="flex items-center gap-2 bg-slate-950 border border-slate-700 rounded-xl px-3 py-1.5">
          <Search size={15} className="text-slate-400" />
          <input
            type="text"
            placeholder="Buscar folio, mesa o platillo..."
            className="outline-none text-xs bg-transparent text-white w-48 placeholder:text-slate-500"
            value={search}
            onChange={e => setSearch(e.target.value)}
          />
          {search && (
            <button type="button" onClick={() => setSearch('')} className="p-0.5 hover:bg-slate-800 rounded">
              <X size={13} className="text-slate-400" />
            </button>
          )}
        </div>

        <select
          className="bg-slate-950 border border-slate-700 text-slate-200 rounded-xl px-3 py-1.5 text-xs font-semibold outline-none"
          value={paymentFilter}
          onChange={e => setPaymentFilter(e.target.value as any)}
        >
          <option value="all">Todos los métodos</option>
          <option value="cash">Efectivo</option>
          <option value="digital">Transferencia</option>
          <option value="clip">Tarjeta</option>
        </select>

        <select
          className="bg-slate-950 border border-slate-700 text-slate-200 rounded-xl px-3 py-1.5 text-xs font-semibold outline-none"
          value={employeeFilter}
          onChange={e => setEmployeeFilter(e.target.value)}
        >
          <option value="all">Todos los cajeros</option>
          {users.map(u => {
            const name = u.username || u.name || ''
            return (
              <option key={u.id} value={name}>
                {name}
              </option>
            )
          })}
        </select>

        <div className="ml-auto text-xs font-bold text-slate-300">
          Total activo: <span className="text-emerald-400 font-black">${totalAmount.toFixed(2)} MXN</span> · {filteredSales.length} ticket(s)
        </div>
      </div>

      {loading ? (
        <div className="text-center py-14 text-slate-400 text-xs font-bold">Cargando historial de tickets...</div>
      ) : filteredSales.length === 0 ? (
        <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-10 text-center text-slate-400 text-xs font-bold">
          No hay tickets registrados en el rango de fechas seleccionado.
        </div>
      ) : (
        <>
          {/* Tabla Desktop */}
          <div className="hidden md:block bg-slate-900/80 border border-slate-800 rounded-2xl overflow-x-auto">
            <table className="min-w-full text-xs">
              <thead className="bg-slate-950 text-slate-400 uppercase font-black">
                <tr>
                  <th className="px-4 py-3 text-left">Folio / Mesa</th>
                  <th className="px-4 py-3 text-left">Fecha / Hora</th>
                  <th className="px-4 py-3 text-left">Cajero</th>
                  <th className="px-4 py-3 text-left">Consumo</th>
                  <th className="px-4 py-3 text-right">Total</th>
                  <th className="px-4 py-3 text-left">Método</th>
                  <th className="px-4 py-3 text-center">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {filteredSales.map(s => {
                  const isCancelled = s.status === 'cancelled'
                  const isAmended = Number(s.revision || 1) > 1
                  return (
                    <tr key={s.id} className={isCancelled ? 'bg-rose-950/20 opacity-70' : 'hover:bg-slate-800/40'}>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className={`font-black ${isCancelled ? 'line-through text-slate-500' : 'text-white'}`}>
                            #{s.folio}
                          </span>
                          <span className="text-slate-400">· {getTableDisplayName(s.tableNumber)}</span>
                          {isAmended && !isCancelled && (
                            <span className="px-1.5 py-0.5 text-[10px] font-black uppercase rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">
                              Rev. {s.revision}
                            </span>
                          )}
                          {isCancelled && (
                            <span className="px-1.5 py-0.5 text-[10px] font-black uppercase rounded bg-rose-500/20 text-rose-300 border border-rose-500/30">
                              Anulado
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-400">{formatBusinessDateTime(s.created_at)}</td>
                      <td className="px-4 py-3 text-slate-200">{s.cashierName || userMap[s.saleBy] || '—'}</td>
                      <td className="px-4 py-3 text-slate-300">{s.items?.length || 0} ítem(s)</td>
                      <td className={`px-4 py-3 text-right font-black ${isCancelled ? 'line-through text-rose-400' : 'text-emerald-400'}`}>
                        ${Number(s.total || 0).toFixed(2)}
                      </td>
                      <td className="px-4 py-3">{paymentBadge(s.paymentMethod)}</td>
                      <td className="px-4 py-3 text-center">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedSale(s)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-slate-200 bg-slate-800 hover:bg-slate-700 rounded-lg"
                          >
                            <Eye size={13} /> Detalle
                          </button>
                          {canEditTickets && !isCancelled && (
                            <button
                              type="button"
                              onClick={() => setEditingSale(s)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-amber-300 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 rounded-lg"
                            >
                              <Pencil size={12} /> Editar
                            </button>
                          )}
                          {!isCancelled && (
                            <button
                              type="button"
                              onClick={() => handleReprintTicket(s)}
                              disabled={reprintingId === s.id}
                              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-bold text-emerald-300 bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 rounded-lg disabled:opacity-50"
                            >
                              {reprintingId === s.id ? <Loader2 size={12} className="animate-spin" /> : <Printer size={12} />}
                              <span>Reimprimir</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>

          {/* Lista Mobile */}
          <div className="md:hidden space-y-3">
            {filteredSales.map(s => {
              const isCancelled = s.status === 'cancelled'
              const isAmended = Number(s.revision || 1) > 1
              return (
                <div
                  key={s.id}
                  className={`rounded-2xl border p-4 space-y-2 ${
                    isCancelled ? 'bg-rose-950/20 border-rose-500/30 opacity-75' : 'bg-slate-900 border-slate-800'
                  }`}
                >
                  <div className="flex justify-between items-start">
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-black text-white text-sm">#{s.folio}</span>
                        <span className="text-xs text-slate-400">· {getTableDisplayName(s.tableNumber)}</span>
                        {isAmended && !isCancelled && (
                          <span className="px-1.5 py-0.5 text-[10px] font-black rounded bg-amber-500/20 text-amber-300">
                            Rev. {s.revision}
                          </span>
                        )}
                        {isCancelled && (
                          <span className="px-1.5 py-0.5 text-[10px] font-black rounded bg-rose-500/20 text-rose-300">
                            Anulado
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-400">{formatBusinessDateTime(s.created_at)}</p>
                    </div>
                    <div className="text-right">
                      <p className={`font-black text-sm ${isCancelled ? 'line-through text-rose-400' : 'text-emerald-400'}`}>
                        ${Number(s.total || 0).toFixed(2)}
                      </p>
                      {paymentBadge(s.paymentMethod)}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 pt-2 border-t border-slate-800">
                    <button
                      type="button"
                      onClick={() => setSelectedSale(s)}
                      className="flex-1 py-2 text-xs font-bold text-slate-200 bg-slate-800 rounded-xl flex items-center justify-center gap-1"
                    >
                      <Eye size={13} /> Detalle
                    </button>
                    {canEditTickets && !isCancelled && (
                      <button
                        type="button"
                        onClick={() => setEditingSale(s)}
                        className="flex-1 py-2 text-xs font-bold text-amber-300 bg-amber-500/15 border border-amber-500/30 rounded-xl flex items-center justify-center gap-1"
                      >
                        <Pencil size={13} /> Editar
                      </button>
                    )}
                    {!isCancelled && (
                      <button
                        type="button"
                        onClick={() => handleReprintTicket(s)}
                        disabled={reprintingId === s.id}
                        className="flex-1 py-2 text-xs font-bold text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 rounded-xl flex items-center justify-center gap-1 disabled:opacity-50"
                      >
                        <Printer size={13} /> Reimprimir
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </>
      )}

      {/* Modal Detalle */}
      {selectedSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl max-w-xl w-full max-h-[90vh] overflow-y-auto p-6 text-slate-100 space-y-4">
            <div className="flex justify-between items-start">
              <div>
                <h3 className="text-lg font-black text-white">
                  Ticket #{selectedSale.folio} · {getTableDisplayName(selectedSale.tableNumber)}
                </h3>
                <p className="text-xs text-slate-400 mt-1 flex items-center gap-2">
                  <Clock size={13} /> {formatBusinessDateTime(selectedSale.created_at)}
                </p>
                <p className="text-xs text-slate-400 mt-0.5 flex items-center gap-2">
                  <User size={13} /> Cajero: {selectedSale.cashierName || userMap[selectedSale.saleBy] || '—'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedSale(null)}
                className="p-1.5 bg-slate-800 hover:bg-slate-700 rounded-xl text-slate-400 hover:text-white"
              >
                <X size={18} />
              </button>
            </div>

            {selectedSale.customNotes && (
              <div className="p-3 bg-slate-950 rounded-xl border border-slate-800 text-xs text-slate-300">
                <strong className="text-amber-400">Notas:</strong> {selectedSale.customNotes}
              </div>
            )}

            <div className="bg-slate-950 rounded-2xl border border-slate-800 overflow-hidden">
              <table className="w-full text-xs">
                <thead className="bg-slate-900 text-slate-400">
                  <tr>
                    <th className="px-3 py-2 text-left">Producto</th>
                    <th className="px-3 py-2 text-right">Cant.</th>
                    <th className="px-3 py-2 text-right">P.U.</th>
                    <th className="px-3 py-2 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {(selectedSale.items || []).map((it, idx) => (
                    <tr key={idx}>
                      <td className="px-3 py-2 font-semibold text-white">{it.productName}</td>
                      <td className="px-3 py-2 text-right">{it.quantity}</td>
                      <td className="px-3 py-2 text-right">${Number(it.unitPrice || 0).toFixed(2)}</td>
                      <td className="px-3 py-2 text-right font-bold text-emerald-400">
                        ${(Number(it.quantity) * Number(it.unitPrice)).toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="text-right space-y-1 text-xs border-t border-slate-800 pt-3">
              <p className="text-slate-400">Subtotal: ${Number(selectedSale.subtotal || 0).toFixed(2)} MXN</p>
              {selectedSale.discounts > 0 && (
                <p className="text-amber-400">Descuento: -${Number(selectedSale.discounts).toFixed(2)} MXN</p>
              )}
              <p className="text-base font-black text-white">Total: ${Number(selectedSale.total || 0).toFixed(2)} MXN</p>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-800">
              {selectedSale.status !== 'cancelled' && (
                <div className="flex items-center gap-2">
                  {canEditTickets && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = selectedSale
                        setSelectedSale(null)
                        setEditingSale(target)
                      }}
                      className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-xs rounded-xl flex items-center gap-1.5"
                    >
                      <Pencil size={14} /> Modificar Ticket
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleReprintTicket(selectedSale)}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl flex items-center gap-1.5"
                  >
                    <Printer size={14} /> Reimprimir
                  </button>
                </div>
              )}
              <button
                type="button"
                onClick={() => setSelectedSale(null)}
                className="ml-auto px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-xl"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal Edición */}
      {editingSale && (
        <TicketEditModal
          sale={editingSale}
          products={products}
          onClose={() => setEditingSale(null)}
          onSaved={async () => {
            await loadSales()
            try {
              const fresh = await supabaseService.getAllProducts()
              if (fresh && fresh.length > 0) setProducts(fresh)
            } catch {}
          }}
        />
      )}
    </div>
  )
}
