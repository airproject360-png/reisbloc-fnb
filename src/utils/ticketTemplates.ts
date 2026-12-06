import { LOCALITO_TICKET_LOGO_BASE64 } from './ticketLogo'
import { TenantSettings } from '@/config/tenantConfig'
import { formatBusinessDateTime } from '@/utils/timezone'

export interface TicketItem {
  quantity: number
  productName: string
  unitPrice: number
  notes?: string
}

export interface TicketOptions {
  title?: string
  ticketFolio: string
  locationLabel: string
  dateStr?: string
  cashierName?: string
  customNotes?: string
  items?: TicketItem[]
  subtotal?: number
  cardFee?: number
  discountAmount?: number
  discountType?: string
  discountName?: string
  adjustmentReason?: string
  finalTotal: number
  paymentMethod?: string
  cashReceived?: number
  changeAmount?: number
  tenant?: TenantSettings
  isReprint?: boolean
  revision?: number
  editReason?: string
  width?: number // 80mm por defecto para tickets de cobro; soporta 58mm
}

const THERMAL_FONT_STACK = "'Arial Black', 'Segoe UI', Roboto, Helvetica, Arial, sans-serif"
const THERMAL_MONO_STACK = "'Consolas', 'Courier New', monospace"

/**
 * Renderiza el encabezado del ticket con el logo oficial centrado en alta resolución
 * y la insignia de tipo de comprobante en alto contraste térmico.
 */
export function renderTicketHeader(options: {
  title: string
  tenant?: TenantSettings
  width?: number
}): string {
  const isLocalito = options.tenant?.isLocalito ?? true
  const logoSrc = isLocalito ? LOCALITO_TICKET_LOGO_BASE64 : (options.tenant?.logoUrl || '')
  const is80 = (options.width ?? 80) >= 70
  const logoWidth = is80 ? '54mm' : '42mm'

  return `
    <div style="text-align:center;margin-bottom:${is80 ? '10px' : '7px'};color:#000;">
      ${logoSrc ? `
        <img 
          src="${logoSrc}" 
          alt="${options.tenant?.clientName || 'LOCALITO'}" 
          style="display:block;margin:0 auto 5px auto;width:${logoWidth};max-width:90%;height:auto;object-fit:contain;filter:contrast(1.35);" 
        />
      ` : `
        <div style="font-weight:900;font-size:${is80 ? '20px' : '16px'};letter-spacing:1.2px;text-transform:uppercase;color:#000;">
          ${options.tenant?.clientName || 'LOCALITO'}
        </div>
        <div style="font-size:${is80 ? '11px' : '9.5px'};font-weight:900;letter-spacing:0.6px;text-transform:uppercase;margin-top:1px;color:#000;">
          ${options.tenant?.clientTagline || 'GUISOS & BARRA FRÍA'}
        </div>
      `}
      ${logoSrc && (options.tenant?.clientTagline || isLocalito) ? `
        <div style="font-size:${is80 ? '10.5px' : '8.5px'};font-weight:900;letter-spacing:1.2px;text-transform:uppercase;color:#000;margin-bottom:4px;">
          ${options.tenant?.clientTagline || 'GUISOS & BARRA FRÍA'}
        </div>
      ` : ''}
      <div style="display:inline-block;font-size:${is80 ? '11.5px' : '9.5px'};font-weight:900;letter-spacing:1.2px;text-transform:uppercase;padding:${is80 ? '3.5px 14px' : '2.5px 10px'};border:2.5px solid #000;border-radius:5px;margin-top:2px;color:#000;background:#fff;">
        ${options.title}
      </div>
    </div>
  `
}

/**
 * Renderiza el pie de página con agradecimiento y el banner oficial de Reisbloc AI en negro sólido.
 */
export function renderTicketFooter(width: number = 80): string {
  const is80 = width >= 70
  return `
    <!-- Footer Agradecimiento & Powered by Reisbloc -->
    <div style="margin-top:${is80 ? '12px' : '9px'};text-align:center;color:#000;">
      <div style="font-size:${is80 ? '13px' : '11.5px'};font-weight:900;letter-spacing:0.6px;">¡GRACIAS POR SU PREFERENCIA!</div>
      <div style="font-size:${is80 ? '10.5px' : '8.5px'};font-weight:800;color:#000;margin-top:2px;">¡Esperamos verte pronto de nuevo!</div>

      <!-- Banner Oficial Reisbloc IA -->
      <div style="margin-top:${is80 ? '10px' : '7px'};padding:${is80 ? '7px 6px' : '5px 4px'};border:2px solid #000;border-radius:6px;background:#ffffff;text-align:center;color:#000;">
        <div style="font-size:${is80 ? '10.5px' : '9.5px'};font-weight:900;letter-spacing:1px;text-transform:uppercase;">
          ⚡ POWERED BY REISBLOC
        </div>
        <div style="font-size:${is80 ? '9.5px' : '8px'};font-weight:800;margin-top:2px;color:#000;line-height:1.25;">
          Integra el poder de la IA en tu negocio
        </div>
        <div style="font-size:${is80 ? '10px' : '9px'};font-weight:900;margin-top:3px;letter-spacing:0.5px;text-decoration:underline;">
          Visítanos & Contacto: reisbloc.com
        </div>
      </div>
    </div>
  `
}

