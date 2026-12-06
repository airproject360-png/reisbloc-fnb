import { useEffect, useState, useRef } from 'react'
import logger from '@/utils/logger'
import { ChefHat, Clock, CheckCircle2, AlertCircle, Bell, Eye, Printer } from 'lucide-react'
import supabaseService from '@/services/supabaseService'
import { Order } from '@/types/index'
import EditOrderModal from '@/components/admin/EditOrderModal'
import { useAppStore } from '@/store/appStore'
import { sendNotificationToUsers } from '@/services/sendNotificationHelper'
import { useToast } from '@/contexts/ToastContext'
import terminalSyncService, { KitchenOrderPrintPayload } from '@/services/terminalSyncService'
import printService from '@/services/printService'
import { buildKitchenTicketHTML } from '@/utils/ticketTemplates'
import { getTenantSettings } from '@/config/tenantConfig'
import { formatBusinessDateTime } from '@/utils/timezone'

type KitchenFilter = 'all' | 'sent' | 'ready' | 'served'

export default function Kitchen() {
  const { currentUser } = useAppStore()
  const { order: showOrderToast } = useToast()
  const [orders, setOrders] = useState<Order[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [filter, setFilter] = useState<KitchenFilter>('sent')
  const [newOrdersCount, setNewOrdersCount] = useState(0)
  const [viewOrder, setViewOrder] = useState<Order | null>(null)
  const prevOrdersRef = useRef<string[]>([])
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const tenant = getTenantSettings()
  const [autoPrintKitchen, setAutoPrintKitchen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('reisbloc_kitchen_autoprint') === 'true'
    } catch {
      return false
    }
  })

  useEffect(() => {
    if (!autoPrintKitchen) return
    const unsub = terminalSyncService.on('kitchen_order_print', async (payload: KitchenOrderPrintPayload) => {
      try {
        const html = buildKitchenTicketHTML({
          orderId: payload.orderId,
          locationLabel: payload.locationLabel,
          dateStr: formatBusinessDateTime(payload.timestamp || Date.now()),
          waiterName: payload.waiterName || 'Personal de Servicio',
          notes: payload.notes,
          items: payload.items,
          tenant,
        })
        await printService.printKitchenTicket(html, {
          title: `Comanda ${payload.locationLabel}`,
          width: 58,
        })
      } catch (err) {
        logger.warn('kitchen', 'Error auto-imprimiendo comanda en Cocina:', err as any)
      }
    })
    return () => unsub()
  }, [autoPrintKitchen, tenant])

  useEffect(() => {
    // Audio de notificación (beep simple)
    audioRef.current = new Audio('data:audio/wav;base64,UklGRnoGAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YQoGAACBhYqFbF1fdJivrJBhNjVgodDbq2EcBj+a2/LDciUFLIHO8tiJNwgZaLvt559NEAxQp+PwtmMcBjiR1/LMeSwFJHfH8N2QQAoUXrTp66hVFApGn+DyvmwhBiuBzvLZiDYIF2W79+qbUg8OTqvn8raKOwcVa7r3GMUBAAAAAAABAAAAA')
    
    logger.info('kitchen', 'Component mounted')
    const unsubscribe = supabaseService.subscribeToActiveOrders(
      (data) => {
        const normalizedOrders = data.map(order => ({
          ...order,
          createdAt: order.createdAt instanceof Date ? order.createdAt : new Date((order as any).createdAt?.seconds * 1000 || Date.now()),
        }))
        
        // Detectar nuevas órdenes
        const currentOrderIds = normalizedOrders.map(o => o.id)
        const prevOrderIds = prevOrdersRef.current
        const newOrders = currentOrderIds.filter(id => !prevOrderIds.includes(id))
        
        // Notificar siempre que haya nuevas órdenes (incluso si es la primera carga si queremos ser agresivos, pero mejor respetar la carga inicial)
        if (newOrders.length > 0 && prevOrderIds.length > 0) {
          setNewOrdersCount(prev => prev + newOrders.length)
          // Reproducir sonido de notificación
          // Mostrar toast de nuevas órdenes
          showOrderToast('🍽️ Nueva Orden', `${newOrders.length} orden(es) lista(s) para cocinar`, 5000)
          audioRef.current?.play().catch(e => logger.warn('kitchen', 'No se pudo reproducir audio', e as any))
        }
        
        prevOrdersRef.current = currentOrderIds
        setOrders(normalizedOrders)
        setLoading(false)
        setError(null)
      },
      (message) => {
        setError(message)
        setLoading(false)
      }
    )

    return () => {
      unsubscribe?.()
    }
  }, [])

  const handleStatusChange = async (orderId: string, newStatus: Order['status']) => {
    try {
      logger.info('kitchen', `Changing order ${orderId} to ${newStatus}`)
      const order = orders.find(o => o.id === orderId)
      await supabaseService.updateOrderStatus(orderId, newStatus)
      logger.info('kitchen', `✅ Order ${orderId} updated to ${newStatus}`)
      
      // Notificar cuando la orden está lista
      if (newStatus === 'ready' && order && order.tableNumber) {
        try {
          showOrderToast('✓ Orden Lista', `Cuenta ${order.tableNumber} - ${order.items?.length || 0} platillo(s)`, 5000)
          await sendNotificationToUsers({
            roles: ['mesero', 'capitan'],
            title: `Orden lista - Cuenta ${order.tableNumber}`,
            body: `${order.items?.length || 0} platillo(s) listo(s) para servir`,
            type: 'order',
            priority: 'high',
            data: {
              orderId,
              tableNumber: String(order.tableNumber)
            }
          })
        } catch (notifError) {
          logger.warn('kitchen', 'No se pudo enviar notificación', notifError as any)
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      logger.error('kitchen', 'Error updating status', msg)
      setError(msg)
    }
  }

  const clearNotifications = () => {
    setNewOrdersCount(0)
  }

  const filteredOrders = orders
    .filter(o => {
      if (filter === 'all') return true
      return o.status === filter
    })

  const counts = {
    sent: orders.filter(o => o.status === 'sent').length,
    ready: orders.filter(o => o.status === 'ready').length,
    served: orders.filter(o => o.status === 'served').length,
    all: orders.length,
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-screen bg-gray-900">
        <div className="text-center">
          <ChefHat className="mx-auto mb-4 text-blue-400 animate-pulse" size={48} />
          <p className="text-gray-300 text-lg">Cargando comandas...</p>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-gray-900 via-gray-800 to-gray-900 relative">
      <div className="relative z-10">
      {/* Header */}
      <div className="bg-gradient-to-r from-blue-800 to-indigo-900 text-white shadow-2xl">
        <div className="max-w-7xl mx-auto px-4 py-6">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="p-3 bg-white/10 rounded-xl">
                <ChefHat size={32} />
              </div>
              <div>
                <h1 className="text-3xl font-bold">Cocina</h1>
                <p className="text-blue-100 text-sm">Sistema en tiempo real</p>
              </div>
            </div>
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => {
                  const next = !autoPrintKitchen
                  setAutoPrintKitchen(next)
                  localStorage.setItem('reisbloc_kitchen_autoprint', String(next))
                }}
                className={`px-3 py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-all ${
                  autoPrintKitchen
                    ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                    : 'bg-white/10 border-white/20 text-blue-100 hover:bg-white/20'
                }`}
                title="Auto-imprimir comandas entrantes en impresora 57/58mm conectada a esta estación de Cocina"
              >
                <Printer size={15} />
                <span>{autoPrintKitchen ? 'Auto-Imprimir 57mm: ON' : 'Auto-Imprimir 57mm: OFF'}</span>
              </button>
              {newOrdersCount > 0 && (
                <button
                  onClick={clearNotifications}
                  className="relative px-4 py-2 bg-red-600 hover:bg-red-700 rounded-lg font-semibold flex items-center gap-2 animate-pulse"
                >
                  <Bell size={20} />
                  <span>{newOrdersCount} nueva{newOrdersCount > 1 ? 's' : ''}</span>
                </button>
              )}
              <div className="text-right">
                <p className="text-sm text-blue-100">Total órdenes</p>
                <p className="text-2xl font-bold">{orders.length}</p>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Error */}
      {error && (
        <div className="max-w-7xl mx-auto px-4 py-4">
          <div className="rounded-lg bg-red-900/50 border border-red-700 p-4 flex gap-3">
            <AlertCircle className="text-red-300 flex-shrink-0" size={20} />
            <p className="text-red-100">{error}</p>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="max-w-7xl mx-auto px-4 py-6">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {[
            { key: 'sent' as const, label: 'Pendientes', icon: '⏳', color: 'orange' },
            { key: 'ready' as const, label: 'Listas', icon: '✓', color: 'green' },
            { key: 'served' as const, label: 'Servidas', icon: '🍽️', color: 'blue' },
            { key: 'all' as const, label: 'Todas', icon: '📋', color: 'gray' },
          ].map(({ key, label, icon, color }) => (
            <button
              key={key}
              onClick={() => { setFilter(key); clearNotifications(); }}
              className={`relative px-4 py-3 rounded-xl font-semibold transition-all transform hover:scale-105 ${
                filter === key
                  ? color === 'orange'
                    ? 'bg-orange-600 text-white shadow-lg shadow-orange-600/50'
                    : color === 'green'
                    ? 'bg-green-600 text-white shadow-lg shadow-green-600/50'
                    : color === 'blue'
                    ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/50'
                    : 'bg-gray-700 text-white shadow-lg'
                  : 'bg-gray-800 text-gray-300 hover:bg-gray-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xl">{icon}</span>
                <span>{label}</span>
                <span className="text-sm font-bold bg-white/20 px-2 py-1 rounded-full">
                  {counts[key]}
                </span>
              </div>
            </button>
          ))}
        </div>
      </div>

      {/* Orders Grid */}
      <div className="max-w-7xl mx-auto px-4 pb-8">
        {filteredOrders.length === 0 ? (
          <div className="text-center py-12">
            <ChefHat className="mx-auto mb-4 text-gray-600" size={64} />
            <p className="text-gray-400 text-lg">No hay órdenes {filter !== 'all' && `en estado "${filter}"`}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredOrders.map((order) => {
              const statusConfig: Record<string, { label: string; color: string; border: string }> = {
                open: { label: 'Abierta', color: 'bg-yellow-900 text-yellow-200', border: 'border-yellow-600' },
                sent: { label: 'En cocina', color: 'bg-orange-900 text-orange-200', border: 'border-orange-600' },
                ready: { label: 'Lista', color: 'bg-green-900 text-green-200', border: 'border-green-600' },
                served: { label: 'Servida', color: 'bg-blue-900 text-blue-200', border: 'border-blue-600' },
                cancelled: { label: 'Cancelada', color: 'bg-red-900 text-red-200', border: 'border-red-600' },
                completed: { label: 'Completada', color: 'bg-emerald-900 text-emerald-200', border: 'border-emerald-600' },
                paid: { label: 'Pagada', color: 'bg-teal-900 text-teal-200', border: 'border-teal-600' },
              }
              const statusConfigDisplay = statusConfig[order.status] || { label: order.status, color: 'bg-gray-800 text-gray-300', border: 'border-gray-600' }

              const elapsed = order.createdAt ? Math.floor((Date.now() - order.createdAt.getTime()) / 60000) : 0

              return (
                <div
                  key={order.id}
                  className={`rounded-2xl border-2 ${statusConfigDisplay.border} bg-gray-800 p-6 shadow-xl`}
                >
                  {/* Header */}
                  <div className="flex justify-between items-start mb-4">
                    <div>
                      <p className="text-3xl font-bold text-white">Cuenta {order.tableNumber}</p>
                      <div className="flex items-center gap-2 mt-1 text-gray-400 text-sm">
                        <Clock size={14} />
                        <span>Hace {elapsed} min</span>
                      </div>
                    </div>
                    <div className={`px-3 py-1 rounded-full text-xs font-bold ${statusConfigDisplay.color}`}>
                      {statusConfigDisplay.label}
                    </div>
                  </div>

                  {/* Items */}
                  <div className="space-y-2 mb-4 border-t border-gray-700 pt-4">
                    {order.items?.map((item, i) => (
                      <div key={i} className="flex justify-between items-center">
                        <div>
                          <p className="text-white font-semibold">{item.productName}</p>
                          <p className="text-xs text-gray-400">${item.unitPrice.toFixed(2)}</p>
                        </div>
                        <div className="bg-blue-600 rounded-full w-10 h-10 flex items-center justify-center">
                          <span className="text-white font-bold text-lg">{item.quantity}</span>
                        </div>
                      </div>
                    )) || <p className="text-gray-400">Sin items</p>}
                  </div>

                  {/* Notes (if any) */}
                  {order.notes && (
                    <div className="mb-4 p-3 bg-amber-900/30 border border-amber-600/50 rounded-lg">
                      <p className="text-amber-200 text-sm font-semibold mb-1">📝 Notas:</p>
                      <p className="text-amber-100 text-sm">{order.notes}</p>
                    </div>
                  )}

                  {/* Actions */}
                  <div className="space-y-2">
                    <button
                      onClick={() => setViewOrder(order)}
                      className="w-full rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-2 transition-colors flex items-center justify-center gap-2"
                    >
                      <Eye size={18} /> Ver Detalles
                    </button>
                    {order.status === 'sent' && (
                      <button
                        onClick={() => handleStatusChange(order.id, 'ready')}
                        className="w-full rounded-lg bg-green-600 hover:bg-green-700 text-white font-semibold py-3 transition-colors"
                      >
                        ✓ Marcar como Lista
                      </button>
                    )}
                    {order.status === 'ready' && (
                      <button
                        onClick={() => handleStatusChange(order.id, 'served')}
                        className="w-full rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-semibold py-3 transition-colors"
                      >
                        🍽️ Marcar como Servida
                      </button>
                    )}
                    {order.status === 'served' && (
                      <div className="text-center py-2 text-gray-400 text-sm">
                        Orden completada
                      </div>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>
      </div>

      {viewOrder && currentUser && (
        <EditOrderModal
          order={viewOrder}
          onClose={() => setViewOrder(null)}
          onSave={async (updatedItems, notes) => {
            await supabaseService.updateOrder(viewOrder.id, {
              items: updatedItems,
              notes,
              lastEditedAt: new Date(),
              lastEditedBy: currentUser.id
            })
            setViewOrder(null)
            alert('✅ Orden actualizada')
          }}
          onCancel={async (reason) => {
            await supabaseService.updateOrder(viewOrder.id, {
              status: 'cancelled',
              cancelReason: reason,
              cancelledBy: currentUser.id,
              cancelledAt: new Date()
            })
            setViewOrder(null)
            alert('✅ Orden cancelada')
          }}
        />
      )}
    </div>
  )
}
