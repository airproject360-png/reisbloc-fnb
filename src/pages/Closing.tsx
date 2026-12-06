import { useState, useEffect } from 'react'
import logger from '@/utils/logger'
import { Navigate } from 'react-router-dom'
import { useAppStore } from '@/store/appStore'
import { usePermissions } from '@/hooks/usePermissions'
import supabaseService, { normalizePaymentBucket } from '@/services/supabaseService'
import { getTenantSettings, FRIENDS_AND_FAMILY_DISCOUNT_PERCENT } from '@/config/tenantConfig'
import {
  getBusinessDateString,
  getBusinessDayRange,
  getBusinessTimeInfo,
  CLOSING_SCHEDULE_LABEL,
  formatBusinessDateTime,
  formatBusinessTime,
} from '@/utils/timezone'
import {
  DollarSign,
  Check,
  AlertCircle,
  Loader,
  Printer,
  Mail,
  Sparkles,
  Calendar,
  Clock,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react'
import AIAssistantModal from '@/components/ui/AIAssistantModal'

import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from 'recharts'

export default function Closing() {
  const { currentUser } = useAppStore()
  const { isAdmin } = usePermissions()
  const tenant = getTenantSettings()

  const [loading, setLoading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [closingData, setClosingData] = useState<any>(null)
  const [employeeMetrics, setEmployeeMetrics] = useState<any[]>([])
  const [discountLogs, setDiscountLogs] = useState<any[]>([])
  const [confirmed, setConfirmed] = useState(false)
  const [notes, setNotes] = useState('')
  const [showAIModal, setShowAIModal] = useState(false)
  const [selectedDate, setSelectedDate] = useState<string>(() => getBusinessDateString())
  const [existingClosings, setExistingClosings] = useState<any[]>([])
  const [timeInfo, setTimeInfo] = useState(() => getBusinessTimeInfo())

  useEffect(() => {
    const timer = setInterval(() => setTimeInfo(getBusinessTimeInfo()), 30000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    loadClosingData(selectedDate)
  }, [selectedDate])

  const loadClosingData = async (targetDateStr?: string) => {
    setLoading(true)
    try {
      // Rango completo del día comercial en America/Mexico_City (00:00:00 a 23:59:59.999)
      // Corrige el corte prematuro a las 6:00 PM causado por usar UTC
      const { dateStr, startDate, endDate } = getBusinessDayRange(targetDateStr || selectedDate)

      // Obtener ventas, logs de descuentos y cierres guardados del día desde Supabase
      const [sales, rawDiscountLogs, closings] = await Promise.all([
        supabaseService.getSalesByDateRange(startDate, endDate),
        supabaseService.getDiscountLogsByDateRange(startDate, endDate),
        supabaseService.getClosings(dateStr, dateStr),
      ])

      setExistingClosings(closings || [])

      const totalDiscounts = (rawDiscountLogs || []).reduce((sum: number, log: any) => {
        const changes = log.changes || {}
        const disc = Number(changes.discountAmount || (changes.difference ? Math.abs(changes.difference) : 0) || 0)
        return sum + Math.abs(disc)
      }, 0)

      setDiscountLogs(rawDiscountLogs || [])

      // Métricas generales de cierre
      const metrics = sales.reduce(
        (acc: any, sale: any) => {
          const total = Number(sale.total || 0)
          const tip = Number(sale.tip_amount || sale.tip || 0)
          acc.totalSales += total
          acc.totalTips += tip
          acc.transactionCount += 1
          const bucket = normalizePaymentBucket(sale.payment_method || sale.paymentMethod)
          if (bucket === 'cash') acc.totalCash += total
          else if (bucket === 'digital') acc.totalDigital += total
          else if (bucket === 'clip') acc.totalClip += total
          return acc
        },
        {
          totalSales: 0,
          totalCash: 0,
          totalDigital: 0,
          totalClip: 0,
          totalTips: 0,
          totalDiscounts,
          discountCount: (rawDiscountLogs || []).length,
          transactionCount: 0,
          averageTicket: 0,
        }
      )
      metrics.totalDiscounts = totalDiscounts
      metrics.discountCount = (rawDiscountLogs || []).length
      metrics.averageTicket = metrics.transactionCount
        ? metrics.totalSales / metrics.transactionCount
        : 0

      // Métricas por empleado
      const users = await supabaseService.getAllUsers()
      const byUser: Record<string, any> = {}
      users.forEach(u => {
        byUser[u.id] = {
          userId: u.id,
          userName: (u as any).username || (u as any).name || 'Usuario',
          role: u.role,
          salesCount: 0,
          totalSales: 0,
          totalTips: 0,
          averageTicket: 0,
          averageTip: 0,
        }
      })
      sales.forEach((sale: any) => {
        const uid = sale.waiter_id || sale.saleBy
        if (uid && byUser[uid]) {
          byUser[uid].salesCount += 1
          byUser[uid].totalSales += Number(sale.total || 0)
          byUser[uid].totalTips += Number(sale.tip_amount || sale.tip || 0)
        }
      })
      const employees = Object.values(byUser)
        .filter((m: any) => m.salesCount > 0)
        .map((m: any) => ({
          ...m,
          averageTicket: m.salesCount ? m.totalSales / m.salesCount : 0,
          averageTip: m.salesCount ? m.totalTips / m.salesCount : 0,
        }))
        .sort((a: any, b: any) => b.totalSales - a.totalSales)

      setClosingData(metrics)
      setEmployeeMetrics(employees)
    } catch (error) {
      logger.error('closing', 'Error loading closing data', error as any)
    } finally {
      setLoading(false)
    }
  }

  const handleSubmitClosing = async () => {
    if (!confirmed) {
      alert('Por favor confirma el cierre de caja')
      return
    }

    setSubmitting(true)
    try {
      const closingRecord = {
        date: selectedDate,
        closedBy: currentUser?.id || '',
        closedAt: new Date(),
        totalSales: closingData?.totalSales || 0,
        totalCash: closingData?.totalCash || 0,
        totalCard: closingData?.totalClip || 0,
        totalDigital: closingData?.totalDigital || 0,
        totalTips: closingData?.totalTips || 0,
        ordersCount: closingData?.transactionCount || 0,
        salesCount: closingData?.transactionCount || 0,
        employeeMetrics,
        paymentMethods: {
          cash: closingData?.totalCash || 0,
          card: closingData?.totalClip || 0,
          digital: closingData?.totalDigital || 0,
        },
        notes,
        status: 'closed',
      }

      await supabaseService.saveClosing(closingRecord)
      
      alert('✅ Cierre de caja guardado exitosamente')
      setConfirmed(false)
      setNotes('')
      loadClosingData(selectedDate)
    } catch (error) {
      logger.error('closing', 'Error submitting closing', error as any)
      alert('❌ Error al guardar el cierre de caja: ' + ((error as any)?.message || ''))
    } finally {
      setSubmitting(false)
    }
  }

  const handlePrintClosing = () => {
    const printContent = generatePrintHTML()
    const printWindow = window.open('', '_blank')
    if (printWindow) {
      printWindow.document.write(printContent)
      printWindow.document.close()
      printWindow.onload = () => {
        printWindow.print()
      }
    }
  }

  const handleSendEmail = async () => {
    if (!currentUser?.email) {
      alert('⚠️ No hay correo registrado en tu perfil')
      return
    }

    try {
      const response = await fetch('/.netlify/functions/sendClosingEmail', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: currentUser.email,
          username: currentUser.username,
          closingData,
          employeeMetrics,
          notes,
          date: selectedDate,
        }),
      })

      if (response.ok) {
        alert('✅ Correo enviado exitosamente')
      } else {
        alert('❌ Error al enviar el correo')
      }
    } catch (error) {
      logger.error('closing', 'Error sending email', error as any)
      alert('❌ Error de conexión al enviar correo')
    }
  }

  const generatePrintHTML = () => {
    const total = closingData?.totalSales || 0
    const discounts = closingData?.totalDiscounts || 0
    const tips = tenant.enableTips ? (closingData?.totalTips || 0) : 0
    const grossTotal = total + discounts
    const toDeposit = total + (tenant.enableTips ? tips : 0)

    return `
      <!DOCTYPE html>
      <html>
      <head>
        <meta charset="UTF-8">
        <title>Cierre de Caja - ${selectedDate}</title>
        <style>
          body { font-family: 'Courier New', monospace; margin: 0; padding: 20px; background: white; }
          .receipt { max-width: 400px; margin: 0 auto; border: 1px solid #000; padding: 20px; }
          .header { text-align: center; border-bottom: 2px dashed #000; padding-bottom: 10px; margin-bottom: 10px; }
          .header h1 { margin: 0; font-size: 18px; }
          .header p { margin: 5px 0; font-size: 12px; }
          .section { margin: 15px 0; border-bottom: 1px dashed #000; padding-bottom: 10px; }
          .line { display: flex; justify-content: space-between; font-size: 12px; margin: 5px 0; }
          .line strong { font-weight: bold; }
          .total-line { font-size: 14px; font-weight: bold; margin-top: 10px; }
          .employee-table { width: 100%; font-size: 11px; border-collapse: collapse; }
          .employee-table th { border-bottom: 1px solid #000; padding: 5px; text-align: left; }
          .employee-table td { padding: 5px; border-bottom: 1px dotted #ccc; }
          .footer { text-align: center; margin-top: 20px; font-size: 10px; }
          @media print { body { margin: 0; padding: 0; } .receipt { border: none; margin: 0; padding: 0; } }
        </style>
      </head>
      <body>
        <div class="receipt">
          <div class="header">
            <h1>🏪 ${tenant.clientName}</h1>
            <p>CIERRE DE CAJA OFICIAL</p>
            <p>${selectedDate} · ${formatBusinessDateTime(new Date(), { dateStyle: 'medium', timeStyle: 'short' })}</p>
            <p>Cajero: ${currentUser?.username || 'Caja'}</p>
          </div>

          <div class="section">
            <div class="line">
              <span>Venta Bruta:</span>
              <strong>$${grossTotal.toFixed(2)}</strong>
            </div>
            ${discounts > 0 ? `
            <div class="line" style="color: #b45309;">
              <span>Descuentos (F&F / Cortesías):</span>
              <strong>-$${discounts.toFixed(2)}</strong>
            </div>` : ''}
            <div class="line">
              <span>Total Ventas Netas:</span>
              <strong>$${total.toFixed(2)}</strong>
            </div>
            ${tenant.enableTips ? `
            <div class="line">
              <span>Propinas:</span>
              <strong>+$${tips.toFixed(2)}</strong>
            </div>` : ''}
            <div class="line total-line">
              <span>A DEPOSITAR:</span>
              <span>$${toDeposit.toFixed(2)}</span>
            </div>
          </div>

          ${discountLogs && discountLogs.length > 0 ? `
          <div class="section">
            <strong>DESCUENTOS OTORGADOS (${discountLogs.length})</strong>
            ${discountLogs.map((log: any) => {
              const ch = log.changes || {}
              const amt = Number(ch.discountAmount || (ch.difference ? Math.abs(ch.difference) : 0) || 0)
              const pct = ch.discountPercentage ?? FRIENDS_AND_FAMILY_DISCOUNT_PERCENT
              const reas = ch.reason || (log.action === 'DISCOUNT_APPLIED' ? `Friends & Family ${pct}%` : 'Ajuste')
              const loc = ch.location || `Mesa ${ch.tableNumber || ''}`
              return `
                <div class="line" style="font-size: 11px;">
                  <span>${loc} (${reas}):</span>
                  <strong>-$${amt.toFixed(2)}</strong>
                </div>
              `
            }).join('')}
          </div>
          ` : ''}

          <div class="section">
            <strong>DESGLOSE DE PAGOS</strong>
            <div class="line">
              <span>Efectivo:</span>
              <span>$${(closingData?.totalCash || 0).toFixed(2)}</span>
            </div>
            <div class="line">
              <span>Digital / Transf:</span>
              <span>$${(closingData?.totalDigital || 0).toFixed(2)}</span>
            </div>
            <div class="line">
              <span>Tarjeta / CLIP:</span>
              <span>$${(closingData?.totalClip || 0).toFixed(2)}</span>
            </div>
          </div>

          <div class="section">
            <strong>MÉTRICAS</strong>
            <div class="line">
              <span>Transacciones:</span>
              <span>${closingData?.transactionCount || 0}</span>
            </div>
            <div class="line">
              <span>Ticket Promedio:</span>
              <span>$${(closingData?.averageTicket || 0).toFixed(2)}</span>
            </div>
          </div>

          ${employeeMetrics && employeeMetrics.length > 0 ? `
          <div class="section">
            <strong>DESEMPEÑO DE COLABORADORES</strong>
            <table class="employee-table">
              <thead>
                <tr>
                  <th>Colaborador</th>
                  <th>Ventas</th>
                  ${tenant.enableTips ? '<th>Propinas</th>' : ''}
                </tr>
              </thead>
              <tbody>
                ${employeeMetrics.map(emp => `
                  <tr>
                    <td>${emp.userName}</td>
                    <td>$${emp.totalSales.toFixed(2)}</td>
                    ${tenant.enableTips ? `<td>$${emp.totalTips.toFixed(2)}</td>` : ''}
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
          ` : ''}

          ${notes ? `
          <div class="section">
            <strong>NOTAS:</strong>
            <p style="font-size: 11px; margin: 5px 0;">${notes}</p>
          </div>
          ` : ''}

          <div class="footer">
            <p>Documento generado automáticamente por Reisbloc F&B · reisbloc.com</p>
            <p>${formatBusinessTime(new Date())} (Hora Centro México)</p>
          </div>
        </div>
      </body>
      </html>
    `
  }

  if (!isAdmin) {
    return <Navigate to="/pos" replace />
  }

  if (loading) {
    return (
      <div className="page-shell bg-[color:var(--bg-canvas)] flex items-center justify-center">
        <div className="text-center">
          <Loader size={48} className="animate-spin text-teal-700 mx-auto mb-4" />
          <p className="text-slate-600">Cargando datos de cierre...</p>
        </div>
      </div>
    )
  }

  const COLORS = ['#0f766e', '#0f172a', '#b45309']

  return (
    <div className="min-h-screen bg-slate-900 p-6">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-wrap justify-between items-center gap-4">
          <div>
            <h1 className="text-3xl font-bold text-white">Cierre de Caja</h1>
            <p className="text-slate-400 mt-1">
              Cierre diario y balance de operaciones · {tenant.clientName}
            </p>
            <div className="flex flex-wrap items-center gap-2 mt-2 text-xs">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-800 border border-slate-700 text-teal-300 font-semibold">
                <Clock size={13} />
                Hora México: {timeInfo.formattedTime}
              </span>
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-950/60 border border-amber-500/30 text-amber-300 font-semibold">
                Cierre programado: {CLOSING_SCHEDULE_LABEL}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-2 bg-slate-800 border border-slate-700 rounded-lg px-3 py-1.5">
              <Calendar size={16} className="text-teal-400" />
              <input
                type="date"
                value={selectedDate}
                max={timeInfo.dateStr}
                onChange={(e) => setSelectedDate(e.target.value)}
                className="bg-transparent text-white text-sm font-semibold outline-none"
              />
              {selectedDate !== timeInfo.dateStr && (
                <button
                  type="button"
                  onClick={() => setSelectedDate(timeInfo.dateStr)}
                  className="text-xs text-amber-400 hover:text-amber-300 font-bold ml-1"
                >
                  Hoy
                </button>
              )}
            </div>
            <button
              onClick={() => loadClosingData(selectedDate)}
              className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-sm font-medium transition-colors"
              title="Actualizar datos del día"
            >
              <RefreshCw size={16} />
              <span className="hidden sm:inline">Actualizar</span>
            </button>
            <button
              onClick={() => setShowAIModal(true)}
              className="flex items-center gap-2 px-4 py-2 bg-gradient-to-r from-amber-600 to-amber-700 hover:from-amber-700 hover:to-amber-800 text-white rounded-lg font-medium transition-all shadow-md active:scale-95"
            >
              <Sparkles size={18} />
              <span>Auditoría IA</span>
            </button>
            <button
              onClick={handlePrintClosing}
              className="flex items-center gap-2 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-lg font-medium transition-colors"
            >
              <Printer size={18} />
              <span>Imprimir Ticket</span>
            </button>
            <button
              onClick={handleSendEmail}
              className="flex items-center gap-2 px-4 py-2 bg-teal-600 hover:bg-teal-700 text-white rounded-lg font-medium transition-colors"
            >
              <Mail size={18} />
              <span>Enviar por Correo</span>
            </button>
          </div>
        </div>

        {/* Estado del cierre diario (Horario 8:00 PM America/Mexico_City) */}
        {existingClosings.length > 0 ? (
          <div className="bg-emerald-950/60 border border-emerald-500/40 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-emerald-200">
            <div className="flex items-center gap-3">
              <CheckCircle2 size={22} className="text-emerald-400 shrink-0" />
              <div className="text-sm">
                <p className="font-bold text-white">
                  Cierre Z registrado para el {selectedDate}
                </p>
                <p className="text-xs text-emerald-300">
                  Último cierre guardado a las {formatBusinessTime(existingClosings[0].closedAt || new Date())} · Total reportado: ${Number(existingClosings[0].totalSales || 0).toFixed(2)} MXN
                </p>
              </div>
            </div>
          </div>
        ) : selectedDate === timeInfo.dateStr && timeInfo.isClosingTimeReached ? (
          <div className="bg-amber-950/60 border border-amber-500/50 rounded-2xl p-4 flex items-center gap-3 text-amber-200">
            <Clock size={22} className="text-amber-400 shrink-0 animate-pulse" />
            <div className="text-sm">
              <p className="font-bold text-amber-300">
                Hora de cierre alcanzada ({CLOSING_SCHEDULE_LABEL} · Hora Centro México)
              </p>
              <p className="text-xs text-amber-100/80">
                Verifica el desglose de efectivo, tarjeta y transferencias del día y confirma abajo para registrar el Cierre de Caja.
              </p>
            </div>
          </div>
        ) : null}

        {/* Summary Cards */}
        {closingData && (
          <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-4">
            <div className="bg-gradient-to-br from-emerald-600 to-teal-700 rounded-2xl p-6 text-white shadow-lg">
              <p className="text-white/80 text-sm font-medium">Venta Neta</p>
              <p className="text-3xl font-bold mt-2">${closingData.totalSales?.toFixed(2)}</p>
            </div>
            <div className="bg-gradient-to-br from-amber-700 via-amber-800 to-stone-800 rounded-2xl p-6 text-white shadow-lg border border-amber-500/30">
              <div className="flex items-center justify-between">
                <p className="text-amber-200 text-sm font-medium">Descuentos (F&F)</p>
                <span className="text-[10px] uppercase font-bold bg-amber-950 px-2 py-0.5 rounded-full border border-amber-500/40 text-amber-300">
                  {closingData.discountCount || 0} cortesías
                </span>
              </div>
              <p className="text-3xl font-black mt-2 text-amber-300">-${(closingData.totalDiscounts || 0).toFixed(2)}</p>
            </div>
            <div className="bg-gradient-to-br from-slate-800 to-slate-600 rounded-2xl p-6 text-white shadow-lg">
              <p className="text-white/80 text-sm font-medium">Comandas Emitidas</p>
              <p className="text-3xl font-bold mt-2">{closingData.transactionCount || 0}</p>
            </div>
            {tenant.enableTips ? (
              <div className="bg-gradient-to-br from-teal-700 to-cyan-700 rounded-2xl p-6 text-white shadow-lg">
                <p className="text-white/80 text-sm font-medium">Propinas</p>
                <p className="text-3xl font-bold mt-2">${closingData.totalTips?.toFixed(2)}</p>
              </div>
            ) : (
              <div className="bg-gradient-to-br from-teal-700 to-cyan-700 rounded-2xl p-6 text-white shadow-lg">
                <p className="text-white/80 text-sm font-medium">Efectivo en Caja</p>
                <p className="text-3xl font-bold mt-2">${(closingData.totalCash || 0).toFixed(2)}</p>
              </div>
            )}
            <div className="bg-gradient-to-br from-stone-700 to-slate-800 rounded-2xl p-6 text-white shadow-lg">
              <p className="text-white/80 text-sm font-medium">Ticket Promedio</p>
              <p className="text-3xl font-bold mt-2">${closingData.averageTicket?.toFixed(2)}</p>
            </div>
          </div>
        )}

        {/* Payment Breakdown */}
        {closingData && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Payment Methods Chart */}
            <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
              <h3 className="text-xl font-bold text-slate-900 mb-4">Métodos de Pago</h3>
              <ResponsiveContainer width="100%" height={250}>
                <PieChart>
                  <Pie
                    data={[
                      { name: 'Efectivo', value: closingData.totalCash || 0 },
                      { name: 'Transferencia', value: closingData.totalDigital || 0 },
                      { name: 'Tarjeta', value: closingData.totalClip || 0 },
                    ].filter(p => p.value > 0)}
                    dataKey="value"
                    nameKey="name"
                    cx="50%"
                    cy="50%"
                    outerRadius={80}
                    label={({ name, percent = 0 }) => `${name} ${(percent * 100).toFixed(0)}%`}
                  >
                    {COLORS.map((color, index) => (
                      <Cell key={`cell-${index}`} fill={color} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(value: any) => `$${typeof value === 'number' ? value.toFixed(2) : value}`} />
                </PieChart>
              </ResponsiveContainer>
            </div>

            {/* Financial Summary */}
            <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-4">
              <h3 className="text-xl font-bold text-slate-900">Resumen Financiero</h3>
              <div className="space-y-3">
                <div className="flex justify-between items-center py-3 border-b border-gray-200">
                  <span className="text-gray-700 font-medium">Venta Bruta Total</span>
                  <span className="text-lg font-semibold text-slate-800">${((closingData.totalSales || 0) + (closingData.totalDiscounts || 0)).toFixed(2)}</span>
                </div>
                <div className="flex justify-between items-center py-3 border-b border-gray-200">
                  <span className="text-gray-700 font-medium">Descuentos Friends & Family / Cortesías ({closingData.discountCount || 0})</span>
                  <span className="text-lg font-semibold text-amber-700">-${(closingData.totalDiscounts || 0).toFixed(2)}</span>
                </div>
                <div className="flex justify-between items-center py-3 border-b border-gray-200">
                  <span className="text-gray-700 font-bold">Total Venta Neta</span>
                  <span className="text-lg font-black text-emerald-700">${(closingData.totalSales || 0).toFixed(2)}</span>
                </div>
                {tenant.enableTips && (
                  <div className="flex justify-between items-center py-3 border-b border-slate-200">
                    <span className="text-slate-700">Propinas</span>
                    <span className="text-lg font-semibold text-emerald-700">+${(closingData.totalTips || 0).toFixed(2)}</span>
                  </div>
                )}
                <div className="flex justify-between items-center py-4 bg-gradient-to-r from-slate-50 to-emerald-50 rounded-lg p-4 border border-slate-200">
                  <span className="font-bold text-slate-900">Total a Depositar</span>
                  <span className="text-2xl font-bold text-slate-900">
                    ${((closingData.totalSales || 0) + (tenant.enableTips ? (closingData.totalTips || 0) : 0)).toFixed(2)}
                  </span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Employee Metrics */}
        {employeeMetrics && employeeMetrics.length > 0 && (
          <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
              <h3 className="text-xl font-bold text-slate-900 mb-4">Desempeño de Personal</h3>
            <ResponsiveContainer width="100%" height={300}>
              <BarChart data={employeeMetrics}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="userName" stroke="#64748b" />
                  <YAxis stroke="#64748b" />
                <Tooltip
                    contentStyle={{ backgroundColor: '#fff', border: '1px solid #e2e8f0', borderRadius: '8px' }}
                  formatter={(value: any) => `$${value.toFixed(2)}`}
                />
                <Legend />
                  <Bar dataKey="totalSales" name="Ventas" fill="#0f172a" />
                  {tenant.enableTips && <Bar dataKey="totalTips" name="Propinas" fill="#0f766e" />}
              </BarChart>
            </ResponsiveContainer>

            {/* Employee Table */}
            <div className="overflow-x-auto mt-6">
              <table className="w-full">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="px-6 py-3 text-left text-sm font-semibold text-slate-700">Colaborador</th>
                    <th className="px-6 py-3 text-right text-sm font-semibold text-slate-700">Ventas</th>
                    <th className="px-6 py-3 text-right text-sm font-semibold text-slate-700">Comandas</th>
                    {tenant.enableTips && <th className="px-6 py-3 text-right text-sm font-semibold text-slate-700">Propinas</th>}
                    <th className="px-6 py-3 text-right text-sm font-semibold text-slate-700">Total Vendido</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {employeeMetrics.map((emp: any) => (
                    <tr key={emp.userId} className="hover:bg-slate-50">
                      <td className="px-6 py-4 font-medium text-slate-900">{emp.userName}</td>
                      <td className="px-6 py-4 text-right font-semibold text-emerald-700">${emp.totalSales.toFixed(2)}</td>
                      <td className="px-6 py-4 text-right text-slate-700">{emp.salesCount}</td>
                      {tenant.enableTips && <td className="px-6 py-4 text-right text-amber-700 font-semibold">${emp.totalTips.toFixed(2)}</td>}
                      <td className="px-6 py-4 text-right text-lg font-bold text-slate-900">
                        ${emp.totalSales.toFixed(2)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Descuentos & Cortesías Auditados del Día */}
        {discountLogs && discountLogs.length > 0 && (
          <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-xl font-bold text-slate-900 flex items-center gap-2">
                  <span>🎁 Descuentos & Cortesías del Día</span>
                  <span className="text-xs font-bold text-amber-900 bg-amber-100 border border-amber-300 px-2.5 py-0.5 rounded-full">
                    {discountLogs.length} aplicados
                  </span>
                </h3>
                <p className="text-xs text-slate-500 mt-1">Registro de auditoría de descuentos Friends & Family y ajustes de venta</p>
              </div>
              <div className="text-right">
                <span className="text-xs font-bold text-slate-500 block">Total Descontado en Caja:</span>
                <span className="text-xl font-black text-rose-600">
                  -${(closingData?.totalDiscounts || 0).toFixed(2)} MXN
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-100 text-slate-700">
                  <tr>
                    <th className="px-4 py-3 text-left font-bold">Hora</th>
                    <th className="px-4 py-3 text-left font-bold">Mesa / Ubicación</th>
                    <th className="px-4 py-3 text-left font-bold">Tipo / Motivo</th>
                    <th className="px-4 py-3 text-left font-bold">Autorizado Por</th>
                    <th className="px-4 py-3 text-right font-bold">Subtotal Original</th>
                    <th className="px-4 py-3 text-right font-bold text-rose-600">Descuento</th>
                    <th className="px-4 py-3 text-right font-bold text-emerald-800">Total Cobrado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {discountLogs.map((log: any) => {
                    const changes = log.changes || {}
                    const disc = Number(changes.discountAmount || (changes.difference ? Math.abs(changes.difference) : 0) || 0)
                    const orig = Number(changes.originalTotal || 0)
                    const finalTot = Number(changes.adjustedTotal || (orig - disc))
                    const pct = changes.discountPercentage ?? FRIENDS_AND_FAMILY_DISCOUNT_PERCENT
                    const reason = changes.reason || (log.action === 'DISCOUNT_APPLIED' ? `Descuento Friends & Family (${pct}%)` : 'Ajuste de comanda')
                    const user = changes.authorizedBy || log.user_id || 'Personal'
                    const loc = changes.location || `Mesa ${changes.tableNumber || ''}`
                    const time = log.created_at ? formatBusinessTime(log.created_at) : '--:--'

                    return (
                      <tr key={log.id} className="hover:bg-amber-50/50">
                        <td className="px-4 py-3 font-mono text-slate-500">{time}</td>
                        <td className="px-4 py-3 font-bold text-slate-900">{loc}</td>
                        <td className="px-4 py-3">
                          <span className="font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-lg inline-block">
                            {reason}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-slate-700 font-medium">{user} ({changes.role || 'Caja'})</td>
                        <td className="px-4 py-3 text-right font-mono text-slate-500">${orig.toFixed(2)}</td>
                        <td className="px-4 py-3 text-right font-mono font-black text-rose-600">-${disc.toFixed(2)}</td>
                        <td className="px-4 py-3 text-right font-mono font-black text-emerald-700">${finalTot.toFixed(2)}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Notes Section */}
        <div className="bg-white p-6 rounded-2xl shadow-sm border border-slate-200">
          <h3 className="text-lg font-bold text-slate-900 mb-4">Notas del Cierre</h3>
          <textarea
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Ej: Descrepancia en caja, cliente reclamo, etc."
            className="w-full px-4 py-3 border-2 border-slate-200 rounded-lg focus:border-teal-600 focus:outline-none resize-none"
            rows={4}
          />
        </div>

        {/* Confirmation Section */}
        <div className="surface-muted rounded-2xl border-2 border-amber-200 p-6 space-y-4">
          <div className="flex items-start gap-3">
            <div className="w-6 h-6 rounded-full bg-amber-700 text-white flex items-center justify-center flex-shrink-0 mt-1">
              <AlertCircle size={16} />
            </div>
            <div>
              <h3 className="font-bold text-slate-900">Confirmación de Cierre</h3>
              <p className="text-slate-700 text-sm mt-1">Al confirmar, este cierre de caja se registrará permanentemente en el sistema.</p>
            </div>
          </div>

          <label className="flex items-center gap-3 p-4 bg-white rounded-lg border-2 border-amber-200 cursor-pointer hover:bg-amber-50">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(e) => setConfirmed(e.target.checked)}
              className="w-5 h-5 rounded accent-amber-700"
            />
            <span className="font-semibold text-slate-900">
              Confirmo que todos los datos son correctos y autorizo el cierre de caja
            </span>
          </label>

          {/* Action Buttons */}
          <div className="flex gap-4 pt-4 flex-wrap">
            <button
              onClick={handleSubmitClosing}
              disabled={!confirmed || submitting}
              className="flex-1 min-w-[200px] bg-gradient-to-r from-slate-900 to-amber-800 hover:brightness-110 disabled:from-gray-400 disabled:to-gray-400 text-white font-bold py-3 rounded-xl transition-all flex items-center justify-center gap-2"
            >
              {submitting ? (
                <>
                  <Loader size={20} className="animate-spin" />
                  Procesando...
                </>
              ) : (
                <>
                  <Check size={20} />
                  Completar Cierre
                </>
              )}
            </button>
            <button
              onClick={handlePrintClosing}
              className="px-6 bg-teal-700 hover:bg-teal-800 text-white font-semibold py-3 rounded-xl transition-all flex items-center gap-2"
            >
              <Printer size={20} />
              <span className="hidden md:inline">Imprimir</span>
            </button>
            <button
              onClick={handleSendEmail}
              className="px-6 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold py-3 rounded-xl transition-all flex items-center gap-2"
            >
              <Mail size={20} />
              <span className="hidden md:inline">Enviar por Correo</span>
            </button>
            <button
              onClick={() => loadClosingData(selectedDate)}
              className="px-6 bg-slate-200 hover:bg-slate-300 text-slate-900 font-semibold py-3 rounded-xl transition-all"
            >
              Recargar
            </button>
          </div>
        </div>
      </div>

      <AIAssistantModal 
        isOpen={showAIModal} 
        onClose={() => setShowAIModal(false)} 
        closingData={closingData}
      />
    </div>
  )
}