/**
 * Genera el documento HTML completo del ticket de venta o cuenta de consumo.
 * Optimizado para impresión térmica de alta nitidez (100% negro sólido y negritas).
 */
export function buildTicketHTML(options: TicketOptions): string {
  const {
    title = 'TICKET DE COMPRA',
    ticketFolio,
    locationLabel,
    dateStr = formatBusinessDateTime(new Date()),
    cashierName = 'Personal de Servicio',
    customNotes,
    items = [],
    subtotal,
    cardFee = 0,
    discountAmount = 0,
    discountType,
    discountName,
    adjustmentReason,
    finalTotal,
    paymentMethod,
    cashReceived,
    changeAmount,
    tenant,
    isReprint = false,
    revision,
    editReason,
    width = 80,
  } = options

  const is80 = width >= 70
  const printableMm = is80 ? 72 : 48
  const isAmended = Boolean(revision && revision > 1)
  const computedSubtotal = subtotal ?? items.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0)
  const isAdjusted = Boolean(adjustmentReason && adjustmentReason.trim())

  let methodLabel = ''
  if (paymentMethod) {
    const p = paymentMethod.toLowerCase()
    if (p === 'card' || p === 'tarjeta' || p === 'clip') methodLabel = 'TARJETA (TERMINAL)'
    else if (p === 'transfer' || p === 'spei' || p === 'transferencia' || p === 'digital') methodLabel = 'TRANSFERENCIA SPEI'
    else if (p === 'cash' || p === 'efectivo') methodLabel = 'EFECTIVO'
    else methodLabel = paymentMethod.toUpperCase()
  }

  return `
    <div style="width:${printableMm}mm;max-width:100%;margin:0 auto;padding:${is80 ? '3mm 2mm' : '2mm 1.5mm'};font-family:${THERMAL_FONT_STACK};font-size:${is80 ? '12.5px' : '11px'};font-weight:800;line-height:1.32;color:#000;background:#fff;box-sizing:border-box;">
      ${renderTicketHeader({ title, tenant, width })}

      ${isAmended ? `
        <div style="border:2.5px solid #000;border-radius:5px;padding:5px 6px;margin:6px 0;text-align:center;font-size:${is80 ? '11px' : '9px'};font-weight:900;letter-spacing:0.6px;background:#fff;color:#000;">
          *** TICKET CORREGIDO (REV. ${revision}) ***
          <div style="font-weight:800;font-size:${is80 ? '9.5px' : '8px'};margin-top:2px;">CORREGIDO: ${formatBusinessDateTime(new Date())}</div>
          ${editReason ? `<div style="font-weight:800;font-size:${is80 ? '9.5px' : '8px'};margin-top:1px;">Motivo: ${editReason}</div>` : ''}
        </div>
      ` : isReprint ? `
        <div style="border:2px dashed #000;border-radius:5px;padding:5px 6px;margin:6px 0;text-align:center;font-size:${is80 ? '11px' : '9px'};font-weight:900;letter-spacing:0.6px;color:#000;">
          *** REIMPRESIÓN / COPIA ***
          <div style="font-weight:800;font-size:${is80 ? '9.5px' : '8px'};margin-top:1px;">REIMPRESO: ${formatBusinessDateTime(new Date())}</div>
        </div>
      ` : ''}

      <!-- Metadata del Ticket -->
      <div style="font-size:${is80 ? '11px' : '9.5px'};font-weight:800;border-top:2px dashed #000;border-bottom:2px dashed #000;padding:5px 0;margin:7px 0;line-height:1.45;color:#000;">
        <div style="display:flex;justify-content:space-between;gap:6px;">
          <span><strong>Ubicación:</strong> ${locationLabel}</span>
          <span style="font-family:${THERMAL_MONO_STACK};font-weight:900;">Folio: #${ticketFolio}</span>
        </div>
        <div style="margin-top:2px;"><strong>Fecha:</strong> ${dateStr}</div>
        <div style="margin-top:2px;"><strong>Atendido por:</strong> ${cashierName}</div>
      </div>

      ${customNotes?.trim() ? `
        <!-- Notas del Cliente / Dirección -->
        <div style="border:2px dashed #000;border-radius:5px;padding:5px 6px;margin-bottom:7px;font-size:${is80 ? '10.5px' : '9px'};font-weight:800;background:#fff;color:#000;">
          <div style="font-weight:900;letter-spacing:0.3px;">NOTAS / DIRECCIÓN:</div>
          <div style="margin-top:1px;">${customNotes.trim()}</div>
        </div>
      ` : ''}

      <!-- Lista de Ítems / Consumos -->
      <div style="margin-bottom:8px;">
        ${is80 ? `
          <div style="display:grid;grid-template-columns:32px 1fr 50px 62px;gap:4px;font-weight:900;font-size:10px;border-bottom:2.5px solid #000;padding-bottom:4px;margin-bottom:6px;text-transform:uppercase;letter-spacing:0.3px;color:#000;">
            <span>CANT</span>
            <span>DESCRIPCIÓN</span>
            <span style="text-align:right;">P.U.</span>
            <span style="text-align:right;">IMPORTE</span>
          </div>
          ${items.length > 0 ? items.map(item => `
            <div style="margin-bottom:5px;padding-bottom:4px;border-bottom:1.5px dashed #000;">
              <div style="display:grid;grid-template-columns:32px 1fr 50px 62px;gap:4px;align-items:start;font-size:11.5px;font-weight:800;color:#000;">
                <span style="font-weight:900;font-family:${THERMAL_MONO_STACK};">${item.quantity}x</span>
                <span style="font-weight:900;word-break:break-word;">${item.productName}</span>
                <span style="text-align:right;font-family:${THERMAL_MONO_STACK};font-size:10.5px;font-weight:800;">$${item.unitPrice.toFixed(2)}</span>
                <span style="text-align:right;font-weight:900;font-family:${THERMAL_MONO_STACK};font-size:12px;">$${(item.unitPrice * item.quantity).toFixed(2)}</span>
              </div>
              ${item.notes ? `<div style="font-size:10px;font-weight:800;color:#000;margin-left:34px;margin-top:2px;">↳ ${item.notes}</div>` : ''}
            </div>
          `).join('') : '<div style="text-align:center;font-size:11.5px;font-weight:800;padding:6px 0;">(Sin consumos registrados)</div>'}
        ` : `
          <div style="display:flex;justify-content:space-between;font-weight:900;font-size:9.5px;border-bottom:2px solid #000;padding-bottom:3px;margin-bottom:5px;text-transform:uppercase;color:#000;">
            <span>CANT &middot; DESCRIPCIÓN</span>
            <span>IMPORTE</span>
          </div>
          ${items.length > 0 ? items.map(item => `
            <div style="margin-bottom:5px;font-size:10.5px;font-weight:800;color:#000;">
              <div style="display:flex;justify-content:space-between;align-items:flex-start;font-weight:900;">
                <span style="max-width:72%;word-break:break-word;">${item.quantity}x ${item.productName}</span>
                <span style="font-weight:900;font-family:${THERMAL_MONO_STACK};font-size:11.5px;">$${(item.unitPrice * item.quantity).toFixed(2)}</span>
              </div>
              ${item.quantity > 1 ? `<div style="font-size:9px;font-weight:800;color:#000;margin-left:8px;">P.U. $${item.unitPrice.toFixed(2)}</div>` : ''}
              ${item.notes ? `<div style="font-size:9px;font-weight:800;color:#000;margin-left:8px;">↳ ${item.notes}</div>` : ''}
            </div>
          `).join('') : '<div style="text-align:center;font-size:10.5px;font-weight:800;padding:4px 0;">(Sin consumos registrados)</div>'}
        `}
      </div>

      <!-- Resumen de Totales -->
      <div style="border-top:2px dashed #000;padding-top:6px;margin-top:6px;font-size:${is80 ? '12px' : '10.5px'};font-weight:800;color:#000;">
        <div style="display:flex;justify-content:space-between;margin-bottom:3px;">
          <span>Subtotal Consumo:</span>
          <span style="font-family:${THERMAL_MONO_STACK};font-weight:900;">$${computedSubtotal.toFixed(2)} MXN</span>
        </div>

        ${cardFee > 0 ? `
          <div style="display:flex;justify-content:space-between;margin-bottom:3px;font-weight:900;">
            <span>Comisión Tarjeta:</span>
            <span style="font-family:${THERMAL_MONO_STACK};">+$${cardFee.toFixed(2)} MXN</span>
          </div>
        ` : ''}

        ${discountAmount > 0 && discountType ? `
          <!-- Banner Destacado de Descuento Oficial -->
          <div style="border:2.5px dashed #000;border-radius:5px;padding:${is80 ? '7px 6px' : '5px 4px'};margin:6px 0;text-align:center;background:#fff;color:#000;">
            <div style="font-size:${is80 ? '13px' : '11.5px'};font-weight:900;letter-spacing:1px;line-height:1.2;">*** DESCUENTO APLICADO ***</div>
            <div style="font-size:${is80 ? '11.5px' : '10px'};font-weight:900;margin-top:2px;letter-spacing:0.5px;text-transform:uppercase;">${discountName ? discountName.toUpperCase() : discountType.toUpperCase()}</div>
            <div style="font-size:${is80 ? '14.5px' : '13px'};font-weight:900;font-family:${THERMAL_MONO_STACK};margin-top:2px;">-$${discountAmount.toFixed(2)} MXN</div>
          </div>
        ` : discountAmount > 0 ? `
          <div style="display:flex;justify-content:space-between;margin-bottom:3px;color:#000;font-weight:900;">
            <span>Ajuste / Descuento:</span>
            <span style="font-family:${THERMAL_MONO_STACK};">-$${discountAmount.toFixed(2)} MXN</span>
          </div>
        ` : ''}

        <!-- Total Destacado -->
        <div style="border:3px solid #000;border-radius:5px;padding:${is80 ? '7px 10px' : '5px 8px'};margin:6px 0;background:#ffffff;color:#000;">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <span style="font-size:${is80 ? '14px' : '11.5px'};font-weight:900;letter-spacing:0.6px;">TOTAL:</span>
            <span style="font-size:${is80 ? '19px' : '15.5px'};font-weight:900;font-family:${THERMAL_MONO_STACK};">$${finalTotal.toFixed(2)} MXN</span>
          </div>
        </div>

        ${methodLabel ? `
          <div style="display:flex;justify-content:space-between;font-size:${is80 ? '11px' : '10px'};font-weight:900;margin-top:4px;">
            <span>FORMA DE PAGO:</span>
            <span>${methodLabel}</span>
          </div>
        ` : ''}

        ${isAdjusted && !discountType ? `
          <div style="font-size:${is80 ? '9.5px' : '8.5px'};font-weight:800;color:#000;margin-top:3px;">
            * Ajuste autorizado: ${adjustmentReason?.trim()}
          </div>
        ` : ''}

        ${cashReceived !== undefined && cashReceived > 0 ? `
          <div style="display:flex;justify-content:space-between;font-size:${is80 ? '11px' : '9.5px'};font-weight:800;margin-top:3px;color:#000;">
            <span>Efectivo Recibido:</span>
            <span style="font-family:${THERMAL_MONO_STACK};font-weight:900;">$${cashReceived.toFixed(2)} MXN</span>
          </div>
          <div style="display:flex;justify-content:space-between;font-size:${is80 ? '12px' : '10.5px'};font-weight:900;margin-top:3px;border-top:1.5px dashed #000;padding-top:3px;">
            <span>CAMBIO:</span>
            <span style="font-family:${THERMAL_MONO_STACK};">$${(changeAmount ?? 0).toFixed(2)} MXN</span>
          </div>
        ` : ''}

        ${cardFee > 0 ? `
          <div style="font-size:${is80 ? '9.5px' : '8.5px'};font-weight:800;color:#000;margin-top:4px;text-align:center;">
            * Incluye cargo por servicio de cobro con tarjeta.
          </div>
        ` : ''}
      </div>

      ${renderTicketFooter(width)}
    </div>
  `
}

/**
 * Genera el comprobante oficial de voucher de terminal Clip (80mm por defecto).
 */
export function buildTerminalVoucherHTML(options: {
  saleId: string
  authCode?: string
  cardLast4?: string
  amount: number
  dateStr?: string
  tenant?: TenantSettings
  width?: number
}): string {
  const {
    saleId,
    authCode = 'APROBADA',
    cardLast4 = '••••',
    amount,
    dateStr = formatBusinessDateTime(new Date()),
    tenant,
    width = 80,
  } = options

  const is80 = width >= 70
  const printableMm = is80 ? 72 : 48

  return `
    <div style="width:${printableMm}mm;max-width:100%;margin:0 auto;padding:${is80 ? '3mm 2mm' : '2mm 1.5mm'};font-family:${THERMAL_FONT_STACK};font-size:${is80 ? '12.5px' : '11px'};font-weight:800;line-height:1.32;color:#000;background:#fff;box-sizing:border-box;">
      ${renderTicketHeader({ title: 'VOUCHER TERMINAL', tenant, width })}

      <!-- Metadata del Voucher -->
      <div style="font-size:${is80 ? '11px' : '9.5px'};font-weight:800;border-top:2px dashed #000;border-bottom:2px dashed #000;padding:5px 0;margin:7px 0;line-height:1.45;color:#000;">
        <div><strong>Fecha:</strong> ${dateStr}</div>
        <div><strong>Folio:</strong> #${saleId.slice(-8).toUpperCase()}</div>
        <div><strong>Auth:</strong> ${authCode}</div>
        <div><strong>Tarjeta:</strong> •••• ${cardLast4} (Clip Total)</div>
      </div>

      <!-- Total Destacado -->
      <div style="border:3px solid #000;border-radius:5px;padding:${is80 ? '8px 10px' : '6px 8px'};margin:7px 0;background:#ffffff;color:#000;">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span style="font-size:${is80 ? '13px' : '11.5px'};font-weight:900;letter-spacing:0.5px;">TOTAL PAGADO:</span>
          <span style="font-size:${is80 ? '18px' : '15.5px'};font-weight:900;font-family:${THERMAL_MONO_STACK};">$${amount.toFixed(2)} MXN</span>
        </div>
      </div>

      <div style="text-align:center;font-size:${is80 ? '11.5px' : '9.5px'};font-weight:900;margin-top:5px;">
        ¡PAGO AUTORIZADO POR CLIP!
      </div>

      ${renderTicketFooter(width)}
    </div>
  `
}

export interface KitchenTicketOptions {
  orderId: string
  locationLabel: string
  dateStr?: string
  waiterName?: string
  notes?: string
  items: Array<{
    quantity: number
    productName: string
    notes?: string
  }>
  tenant?: TenantSettings
}

/**
 * Genera el documento HTML de la comanda de cocina/barra optimizado para rollo 57/58mm (48mm imprimible).
 * 100% negro sólido y tipografía gruesa para máxima nitidez térmica.
 */
export function buildKitchenTicketHTML(options: KitchenTicketOptions): string {
  const {
    orderId,
    locationLabel,
    dateStr = formatBusinessDateTime(new Date()),
    waiterName = 'Personal de Servicio',
    notes,
    items,
    tenant,
  } = options

  return `
    <div style="width:48mm;max-width:57mm;margin:0 auto;padding:2mm 1.5mm;font-family:${THERMAL_FONT_STACK};font-size:12px;font-weight:900;line-height:1.28;color:#000;background:#fff;box-sizing:border-box;">
      <div style="text-align:center;border-bottom:2.5px solid #000;padding-bottom:5px;margin-bottom:6px;">
        <div style="font-weight:900;font-size:14px;letter-spacing:0.8px;text-transform:uppercase;">*** COMANDA COCINA ***</div>
        <div style="font-size:13px;font-weight:900;margin-top:2px;">${tenant?.clientName || 'LOCALITO'} · ${locationLabel.toUpperCase()}</div>
        <div style="font-size:10px;font-weight:800;margin-top:2px;">${dateStr}</div>
        <div style="font-size:10px;font-weight:900;">Atendió: ${waiterName}</div>
      </div>

      <div style="border-bottom:2.5px solid #000;padding-bottom:6px;margin-bottom:6px;">
        ${items.map(item => `
          <div style="margin-bottom:8px;">
            <div style="font-size:14px;font-weight:900;letter-spacing:0.2px;word-break:break-word;">
              [ ${item.quantity}x ] ${item.productName}
            </div>
            ${item.notes ? `<div style="font-size:10.5px;font-weight:900;background:#fff;padding:2px 5px;margin-top:2px;border-left:4px solid #000;border-top:1px solid #000;border-bottom:1px solid #000;">↳ NOTA: ${item.notes}</div>` : ''}
          </div>
        `).join('')}
      </div>

      ${notes ? `
        <div style="border:2px dashed #000;padding:5px;margin-bottom:6px;font-size:10.5px;font-weight:900;">
          <strong>Notas Mesa:</strong> ${notes}
        </div>
      ` : ''}

      <div style="text-align:center;font-size:11px;font-weight:900;letter-spacing:1px;">
        FOLIO: #${orderId.slice(-6).toUpperCase()}
      </div>
    </div>
  `
}
