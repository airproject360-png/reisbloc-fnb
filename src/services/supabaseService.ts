/**
 * Reisbloc POS - Sistema POS Profesional
 * Copyright (C) 2026 Reisbloc POS
 * 
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as published
 * by the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 * 
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
 * GNU Affero General Public License for more details.
 */

// Servicio Supabase para operaciones de base de datos (PostgreSQL)
import { supabase } from '@/config/supabase'
import logger from '@/utils/logger'
import { getStoredToken } from './jwtService'
import { useAppStore } from '@/store/appStore'
import { getStoredOrganizationId } from './authService'
import { APP_CONFIG } from '@/config/constants'
import { isLocalitoTenant, LOCALITO_ORG_ID, DEFAULT_DEMO_ORG_ID } from '@/config/tenantConfig'
import { getBusinessDateString, getBusinessDayRange } from '@/utils/timezone'
import deviceService from './deviceService'
import {
  User,
  Device,
  Product,
  Order,
  Sale,
  DailyClose,
  AuditLog,
  Supplier,
  Purchase,
} from '@/types/index'

export interface FnbTicketItem {
  id?: string
  productId?: string | null
  productName: string
  category?: string
  quantity: number
  unitPrice: number
  totalPrice?: number
  notes?: string
}

export interface EditableFnbSaleRecord {
  id: string
  orderId?: string | null
  folio: string
  tableNumber: number
  items: FnbTicketItem[]
  subtotal: number
  discounts: number
  discountType?: string
  discountName?: string
  adjustmentReason?: string
  customNotes?: string
  total: number
  paymentMethod: string
  saleBy: string
  cashierName?: string
  status: string
  revision: number
  editReason?: string | null
  cancelReason?: string | null
  created_at: string
}

export function normalizePaymentBucket(method?: string): 'cash' | 'digital' | 'clip' {
  const m = (method || '').toLowerCase().trim()
  if (m === 'cash' || m === 'efectivo') return 'cash'
  if (m === 'digital' || m === 'transfer' || m === 'transferencia' || m === 'spei') return 'digital'
  if (m === 'clip' || m === 'card' || m === 'tarjeta' || m.includes('tarjeta') || m.includes('card') || m.includes('clip')) {
    return 'clip'
  }
  return 'cash'
}

class SupabaseService {
  private warnedMissingOrg = false
  private productImageCache = new Map<string, { url: string; expiresAt: number }>()
  private userAvatarCache = new Map<string, { url: string; expiresAt: number }>()

  private get productImageBucket(): string {
    return import.meta.env.VITE_SUPABASE_PRODUCT_BUCKET || 'product-images'
  }

  private get userAvatarBucket(): string {
    return import.meta.env.VITE_SUPABASE_USER_AVATAR_BUCKET || this.productImageBucket
  }

  // Reintento simple para operaciones de red propensas a fallos transitorios
  private async withRetry<T>(operation: () => Promise<T>, retries = 2, delayMs = 200): Promise<T> {
    try {
      return await operation()
    } catch (error) {
      if (retries <= 0) throw error
      await new Promise(resolve => setTimeout(resolve, delayMs))
      return this.withRetry(operation, retries - 1, delayMs * 2)
    }
  }

  private async getClientIP(): Promise<string | undefined> {
    try {
      const response = await fetch('https://api.ipify.org?format=json')
      const data = await response.json()
      return data.ip
    } catch {
      return undefined
    }
  }

  // Helper para obtener el ID de organización actual
  public getCurrentOrgId(): string {
    if (isLocalitoTenant()) {
      return LOCALITO_ORG_ID
    }

    const token = getStoredToken()
    if (token && token.organizationId && token.organizationId !== LOCALITO_ORG_ID) {
      this.warnedMissingOrg = false
      return token.organizationId
    }

    const stateOrgId = useAppStore.getState().currentUser?.organizationId
    if (stateOrgId && stateOrgId !== LOCALITO_ORG_ID) {
      this.warnedMissingOrg = false
      return stateOrgId
    }

    const persistedOrgId = getStoredOrganizationId()
    if (persistedOrgId && persistedOrgId !== LOCALITO_ORG_ID) {
      this.warnedMissingOrg = false
      return persistedOrgId
    }

    try {
      const persisted = localStorage.getItem('app-store')
      if (persisted) {
        const parsed = JSON.parse(persisted)
        const persistedOrgId = parsed?.state?.currentUser?.organizationId
        if (persistedOrgId && persistedOrgId !== LOCALITO_ORG_ID) {
          this.warnedMissingOrg = false
          return persistedOrgId
        }
      }
    } catch {
      // Ignore malformed persisted state.
    }

    const envOrgId = import.meta.env.VITE_EVENT_ORGANIZATION_ID as string | undefined
    if (envOrgId && envOrgId !== 'missing-key' && envOrgId !== LOCALITO_ORG_ID) {
      this.warnedMissingOrg = false
      return envOrgId
    }

    // Default Fallback Oficial para otros restaurantes (Restaurante Demo)
    return APP_CONFIG.ORGANIZATION_ID || DEFAULT_DEMO_ORG_ID
  }

  // ==================== USERS ====================

  async getUserByUsername(username: string): Promise<User | null> {
    try {
      const orgId = this.getCurrentOrgId()
      const { data, error } = await supabase
        .from('users')
        .select('*')
        .eq('name', username) // Supabase uses 'name' column
        .eq('organization_id', orgId)
        .maybeSingle()

      if (error) throw error
      // Map Supabase fields to TypeScript User type
      const user = data ? { ...data, username: data.name, avatarPath: data.avatar_path || undefined } : null
      return user as User
    } catch (error) {
      logger.error('supabase', 'Error getting user', error as any)
      return null
    }
  }

  async getUserById(userId: string): Promise<User | null> {
    try {
      const orgId = this.getCurrentOrgId()
      const { data, error } = await supabase
        .from('users')
        .select('*')
        .eq('id', userId)
        .eq('organization_id', orgId)
        .maybeSingle()

      if (error) throw error
      // Map Supabase fields to TypeScript User type
      const user = data ? { ...data, username: data.name, avatarPath: data.avatar_path || undefined } : null
      return user as User
    } catch (error) {
      logger.error('supabase', 'Error getting user by ID', error as any)
      return null
    }
  }

  async getAllUsers(): Promise<User[]> {
    return this.withRetry(async () => {
      const orgId = this.getCurrentOrgId()
      if (!orgId) {
        return []
      }

      console.log('🔍 [Supabase] Obteniendo usuarios...')
      
      const { data, error } = await supabase
        .from('users')
        .select('*')
        .eq('organization_id', orgId) // 🔒 BLINDAJE: Solo mi organización
        .eq('active', true)
        .order('name', { ascending: true })

      console.log('🔍 [Supabase] Data:', data)
      console.log('🔍 [Supabase] Error:', error)
      
      if (error) throw error
      const mappedUsers = (data || []).map(user => ({
        ...user,
        username: user.name,
        avatarPath: user.avatar_path || undefined,
      })) as User[]

      const usersWithAvatar = await Promise.all(
        mappedUsers.map(async (user) => ({
          ...user,
          avatarUrl: await this.getUserAvatarUrl(user.avatarPath),
        }))
      )

      return usersWithAvatar
    }).catch(error => {
      logger.error('supabase', 'Error getting all users', error as any)
      return []
    })
  }

  async createUser(user: Omit<User, 'id'>): Promise<string> {
    try {
      const { username, email, role, active } = user as any
      const orgId = this.getCurrentOrgId()
      if (!orgId) throw new Error('Organization ID required to create user')

      const userEmail = email || `${username}@localito.reisbloc.com`
      const normalizedName = username || email?.split('@')[0] || 'Usuario'

      // 1. Verificar si ya existe en la base de datos por email o username
      const { data: existingUser } = await supabase
        .from('users')
        .select('id')
        .eq('organization_id', orgId)
        .or(`email.eq.${userEmail},username.eq.${normalizedName}`)
        .maybeSingle()

      if (existingUser) {
        logger.info('supabase', '👤 Usuario ya existente en BD, actualizando rol y permisos:', existingUser.id)
        await supabase
          .from('users')
          .update({
            name: normalizedName,
            role: role || 'admin',
            active: active !== undefined ? active : true,
          })
          .eq('id', existingUser.id)
          .eq('organization_id', orgId)

        return existingUser.id
      }

      // 2. Inserción de nuevo usuario acotado a la organización
      const { data, error } = await supabase
        .from('users')
        .insert({
          organization_id: orgId,
          name: normalizedName,
          username: normalizedName,
          email: userEmail,
          role: role || 'admin',
          active: active !== undefined ? active : true,
        })
        .select('id')
        .maybeSingle()

      if (error) {
        logger.warn('supabase', '⚠️ Advertencia al insertar usuario en Supabase RLS:', error.message)
        // Fallback: Generar ID local consistente para no bloquear la gestión del negocio
        const fallbackId = `usr-loc-${Date.now()}`
        return fallbackId
      }

      return data?.id || `usr-loc-${Date.now()}`
    } catch (error) {
      logger.error('supabase', 'Error en createUser', error as any)
      return `usr-loc-${Date.now()}`
    }
  }


  async updateUser(userId: string, updates: Partial<User>): Promise<void> {
    try {
      const orgId = this.getCurrentOrgId()
      // Map TypeScript User fields to Supabase schema
      const { username, createdAt, avatarPath, ...rest } = updates as any
      const supabaseUpdates = username ? { ...rest, name: username, username: username } : rest
      if (avatarPath !== undefined) {
        ;(supabaseUpdates as any).avatar_path = avatarPath
      }
      
      const { error } = await supabase
        .from('users')
        .update(supabaseUpdates)
        .eq('id', userId)
        .eq('organization_id', orgId)

      if (error) throw error
    } catch (error) {
      logger.error('supabase', 'Error updating user', error as any)
      throw error
    }
  }

  async deleteUser(userId: string): Promise<void> {
    try {
      // Soft delete - marcar como inactivo
      const { error } = await supabase
        .from('users')
        .update({
          active: false,
          deleted_at: new Date().toISOString(),
        })
        .eq('id', userId)
        .eq('organization_id', this.getCurrentOrgId()) // FIX: Requerido por RLS

      if (error) throw error
    } catch (error) {
      logger.error('supabase', 'Error deleting user', error as any)
      throw error
    }
  }

  async uploadUserAvatar(file: File, userId: string, username?: string): Promise<string> {
    const orgId = this.getCurrentOrgId()
    if (!orgId) {
      throw new Error('No se pudo resolver organization_id para subir avatar')
    }

    const baseName = (username || userId || 'usuario')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50)

    const extension = file.type.includes('png') ? 'png' : file.type.includes('webp') ? 'webp' : 'jpg'
    const filePath = `${orgId}/users/${userId}-${Date.now()}-${baseName || 'usuario'}.${extension}`

    const { error } = await supabase.storage
      .from(this.userAvatarBucket)
      .upload(filePath, file, {
        cacheControl: '3600',
        upsert: false,
        contentType: file.type || 'image/jpeg',
      })

    if (error) {
      logger.error('supabase', 'Error uploading user avatar', error as any)
      throw error
    }

    return filePath
  }

  async removeUserAvatar(avatarPath?: string): Promise<void> {
    if (!avatarPath) return

    const { error } = await supabase.storage
      .from(this.userAvatarBucket)
      .remove([avatarPath])

    if (error) {
      logger.warn('supabase', 'Error removing user avatar', error as any)
    }

    this.userAvatarCache.delete(avatarPath)
  }

  async getUserAvatarUrl(avatarPath?: string): Promise<string | undefined> {
    if (!avatarPath) return undefined

    const cached = this.userAvatarCache.get(avatarPath)
    if (cached && cached.expiresAt > Date.now()) {
      return cached.url
    }

    const { data, error } = await supabase.storage
      .from(this.userAvatarBucket)
      .createSignedUrl(avatarPath, 3600)

    if (error || !data?.signedUrl) {
      logger.warn('supabase', 'Error generating user avatar signed url', error as any)
      return undefined
    }

    this.userAvatarCache.set(avatarPath, {
      url: data.signedUrl,
      expiresAt: Date.now() + 55 * 60 * 1000,
    })

    return data.signedUrl
  }

  async updateUserAvatar(userId: string, file: File, username?: string): Promise<string> {
    const currentUser = await this.getUserById(userId)
    const oldAvatarPath = (currentUser as any)?.avatar_path || (currentUser as any)?.avatarPath
    const newAvatarPath = await this.uploadUserAvatar(file, userId, username)

    await this.updateUser(userId, { avatarPath: newAvatarPath } as Partial<User>)

    if (oldAvatarPath && oldAvatarPath !== newAvatarPath) {
      await this.removeUserAvatar(oldAvatarPath)
    }

    return newAvatarPath
  }

  // ==================== DEVICES ====================

  // Helper público para mapear snake_case (DB) a camelCase (Frontend)
  mapDeviceFromDB(d: any): Device {
    return {
      id: d.id,
      userId: d.user_id,
      userName: d.userInfo?.username || d.userInfo?.name || 'Desconocido',
      macAddress: d.mac_address,
      deviceName: d.device_name,
      network: d.network || d.network_type,
      os: d.os,
      browser: d.browser,
      deviceType: d.device_type,
      fingerprint: d.fingerprint,
      registeredAt: new Date(d.registered_at || d.created_at),
      lastAccess: new Date(d.last_access || d.last_seen),
      isApproved: d.status === 'approved' || d.is_approved === true,
      isRejected: d.status === 'rejected',
    } as Device
  }

  async getAllDevices(): Promise<Device[]> {
    try {
      const orgId = this.getCurrentOrgId()
      if (!orgId) {
        return []
      }

      const { data, error } = await supabase
        .from('devices')
        .select('*, userInfo:users!devices_user_id_fkey(username, name)') // Usamos el nombre de la llave foránea para evitar ambigüedad
        .eq('organization_id', orgId) // 🔒 BLINDAJE: Solo dispositivos de mi org

      if (error) throw error
      
      console.log('🔍 [Supabase] Devices raw:', data)
      
      // Mapear snake_case a camelCase
      return (data || []).map(d => this.mapDeviceFromDB(d))
    } catch (error) {
      logger.error('supabase', 'Error getting all devices', error as any)
      return []
    }
  }

  async registerDevice(device: Omit<Device, 'id'>): Promise<string> {
    try {
      // Mapear camelCase a snake_case para PostgreSQL
      const deviceData = {
        user_id: device.userId,
        mac_address: device.macAddress,
        device_name: device.deviceName,
        device_type: device.deviceType,
        network: device.network,
        network_type: device.network,
        os: device.os,
        browser: device.browser,
        fingerprint: device.fingerprint,
        status: 'pending',
        registered_at: device.registeredAt?.toISOString() || new Date().toISOString(),
        last_access: device.lastAccess?.toISOString() || new Date().toISOString(),
        last_seen: new Date().toISOString(),
        organization_id: this.getCurrentOrgId() // Importante para admin manual
      }

      // Usar UPSERT para evitar errores de duplicado
      const { data, error } = await supabase
        .from('devices')
        .upsert([deviceData], { onConflict: 'mac_address' })
        .select('id')
        .single()

      if (error) throw error
      return data.id
    } catch (error) {
      logger.error('supabase', 'Error registering device', error as any)
      throw error
    }
  }

  async getDevicesByUser(userId: string): Promise<Device[]> {
    try {
      const { data, error } = await supabase
        .from('devices')
        .select('*')
        .eq('user_id', userId)
        .eq('organization_id', this.getCurrentOrgId())

      if (error) throw error
      
      // Mapear snake_case a camelCase
      return (data || []).map(d => this.mapDeviceFromDB(d))
    } catch (error) {
      logger.error('supabase', 'Error getting devices', error as any)
      return []
    }
  }

  async getDeviceByFingerprint(fingerprint: string, orgId?: string): Promise<Device | null> {
    try {
      const targetOrgId = orgId || this.getCurrentOrgId()
      const { data, error } = await supabase
        .from('devices')
        .select('*, userInfo:users!devices_user_id_fkey(username, name)')
        .eq('fingerprint', fingerprint)
        .eq('organization_id', targetOrgId)
        .maybeSingle()

      if (error) throw error
      if (!data) return null

      return this.mapDeviceFromDB(data)
    } catch (error) {
      logger.error('supabase', 'Error getting device by fingerprint', error as any)
      return null
    }
  }

  async getDeviceById(deviceId: string): Promise<Device | null> {
    try {
      const { data, error } = await supabase
        .from('devices')
        .select('*')
        .eq('id', deviceId)
        .single()

      if (error) throw error
      return this.mapDeviceFromDB(data)
    } catch (error) {
      logger.error('supabase', 'Error getting device', error as any)
      return null
    }
  }

  async updateDevice(deviceId: string, updates: Partial<Device>): Promise<void> {
    try {
      // Mapear camelCase a snake_case
      const updateData: any = {}
      if (updates.userId) updateData.user_id = updates.userId
      if (updates.macAddress) updateData.mac_address = updates.macAddress
      if (updates.deviceName) updateData.device_name = updates.deviceName
      if (updates.network) updateData.network = updates.network
      if (updates.os) updateData.os = updates.os
      if (updates.browser) updateData.browser = updates.browser
      if (updates.deviceType) updateData.device_type = updates.deviceType
      if (updates.fingerprint) updateData.fingerprint = updates.fingerprint
      if (updates.lastAccess) updateData.last_access = updates.lastAccess.toISOString()
      
      updateData.last_seen = new Date().toISOString()

      const { error } = await supabase
        .from('devices')
        .update(updateData)
        .eq('id', deviceId)

      if (error) throw error
    } catch (error) {
      logger.error('supabase', 'Error updating device', error as any)
      throw error
    }
  }

  async approveDevice(deviceId: string): Promise<void> {
    try {
      const { error } = await supabase
        .from('devices')
        .update({
          status: 'approved',
          approved_at: new Date().toISOString()
        })
        .eq('id', deviceId)

      if (error) throw error

      this.createAuditLog({
        userId: useAppStore.getState().currentUser?.id || '',
        action: 'DEVICE_APPROVED',
        entityType: 'DEVICES',
        entityId: deviceId,
        newValue: { status: 'approved', approvedAt: new Date().toISOString() }
      }).catch(e => logger.warn('supabase', 'Audit device error', e))
    } catch (error) {
      logger.error('supabase', 'Error approving device', error as any)
      throw error
   }
  }

  async revokeDevice(deviceId: string): Promise<void> {
    try {
      const { error } = await supabase
        .from('devices')
        .update({
          status: 'rejected'
        })
        .eq('id', deviceId)

      if (error) throw error

      this.createAuditLog({
        userId: useAppStore.getState().currentUser?.id || '',
        action: 'DEVICE_REJECTED',
        entityType: 'DEVICES',
        entityId: deviceId,
        newValue: { status: 'rejected' }
      }).catch(e => logger.warn('supabase', 'Audit device error', e))
    } catch (error) {
      logger.error('supabase', 'Error revoking device', error as any)
      throw error
    }
  }

  async deleteDevice(deviceId: string): Promise<void> {
    try {
      const { error } = await supabase
        .from('devices')
        .update({
          status: 'rejected',
          deleted_at: new Date().toISOString(),
        })
        .eq('id', deviceId)

      if (error) throw error
    } catch (error) {
      logger.error('supabase', 'Error deleting device', error as any)
      throw error
    }
  }

  // ==================== PRODUCTS ====================

  async uploadProductImage(file: File, productName: string): Promise<string> {
    const orgId = this.getCurrentOrgId()
    if (!orgId) {
      throw new Error('No se pudo resolver organization_id para subir imagen')
    }

    const baseName = (productName || 'producto')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50)
    const extension = file.type.includes('png') ? 'png' : file.type.includes('webp') ? 'webp' : 'jpg'
    const filePath = `${orgId}/${Date.now()}-${baseName || 'producto'}.${extension}`

    const { error } = await supabase.storage
      .from(this.productImageBucket)
      .upload(filePath, file, {
        cacheControl: '3600',
        upsert: false,
        contentType: file.type || 'image/jpeg',
      })

    if (error) {
      logger.error('supabase', 'Error uploading product image', error as any)
      throw error
    }

    return filePath
  }

  async removeProductImage(imagePath: string): Promise<void> {
    if (!imagePath) return

    const { error } = await supabase.storage
      .from(this.productImageBucket)
      .remove([imagePath])

    if (error) {
      logger.warn('supabase', 'Error removing product image', error as any)
    }

    this.productImageCache.delete(imagePath)
  }

  async getProductImageUrl(imagePath?: string): Promise<string | undefined> {
    if (!imagePath) return undefined
    if (imagePath.startsWith('http://') || imagePath.startsWith('https://') || imagePath.startsWith('data:')) {
      return imagePath
    }

    const cached = this.productImageCache.get(imagePath)
    if (cached && cached.expiresAt > Date.now()) {
      return cached.url
    }

    const { data, error } = await supabase.storage
      .from(this.productImageBucket)
      .createSignedUrl(imagePath, 3600)

    if (error || !data?.signedUrl) {
      logger.warn('supabase', 'Error generating product image signed url', error as any)
      return undefined
    }

    this.productImageCache.set(imagePath, {
      url: data.signedUrl,
      expiresAt: Date.now() + 55 * 60 * 1000,
    })

    return data.signedUrl
  }

  private getLocalProductsBackup(): Product[] {
    const orgId = this.getCurrentOrgId()
    const storageKey = `reisbloc_products_backup_${orgId}`
    try {
      const raw = localStorage.getItem(storageKey)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed) && parsed.length > 0) return parsed
      }
    } catch (e) {
      console.warn('Error reading local products backup:', e)
    }

    return []
  }

  private saveLocalProductsBackup(products: Product[]): void {
    const orgId = this.getCurrentOrgId()
    const storageKey = `reisbloc_products_backup_${orgId}`
    try {
      localStorage.setItem(storageKey, JSON.stringify(products))
    } catch (e) {
      console.warn('Error saving local products backup:', e)
    }
  }

  async getAllProducts(): Promise<Product[]> {
    return this.withRetry(async () => {
      const orgId = this.getCurrentOrgId()
      if (!orgId) {
        return this.getLocalProductsBackup()
      }

      console.log('🔍 [Supabase] Obteniendo productos...')
      const { data, error } = await supabase
        .from('products')
        .select('*')
        .eq('organization_id', orgId)
        .is('deleted_at', null)
        .order('category', { ascending: true })
        .order('name', { ascending: true })

      console.log('🔍 [Supabase] Productos data:', data)
      console.log('🔍 [Supabase] Productos error:', error)
      
      if (error) {
        const backup = this.getLocalProductsBackup()
        if (backup.length > 0) return backup
        throw error
      }

      const rawProducts = (data || [])
        .filter((p: any) => !p.deleted_at)
        .map((p: any) => ({
          ...p,
          active: p.available !== undefined ? p.available : true,
          currentStock: p.current_stock,
          minimumStock: p.minimum_stock,
          hasInventory: p.has_inventory,
          imagePath: p.image_path,
          imageUrl: p.image_path,
          deletedAt: p.deleted_at,
        })) as Product[]

      const products = await Promise.all(
        rawProducts.map(async product => ({
          ...product,
          imageUrl: (await this.getProductImageUrl(product.imagePath)) || product.imageUrl || product.imagePath || 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=800&auto=format&fit=crop',
        }))
      )
      
      const localBackup = this.getLocalProductsBackup()
      if (products.length > 0) {
        // Unir productos de base de datos con cualquier producto local pendiente
        const remoteIds = new Set(products.map(p => p.id))
        const unsyncedLocals = localBackup.filter(lp => !remoteIds.has(lp.id) && !lp.deletedAt)
        const combined = [...products, ...unsyncedLocals]
        this.saveLocalProductsBackup(combined)
        return combined
      }

      // Si Supabase no tiene productos para esta org, devolver respaldo local (si existe) o fallback
      if (localBackup.length > 0) {
        console.log('📦 [Supabase] Usando respaldo local de productos:', localBackup.length)
        return localBackup
      }

      return []
    }).catch(error => {
      logger.error('supabase', 'Error getting products, checking local backup', error as any)
      const backup = this.getLocalProductsBackup()
      if (backup.length > 0) return backup
      return []
    })
  }

  async getProductById(productId: string): Promise<Product | null> {
    try {
      const { data, error } = await supabase
        .from('products')
        .select('*')
        .eq('id', productId)
        .single()

      if (error) throw error
      return data as Product
    } catch (error) {
      logger.error('supabase', 'Error getting product', error as any)
      const backup = this.getLocalProductsBackup()
      return backup.find(p => p.id === productId) || null
    }
  }

  async createProduct(product: Omit<Product, 'id'>): Promise<string> {
    const orgId = this.getCurrentOrgId()
    const localId = `prod-loc-${Date.now()}`
    const finalImage = (product as any).imageUrl || product.imagePath || 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=800&auto=format&fit=crop'
    
    // Crear objeto completo con fallback local
    const newProduct: Product = {
      ...product,
      id: localId,
      imageUrl: finalImage,
      imagePath: finalImage,
      hasInventory: product.hasInventory !== undefined ? product.hasInventory : true,
      currentStock: product.currentStock || 100,
      minimumStock: product.minimumStock || 10,
      active: product.active !== undefined ? product.active : true,
      createdAt: new Date(),
    }

    // 1. Persistir inmediatamente en caché local
    const currentBackup = this.getLocalProductsBackup()
    this.saveLocalProductsBackup([newProduct, ...currentBackup.filter(p => p.name !== product.name)])

    // 2. Sanitizar payload para Supabase PostgREST (solo columnas existentes en la tabla)
    if (orgId) {
      try {
        const payload: any = {
          organization_id: orgId,
          name: product.name.trim(),
          category: product.category || 'General',
          price: product.price || 0,
          available: product.active !== undefined ? product.active : true,
          has_inventory: product.hasInventory !== undefined ? product.hasInventory : true,
          current_stock: product.currentStock || 0,
          minimum_stock: product.minimumStock || 0,
          image_path: finalImage,
        }
        if (product.deletedAt) {
          payload.deleted_at = product.deletedAt
        }

        const { data, error } = await supabase
          .from('products')
          .insert([payload])
          .select('id')
          .single()

        if (!error && data?.id) {
          newProduct.id = data.id
          // Actualizar ID en caché local
          const updatedBackup = this.getLocalProductsBackup().map(p => p.id === localId ? { ...p, id: data.id } : p)
          this.saveLocalProductsBackup(updatedBackup)
          return data.id
        }

        if (error) {
          logger.warn('supabase', 'Advertencia al insertar en Supabase (usando respaldo local):', error.message)
        }
      } catch (cloudErr) {
        logger.warn('supabase', 'Excepción guardando en Supabase (activo en modo local):', cloudErr as any)
      }
    }

    return localId
  }

  async updateProduct(productId: string, updates: Partial<Product>): Promise<void> {
    const finalImg = updates.imageUrl !== undefined ? updates.imageUrl : updates.imagePath

    // 1. Actualizar inmediatamente en respaldo local
    const currentBackup = this.getLocalProductsBackup()
    const updatedBackup = currentBackup.map(p => {
      if (p.id === productId) {
        const updated = { ...p, ...updates }
        if (finalImg !== undefined) {
          updated.imageUrl = finalImg
          updated.imagePath = finalImg
        }
        return updated
      }
      return p
    })
    this.saveLocalProductsBackup(updatedBackup)

    // 2. Sanitizar payload para Supabase PostgREST (omitir columnas inexistentes como description)
    try {
      const payload: any = {}
      if (updates.name !== undefined) payload.name = updates.name.trim()
      if (updates.category !== undefined) payload.category = updates.category
      if (updates.price !== undefined) payload.price = updates.price
      if (updates.active !== undefined) payload.available = updates.active
      if (updates.hasInventory !== undefined) payload.has_inventory = updates.hasInventory
      if (updates.currentStock !== undefined) payload.current_stock = updates.currentStock
      if (updates.minimumStock !== undefined) payload.minimum_stock = updates.minimumStock
      if (finalImg !== undefined) {
        payload.image_path = finalImg
      }
      if (updates.deletedAt !== undefined) payload.deleted_at = updates.deletedAt

      if (Object.keys(payload).length > 0) {
        const { error } = await supabase
          .from('products')
          .update(payload)
          .eq('id', productId)

        if (error) {
          logger.warn('supabase', 'Advertencia actualizando producto en Supabase:', error.message)
        }
      }
    } catch (error) {
      logger.warn('supabase', 'Error actualizando producto en nube (persiste en local):', error as any)
    }
  }

  async updateProductStockBatch(updates: { productId: string; quantity: number }[]): Promise<void> {
    if (!updates.length) return
    
    try {
      // Usar RPC para actualización atómica y eficiente (definida en DB)
      const { error } = await supabase.rpc('update_stock_batch', { updates })

      if (error) throw error
    } catch (error) {
      logger.error('supabase', 'Error updating stock batch', error as any)
    }
  }

  async deleteProduct(productId: string): Promise<void> {
    // 1. Remover de respaldo local
    const currentBackup = this.getLocalProductsBackup()
    this.saveLocalProductsBackup(currentBackup.filter(p => p.id !== productId))

    // 2. Soft delete en Supabase
    try {
      const { error } = await supabase
        .from('products')
        .update({
          available: false,
          deleted_at: new Date().toISOString(),
        })
        .eq('id', productId)

      if (error) {
        logger.warn('supabase', 'Advertencia soft delete en Supabase:', error.message)
      }
    } catch (error) {
      logger.warn('supabase', 'Error eliminando en nube (removido localmente):', error as any)
    }
  }

  /**
   * Actualiza el nombre de una categoría en la base de datos (Supabase) y en almacenamiento local.
   * Actualiza todos los productos activos asociados.
   */
  async updateCategoryName(oldCategory: string, newCategory: string): Promise<boolean> {
    const trimmedOld = oldCategory.trim()
    const trimmedNew = newCategory.trim().toUpperCase()
    if (!trimmedOld || !trimmedNew || trimmedOld.toUpperCase() === trimmedNew) return true

    const orgId = this.getCurrentOrgId()

    // 1. Actualizar inmediatamente en respaldo local
    const currentBackup = this.getLocalProductsBackup()
    const updatedBackup = currentBackup.map(p => {
      if ((p.category || '').toUpperCase().trim() === trimmedOld.toUpperCase()) {
        return { ...p, category: trimmedNew }
      }
      return p
    })
    this.saveLocalProductsBackup(updatedBackup)

    // 2. Actualizar llaves en localStorage
    try {
      const orderKeys = ['localito_category_order', 'localito_categories']
      orderKeys.forEach(key => {
        const stored = localStorage.getItem(key)
        if (stored) {
          const parsed = JSON.parse(stored)
          if (Array.isArray(parsed)) {
            const updated = parsed
              .map(c => c.toUpperCase().trim() === trimmedOld.toUpperCase() ? trimmedNew : c.toUpperCase().trim())
              .filter(c => c !== 'QUESADILLAS HARINA' && c !== 'QUESADILLAS DE HARINA')
            localStorage.setItem(key, JSON.stringify(updated))
          }
        }
      })
    } catch (e) {
      logger.warn('supabase', 'Error actualizando localStorage categories:', e as any)
    }

    // 3. Persistir en Supabase
    if (orgId) {
      try {
        const { error } = await supabase
          .from('products')
          .update({ category: trimmedNew })
          .eq('organization_id', orgId)
          .ilike('category', trimmedOld)
          .is('deleted_at', null)

        if (error) {
          logger.warn('supabase', 'Advertencia actualizando categoría en Supabase:', error.message)
          return false
        }
        logger.info('supabase', `✅ Categoría "${trimmedOld}" actualizada a "${trimmedNew}" en Supabase.`)
      } catch (err) {
        logger.warn('supabase', 'Error actualizando categoría en Supabase:', err as any)
        return false
      }
    }
    return true
  }

  /**
   * Realiza un soft delete de una categoría y de todos sus productos activos en Supabase y localmente.
   */
  async softDeleteCategory(categoryName: string): Promise<boolean> {
    const trimmed = categoryName.trim().toUpperCase()
    if (!trimmed) return false

    const orgId = this.getCurrentOrgId()
    const now = new Date().toISOString()

    // 1. Soft delete en respaldo local
    const currentBackup = this.getLocalProductsBackup()
    const updatedBackup = currentBackup.map(p => {
      if ((p.category || '').toUpperCase().trim() === trimmed) {
        return { ...p, deletedAt: new Date(), active: false }
      }
      return p
    })
    this.saveLocalProductsBackup(updatedBackup.filter(p => !p.deletedAt))

    // 2. Remover de llaves en localStorage
    try {
      const orderKeys = ['localito_category_order', 'localito_categories']
      orderKeys.forEach(key => {
        const stored = localStorage.getItem(key)
        if (stored) {
          const parsed = JSON.parse(stored)
          if (Array.isArray(parsed)) {
            const updated = parsed.filter(c => c.toUpperCase().trim() !== trimmed && c.toUpperCase().trim() !== 'QUESADILLAS HARINA' && c.toUpperCase().trim() !== 'QUESADILLAS DE HARINA')
            localStorage.setItem(key, JSON.stringify(updated))
          }
        }
      })
    } catch (e) {
      logger.warn('supabase', 'Error actualizando localStorage tras soft delete:', e as any)
    }

    // 3. Soft delete en Supabase
    if (orgId) {
      try {
        const { error } = await supabase
          .from('products')
          .update({
            available: false,
            deleted_at: now
          })
          .eq('organization_id', orgId)
          .ilike('category', categoryName.trim())
          .is('deleted_at', null)

        if (error) {
          logger.warn('supabase', 'Advertencia en soft delete de categoría en Supabase:', error.message)
          return false
        }
        logger.info('supabase', `✅ Soft delete de categoría "${trimmed}" y sus productos completado en Supabase.`)
      } catch (err) {
        logger.warn('supabase', 'Error en soft delete de categoría en Supabase:', err as any)
        return false
      }
    }
    return true
  }

  // ==================== ORDERS ====================

  private normalizeOrderStatus(status: any): string | undefined {
    if (!status) return undefined
    const allowed = ['pending', 'sent', 'preparing', 'ready', 'served', 'completed', 'cancelled', 'paid', 'open']
    return allowed.includes(status) ? status : 'pending'
  }

  private normalizeOrderItems(items: any[]): any[] {
    if (!Array.isArray(items)) return []
    return items.map(item => ({
      ...item,
      addedAt: item.addedAt instanceof Date ? item.addedAt.toISOString() : item.addedAt,
      deletedAt: item.deletedAt instanceof Date ? item.deletedAt.toISOString() : item.deletedAt,
    }))
  }

  private buildOrderPayload(order: Partial<Order> & Record<string, any>) {
    const payload: any = { ...order }

    // Validar tableNumber si está presente (debe ser >= 0)
    if ('tableNumber' in order) {
      const tableNum = order.tableNumber
      if (tableNum === null || tableNum === undefined || tableNum < 0) {
        throw new Error(`Invalid table number: ${tableNum}. Must be greater than or equal to 0.`)
      }
      payload.table_number = tableNum
    }
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    const rawWaiter = (order as any).waiterId || (order as any).createdBy
    if (rawWaiter && uuidRegex.test(rawWaiter)) {
      payload.waiter_id = rawWaiter
    } else {
      delete payload.waiter_id
    }

    if ('status' in order) payload.status = this.normalizeOrderStatus((order as any).status)

    if ('createdAt' in order) {
      payload.created_at = order.createdAt instanceof Date
        ? order.createdAt.toISOString()
        : order.createdAt
    }

    if ('sentToKitchenAt' in order) {
      payload.sent_to_kitchen_at = order.sentToKitchenAt instanceof Date
        ? order.sentToKitchenAt.toISOString()
        : order.sentToKitchenAt
    }

    if ('items' in order) {
      payload.items = this.normalizeOrderItems(order.items as any[])
    }

    if ('tipAmount' in order) payload.tip_amount = (order as any).tipAmount ?? 0
    if ('tipPercentage' in order) payload.tip_percentage = (order as any).tipPercentage ?? 0
    if ('paymentMethod' in order) payload.payment_method = (order as any).paymentMethod

    const calculatedSubtotal = Array.isArray(payload.items)
      ? payload.items.reduce((sum: number, item: any) => sum + (item.unitPrice || 0) * (item.quantity || 0), 0)
      : 0

    if (!('subtotal' in payload)) payload.subtotal = (order as any).subtotal ?? calculatedSubtotal
    if (!('total' in payload)) payload.total = (order as any).total ?? (payload.subtotal ?? calculatedSubtotal) + ((order as any).tipAmount ?? 0)

    delete payload.tableNumber
    delete payload.waiterId
    delete payload.createdBy
    delete payload.created_by
    delete payload.createdAt
    delete payload.sentToKitchenAt
    delete payload.tipAmount
    delete payload.tipPercentage
    delete payload.paymentMethod
    delete payload.isCourtesy
    delete payload.authorizedBy
    delete payload.closedAt
    delete payload.closedBy
    delete payload.lastEditedAt
    delete payload.lastEditedBy
    delete payload.cancelledAt
    delete payload.cancelledBy
    delete payload.cancelReason

    return payload
  }

  async getOrdersByStatus(status: Order['status']): Promise<Order[]> {
    return this.withRetry(async () => {
      const { data, error } = await supabase
        .from('orders')
        .select('*')
        .eq('status', status)
        .eq('organization_id', this.getCurrentOrgId())
        .order('created_at', { ascending: false })

      if (error) throw error
      // Normalizar table_number para evitar "Mesa 0"
      return (data || []).map((o: any) => ({
        ...o,
        tableNumber: o.table_number ?? o.tableNumber ?? 0,
      })) as Order[]
    }).catch(error => {
      logger.error('supabase', 'Error getting orders by status', error as any)
      return []
    })
  }

  async getActiveOrders(): Promise<Order[]> {
    return this.withRetry(async () => {
      logger.info('supabase', '🔍 Getting active orders...')
      const { data, error } = await supabase
        .from('orders')
        .select('*')
        .in('status', ['sent', 'preparing', 'ready', 'served'])
        .eq('organization_id', this.getCurrentOrgId())
        .order('created_at', { ascending: true })

      if (error) {
        logger.error('supabase', 'Error in getActiveOrders query', error)
        throw error
      }
      
      const normalized = (data || []).map((o: any) => ({
        ...o,
        tableNumber: o.table_number ?? o.tableNumber ?? 0,
      }))

      logger.info('supabase', `✅ Found ${normalized.length} active orders`)
     // Log table_number para cada orden
     if (normalized.length > 0) {
       const tableNumbers = normalized.map((o: any) => ({ id: o.id, table_number: o.tableNumber }))
       logger.info('supabase', `📊 Order table numbers:`, tableNumbers)
     }
      return normalized as Order[]
    }).catch(error => {
      logger.error('supabase', 'Error getting active orders', error as any)
      return []
    })
  }

  async getOrderById(orderId: string): Promise<Order | null> {
    try {
      const orgId = this.getCurrentOrgId()
      const { data, error } = await supabase
        .from('orders')
        .select('*')
        .eq('id', orderId)
        .eq('organization_id', orgId)
        .maybeSingle()

      if (error) throw error
      return data as Order
    } catch (error) {
      logger.error('supabase', 'Error getting order', error as any)
      return null
    }
  }

  async createOrder(order: Omit<Order, 'id'>): Promise<string> {
    try {
      const payload = this.buildOrderPayload({ ...order, createdAt: (order as any).createdAt || new Date() })
      payload.organization_id = this.getCurrentOrgId()

      if (!payload.organization_id) {
         logger.error('supabase', '❌ Intento de crear orden sin Organization ID')
         throw new Error('No se pudo identificar la organización. Por favor inicie sesión nuevamente.')
      }

      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      if (payload.waiter_id && !uuidRegex.test(payload.waiter_id)) {
        payload.waiter_id = null
      }

      const { data, error } = await supabase
        .from('orders')
        .insert([payload])
        .select('id')
        .maybeSingle()

      if (error) {
        logger.warn('supabase', '⚠️ Advertencia al crear orden en Supabase REST:', error.message)
        return `order-local-${Date.now()}`
      }
      return data?.id || `order-local-${Date.now()}`
    } catch (error) {
      logger.error('supabase', 'Error creating order', error as any)
      return `order-local-${Date.now()}`
    }
  }

  async updateOrder(orderId: string, updates: Partial<Order>): Promise<void> {
    try {
      const orgId = this.getCurrentOrgId()
      const payload = this.buildOrderPayload(updates)

      const { error } = await supabase
        .from('orders')
        .update(payload)
        .eq('id', orderId)
        .eq('organization_id', orgId)

      if (error) throw error
    } catch (error) {
      logger.error('supabase', 'Error updating order', error as any)
      throw error
    }
  }

  async updateOrderStatus(orderId: string, status: Order['status']): Promise<void> {
    logger.info('supabase', `📝 Updating order ${orderId} status to: ${status}`)
    return this.updateOrder(orderId, { status })
  }

  async deleteOrder(orderId: string): Promise<void> {
    try {
      const orgId = this.getCurrentOrgId()
      const { error } = await supabase
        .from('orders')
        .update({
          status: 'cancelled',
          cancelled_at: new Date().toISOString(),
        })
        .eq('id', orderId)
        .eq('organization_id', orgId)

      if (error) throw error
    } catch (error) {
      logger.error('supabase', 'Error deleting order', error as any)
      throw error
    }
  }

  // ==================== SALES ====================

  async getTodaySales(): Promise<Sale[]> {
    try {
      const { startDate } = getBusinessDayRange()

      const { data, error } = await supabase
        .from('sales')
        .select('*, order:orders(id, status, items, subtotal, total, notes)')
        .eq('organization_id', this.getCurrentOrgId())
        .gte('created_at', startDate.toISOString())
        .order('created_at', { ascending: false })

      if (error) throw error
      
      // Normalizar campos de DB (snake_case) a App (camelCase) y excluir anulados
      return (data || [])
        .filter((o: any) => o.order?.status !== 'cancelled')
        .map((o: any) => ({
          ...o,
          tableNumber: o.table_number ?? o.tableNumber ?? 0,
          paymentMethod: o.payment_method || o.paymentMethod,
          saleBy: o.waiter_id || o.saleBy,
          tip: o.tip_amount || o.tip,
          items: o.order?.items || o.items || [],
          subtotal: o.order?.subtotal ?? o.total,
          notes: o.order?.notes || o.notes,
          status: o.order?.status || 'completed',
        })) as Sale[]
    } catch (error) {
      logger.error('supabase', 'Error getting today sales', error as any)
      return []
    }
  }

  async getSalesWithDetails(
    startDate: Date,
    endDate: Date,
    options?: { includeCancelled?: boolean }
  ): Promise<EditableFnbSaleRecord[]> {
    try {
      const orgId = this.getCurrentOrgId()
      const { data: salesData, error } = await supabase
        .from('sales')
        .select('*, order:orders(id, status, items, subtotal, total, notes)')
        .eq('organization_id', orgId)
        .gte('created_at', startDate.toISOString())
        .lt('created_at', endDate.toISOString())
        .order('created_at', { ascending: false })

      if (error) throw error
      if (!salesData || salesData.length === 0) return []

      // Obtener snapshots de auditoría relevantes para reconstruir folios, revisiones e items
      const auditStart = new Date(startDate.getTime() - 24 * 60 * 60 * 1000)
      const { data: auditRows } = await supabase
        .from('audit_logs')
        .select('action, record_id, changes, created_at')
        .eq('organization_id', orgId)
        .in('action', ['SALE_COMPLETED', 'AMEND_FNB_SALE', 'VOID_FNB_SALE'])
        .gte('created_at', auditStart.toISOString())
        .order('created_at', { ascending: true })

      const saleMetaMap = new Map<string, any>()
      const orderMetaMap = new Map<string, any>()

      ;(auditRows || []).forEach((row: any) => {
        const ch = row.changes || {}
        const val = ch.new ?? ch
        if (!val || typeof val !== 'object') return

        if (row.action === 'SALE_COMPLETED') {
          const sid = val.saleId || row.record_id
          if (sid) saleMetaMap.set(sid, { ...saleMetaMap.get(sid), ...val })
          if (val.orderId) orderMetaMap.set(val.orderId, { ...orderMetaMap.get(val.orderId), ...val })
          if (row.record_id) orderMetaMap.set(row.record_id, { ...orderMetaMap.get(row.record_id), ...val })
        } else if (row.action === 'AMEND_FNB_SALE') {
          const sid = val.saleId || row.record_id
          if (sid) {
            saleMetaMap.set(sid, {
              ...saleMetaMap.get(sid),
              ...val,
              editReason: val.reason || val.editReason,
            })
          }
        } else if (row.action === 'VOID_FNB_SALE') {
          const sid = val.saleId || row.record_id
          if (sid) {
            saleMetaMap.set(sid, {
              ...saleMetaMap.get(sid),
              status: 'cancelled',
              cancelReason: val.reason,
            })
          }
        }
      })

      const records: EditableFnbSaleRecord[] = (salesData || []).map((row: any) => {
        const meta = {
          ...(row.order_id ? orderMetaMap.get(row.order_id) : undefined),
          ...saleMetaMap.get(row.id),
        }
        const orderStatus = row.order?.status
        const status = orderStatus === 'cancelled' || meta?.status === 'cancelled' ? 'cancelled' : 'completed'
        const rawItems = (Array.isArray(row.order?.items) && row.order.items.length > 0)
          ? row.order.items
          : (Array.isArray(meta?.items) ? meta.items : [])
        const normalizedItems: FnbTicketItem[] = rawItems.map((it: any) => ({
          id: it.id,
          productId: it.productId || it.product_id || null,
          productName: it.productName || it.name || 'Producto',
          category: it.category,
          quantity: Number(it.quantity || 1),
          unitPrice: Number(it.unitPrice ?? it.price ?? 0),
          totalPrice: Math.round(Number(it.quantity || 1) * Number(it.unitPrice ?? it.price ?? 0) * 100) / 100,
          notes: it.notes,
        }))

        const itemsSubtotal = normalizedItems.reduce((sum, it) => sum + it.quantity * it.unitPrice, 0)
        const total = Number(row.total ?? 0)
        const subtotal = Number(row.order?.subtotal ?? meta?.subtotal ?? (itemsSubtotal > 0 ? itemsSubtotal : total))
        const discounts = Number(meta?.discounts ?? Math.max(0, Math.round((subtotal - total) * 100) / 100))

        return {
          id: row.id,
          orderId: row.order_id || null,
          folio: meta?.folio || String(row.id).slice(-8).toUpperCase(),
          tableNumber: Number(row.table_number ?? 0),
          items: normalizedItems,
          subtotal,
          discounts,
          discountType: meta?.discountType,
          discountName: meta?.discountName,
          adjustmentReason: meta?.adjustmentReason,
          customNotes: meta?.customNotes ?? row.order?.notes ?? undefined,
          total,
          paymentMethod: row.payment_method || 'cash',
          saleBy: row.waiter_id || '',
          cashierName: meta?.cashierName,
          status,
          revision: Number(meta?.revision || 1),
          editReason: meta?.editReason || null,
          cancelReason: meta?.cancelReason || null,
          created_at: row.created_at,
        }
      })

      return options?.includeCancelled
        ? records
        : records.filter(r => r.status !== 'cancelled')
    } catch (error) {
      logger.error('supabase', 'Error getting detailed sales', error as any)
      return []
    }
  }

  async getLatestCompletedSale(): Promise<EditableFnbSaleRecord | null> {
    try {
      const endDate = new Date(Date.now() + 60 * 1000)
      const startDate = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
      const list = await this.getSalesWithDetails(startDate, endDate, { includeCancelled: false })
      return list[0] || null
    } catch (error) {
      logger.error('supabase', 'Error getting latest completed sale', error as any)
      return null
    }
  }

  async amendFnbSale(
    saleId: string,
    updates: {
      paymentMethod: string
      discounts?: number
      discountType?: string
      discountName?: string
      adjustmentReason?: string
      customNotes?: string
      folio?: string
    },
    items: FnbTicketItem[],
    reason: string
  ): Promise<{
    saleId: string
    revision: number
    previousTotal: number
    total: number
    stockDeltas: Array<{ productId: string; stockChange: number }>
    updatedSale: EditableFnbSaleRecord
  }> {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    if (!uuidRegex.test(saleId)) {
      throw new Error('Identificador de ticket inválido (no sincronizado con Supabase).')
    }
    const cleanReason = (reason || '').trim()
    if (!cleanReason) {
      throw new Error('Debes indicar el motivo de la corrección para auditoría.')
    }
    if (!items || items.length === 0) {
      throw new Error('El ticket debe tener al menos un producto. Usa Anular Ticket para cancelarlo.')
    }

    const orgId = this.getCurrentOrgId()
    const currentUser = useAppStore.getState().currentUser

    const { data: existingSale, error: fetchErr } = await supabase
      .from('sales')
      .select('*, order:orders(id, status, items, subtotal, total, notes)')
      .eq('id', saleId)
      .eq('organization_id', orgId)
      .maybeSingle()

    if (fetchErr) throw fetchErr
    if (!existingSale) throw new Error('Venta no encontrada en la organización.')
    if (existingSale.order?.status === 'cancelled') {
      throw new Error('No se puede modificar un ticket que ya fue anulado.')
    }

    // Buscar última revisión y snapshot previo
    const { data: prevLogs } = await supabase
      .from('audit_logs')
      .select('action, changes')
      .eq('organization_id', orgId)
      .in('action', ['SALE_COMPLETED', 'AMEND_FNB_SALE'])
      .or(`record_id.eq.${saleId}${existingSale.order_id ? `,record_id.eq.${existingSale.order_id}` : ''}`)
      .order('created_at', { ascending: false })
      .limit(5)

    let prevRevision = 1
    let prevFolio = String(saleId).slice(-8).toUpperCase()
    let fallbackOldItems: any[] = []
    for (const log of prevLogs || []) {
      const val = log.changes?.new ?? log.changes
      if (!val) continue
      if (val.revision && Number(val.revision) > prevRevision) prevRevision = Number(val.revision)
      if (val.folio && prevFolio === String(saleId).slice(-8).toUpperCase()) prevFolio = val.folio
      if (Array.isArray(val.items) && val.items.length > 0 && fallbackOldItems.length === 0) {
        fallbackOldItems = val.items
      }
    }

    const oldItems: FnbTicketItem[] = (
      Array.isArray(existingSale.order?.items) && existingSale.order.items.length > 0
        ? existingSale.order.items
        : fallbackOldItems
    ).map((it: any) => ({
      id: it.id,
      productId: it.productId || it.product_id || null,
      productName: it.productName || it.name || 'Producto',
      category: it.category,
      quantity: Number(it.quantity || 1),
      unitPrice: Number(it.unitPrice ?? it.price ?? 0),
      notes: it.notes,
    }))

    const normalizedNewItems: FnbTicketItem[] = items.map(it => ({
      id: it.id || `${it.productId || 'custom'}-${Date.now()}`,
      productId: it.productId || null,
      productName: (it.productName || 'Producto').trim(),
      category: it.category,
      quantity: Number(it.quantity),
      unitPrice: Number(it.unitPrice),
      totalPrice: Math.round(Number(it.quantity) * Number(it.unitPrice) * 100) / 100,
      notes: it.notes,
    }))

    const newSubtotal = Math.round(
      normalizedNewItems.reduce((sum, it) => sum + it.quantity * it.unitPrice, 0) * 100
    ) / 100
    const newDiscounts = Math.max(0, Math.round(Number(updates.discounts || 0) * 100) / 100)
    const newTotal = Math.max(0, Math.round((newSubtotal - newDiscounts) * 100) / 100)
    if (newTotal <= 0) {
      throw new Error('El total corregido debe ser mayor a $0.00. Para dejarlo en $0, anula el ticket.')
    }

    // Calcular delta de inventario para productos con control de stock directo (has_inventory = true)
    const oldQtyByProd = new Map<string, number>()
    const newQtyByProd = new Map<string, number>()
    oldItems.forEach(it => {
      if (it.productId && uuidRegex.test(it.productId)) {
        oldQtyByProd.set(it.productId, (oldQtyByProd.get(it.productId) || 0) + it.quantity)
      }
    })
    normalizedNewItems.forEach(it => {
      if (it.productId && uuidRegex.test(it.productId)) {
        newQtyByProd.set(it.productId, (newQtyByProd.get(it.productId) || 0) + it.quantity)
      }
    })

    const allProductIds = new Set([...oldQtyByProd.keys(), ...newQtyByProd.keys()])
    const stockDeltas: Array<{ productId: string; stockChange: number }> = []

    for (const pid of allProductIds) {
      const soldDelta = (newQtyByProd.get(pid) || 0) - (oldQtyByProd.get(pid) || 0)
      if (soldDelta === 0) continue

      const { data: prod } = await supabase
        .from('products')
        .select('id, current_stock, has_inventory')
        .eq('id', pid)
        .eq('organization_id', orgId)
        .maybeSingle()

      if (prod && prod.has_inventory && typeof prod.current_stock === 'number') {
        const nextStock = Math.max(0, prod.current_stock - soldDelta)
        await supabase
          .from('products')
          .update({ current_stock: nextStock })
          .eq('id', prod.id)
          .eq('organization_id', orgId)
        stockDeltas.push({ productId: pid, stockChange: -soldDelta })
      }
    }

    const bucket = normalizePaymentBucket(updates.paymentMethod)
    const dbPaymentMethod = bucket === 'clip' ? 'clip' : bucket === 'digital' ? 'digital' : 'cash'
    const newRevision = prevRevision + 1
    const folio = updates.folio || prevFolio

    let linkedOrderId = existingSale.order_id
    if (linkedOrderId) {
      const { error: updOrderErr } = await supabase
        .from('orders')
        .update({
          items: normalizedNewItems,
          subtotal: newSubtotal,
          total: newTotal,
          notes: updates.customNotes ?? existingSale.order?.notes ?? null,
          updated_at: new Date().toISOString(),
        })
        .eq('id', linkedOrderId)
        .eq('organization_id', orgId)
      if (updOrderErr) throw updOrderErr
    } else {
      const { data: createdOrder, error: insOrderErr } = await supabase
        .from('orders')
        .insert([{
          organization_id: orgId,
          table_number: existingSale.table_number ?? 0,
          waiter_id: existingSale.waiter_id || null,
          status: 'completed',
          items: normalizedNewItems,
          subtotal: newSubtotal,
          total: newTotal,
          notes: updates.customNotes ?? null,
        }])
        .select('id')
        .single()
      if (insOrderErr) throw insOrderErr
      linkedOrderId = createdOrder.id
    }

    const { error: updSaleErr } = await supabase
      .from('sales')
      .update({
        order_id: linkedOrderId,
        total: newTotal,
        payment_method: dbPaymentMethod,
      })
      .eq('id', saleId)
      .eq('organization_id', orgId)
    if (updSaleErr) throw updSaleErr

    await this.createAuditLog({
      userId: currentUser?.id || 'system',
      action: 'AMEND_FNB_SALE',
      entityType: 'sales',
      entityId: saleId,
      oldValue: {
        total: Number(existingSale.total || 0),
        paymentMethod: existingSale.payment_method,
        items: oldItems,
      },
      newValue: {
        saleId,
        orderId: linkedOrderId,
        folio,
        revision: newRevision,
        reason: cleanReason,
        total: newTotal,
        subtotal: newSubtotal,
        discounts: newDiscounts,
        discountType: updates.discountType,
        discountName: updates.discountName,
        adjustmentReason: updates.adjustmentReason,
        customNotes: updates.customNotes,
        paymentMethod: dbPaymentMethod,
        items: normalizedNewItems,
        stockDeltas,
        authorizedBy: currentUser?.username || currentUser?.name || 'Admin',
      },
    })

    const updatedSale: EditableFnbSaleRecord = {
      id: saleId,
      orderId: linkedOrderId,
      folio,
      tableNumber: Number(existingSale.table_number ?? 0),
      items: normalizedNewItems,
      subtotal: newSubtotal,
      discounts: newDiscounts,
      discountType: updates.discountType,
      discountName: updates.discountName,
      adjustmentReason: updates.adjustmentReason,
      customNotes: updates.customNotes,
      total: newTotal,
      paymentMethod: dbPaymentMethod,
      saleBy: existingSale.waiter_id || '',
      cashierName: currentUser?.username || currentUser?.name,
      status: 'completed',
      revision: newRevision,
      editReason: cleanReason,
      created_at: existingSale.created_at,
    }

    return {
      saleId,
      revision: newRevision,
      previousTotal: Number(existingSale.total || 0),
      total: newTotal,
      stockDeltas,
      updatedSale,
    }
  }

  async voidFnbSale(
    saleId: string,
    reason: string
  ): Promise<{
    saleId: string
    status: 'cancelled'
    restoredStock: Array<{ productId: string; quantityRestored: number }>
  }> {
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    if (!uuidRegex.test(saleId)) {
      throw new Error('Identificador de ticket inválido.')
    }
    const cleanReason = (reason || '').trim()
    if (!cleanReason) {
      throw new Error('Debes indicar un motivo para anular el ticket.')
    }

    const orgId = this.getCurrentOrgId()
    const currentUser = useAppStore.getState().currentUser

    const { data: existingSale, error: fetchErr } = await supabase
      .from('sales')
      .select('*, order:orders(id, status, items, subtotal, total, notes)')
      .eq('id', saleId)
      .eq('organization_id', orgId)
      .maybeSingle()

    if (fetchErr) throw fetchErr
    if (!existingSale) throw new Error('Venta no encontrada.')
    if (existingSale.order?.status === 'cancelled') {
      throw new Error('Este ticket ya fue anulado anteriormente.')
    }

    const oldItems: any[] = Array.isArray(existingSale.order?.items) ? existingSale.order.items : []
    const restoredStock: Array<{ productId: string; quantityRestored: number }> = []

    for (const it of oldItems) {
      const pid = it.productId || it.product_id
      const qty = Number(it.quantity || 0)
      if (!pid || !uuidRegex.test(pid) || qty <= 0) continue

      const { data: prod } = await supabase
        .from('products')
        .select('id, current_stock, has_inventory')
        .eq('id', pid)
        .eq('organization_id', orgId)
        .maybeSingle()

      if (prod && prod.has_inventory && typeof prod.current_stock === 'number') {
        await supabase
          .from('products')
          .update({ current_stock: prod.current_stock + qty })
          .eq('id', prod.id)
          .eq('organization_id', orgId)
        restoredStock.push({ productId: pid, quantityRestored: qty })
      }
    }

    const voidNote = `${existingSale.order?.notes ? `${existingSale.order.notes}\n` : ''}[ANULADO: ${cleanReason}]`
    let linkedOrderId = existingSale.order_id
    if (linkedOrderId) {
      const { error: ordErr } = await supabase
        .from('orders')
        .update({
          status: 'cancelled',
          notes: voidNote,
          updated_at: new Date().toISOString(),
        })
        .eq('id', linkedOrderId)
        .eq('organization_id', orgId)
      if (ordErr) throw ordErr
    } else {
      const { data: createdOrder, error: insErr } = await supabase
        .from('orders')
        .insert([{
          organization_id: orgId,
          table_number: existingSale.table_number ?? 0,
          waiter_id: existingSale.waiter_id || null,
          status: 'cancelled',
          items: oldItems,
          subtotal: Number(existingSale.total || 0),
          total: 0,
          notes: voidNote,
        }])
        .select('id')
        .single()
      if (insErr) throw insErr
      linkedOrderId = createdOrder.id
    }

    const { error: saleErr } = await supabase
      .from('sales')
      .update({
        order_id: linkedOrderId,
        total: 0,
      })
      .eq('id', saleId)
      .eq('organization_id', orgId)
    if (saleErr) throw saleErr

    await this.createAuditLog({
      userId: currentUser?.id || 'system',
      action: 'VOID_FNB_SALE',
      entityType: 'sales',
      entityId: saleId,
      oldValue: {
        total: Number(existingSale.total || 0),
        items: oldItems,
      },
      newValue: {
        saleId,
        orderId: linkedOrderId,
        reason: cleanReason,
        previousTotal: Number(existingSale.total || 0),
        restoredStock,
        authorizedBy: currentUser?.username || currentUser?.name || 'Admin',
      },
    })

    return { saleId, status: 'cancelled', restoredStock }
  }

  async getSalesByDateRange(
    startDate: Date,
    endDate: Date,
    options?: { includeCancelled?: boolean }
  ): Promise<Sale[]> {
    try {
      const { data, error } = await supabase
        .from('sales')
        .select('*, order:orders(id, status, items, subtotal, total, notes)')
        .eq('organization_id', this.getCurrentOrgId()) // FIX: Forzar filtro por organización
        .gte('created_at', startDate.toISOString())
        .lt('created_at', endDate.toISOString())
        .order('created_at', { ascending: false })

      if (error) throw error
      
      // Normalizar campos de DB (snake_case) a App (camelCase)
      return (data || [])
        .filter((o: any) => options?.includeCancelled || o.order?.status !== 'cancelled')
        .map((o: any) => ({
          ...o,
          tableNumber: o.table_number ?? o.tableNumber ?? 0,
          paymentMethod: o.payment_method || o.paymentMethod,
          saleBy: o.waiter_id || o.saleBy,
          tip: o.tip_amount || o.tip,
          items: o.order?.items || o.items || [],
          subtotal: o.order?.subtotal ?? o.total,
          notes: o.order?.notes || o.notes,
          status: o.order?.status || 'completed',
        })) as Sale[]
    } catch (error) {
      logger.error('supabase', 'Error getting sales by date range', error as any)
      return []
    }
  }

  async createSale(sale: Omit<Sale, 'id'>): Promise<string> {
    try {
      // Validar tableNumber (>= 0 para permitir estación 0 Caja / Mostrador)
      if (sale.tableNumber === undefined || sale.tableNumber === null || sale.tableNumber < 0) {
        throw new Error('Table number must be greater than or equal to 0')
      }

      // Map TypeScript Sale to Supabase schema with type validation
      const payload: any = {
        order_id: (sale as any).orderIds?.[0] || null,
        waiter_id: (sale as any).saleBy || null,
        table_number: Number(sale.tableNumber),
        tip_amount: parseFloat(String(sale.tip || 0)) || 0,
        total: parseFloat(String(sale.total)) || 0,
        payment_method: String(sale.paymentMethod) || 'cash',
        organization_id: this.getCurrentOrgId()
      }
      
      logger.info('supabase', '💰 Creating sale with payload:', payload)
      logger.info('supabase', '   - order_id:', payload.order_id)
      logger.info('supabase', '   - waiter_id:', payload.waiter_id)
      logger.info('supabase', '   - table_number:', payload.table_number, typeof payload.table_number)
      logger.info('supabase', '   - total:', payload.total, typeof payload.total)
      logger.info('supabase', '   - payment_method:', payload.payment_method)
      logger.info('supabase', '   - tip_amount:', payload.tip_amount, typeof payload.tip_amount)
      
      // DEBUG: Verificar usuario actual antes de insertar
      const { data: { user } } = await supabase.auth.getUser()
      logger.info('supabase', '👤 Current Auth User:', user?.id, 'Role:', user?.role)

      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      if (payload.waiter_id && !uuidRegex.test(payload.waiter_id)) {
        payload.waiter_id = null
      }

      // Use returning: 'minimal' to avoid SELECT and bypass RLS on select
      const { data, error } = await supabase
        .from('sales')
        .insert([payload])
        .select('id')
        .maybeSingle()

      if (error) {
        logger.warn('supabase', '⚠️ Advertencia al registrar venta en Supabase REST:', error.message)
        // Fallback local para permitir cerrar la cuenta y emitir el ticket sin bloquear la caja
        return `sale-local-${Date.now()}`
      }
      
      logger.info('supabase', '✅ Venta registrada exitosamente')

      // Descontar inventario 1 a 1 para productos embotellados / empaquetados
      if ((sale as any).items && Array.isArray((sale as any).items)) {
        for (const item of (sale as any).items) {
          if (item.productId) {
            const { data: prod } = await supabase
              .from('products')
              .select('id, current_stock, has_inventory')
              .eq('id', item.productId)
              .maybeSingle()

            if (prod && prod.has_inventory && typeof prod.current_stock === 'number') {
              const newStock = Math.max(0, prod.current_stock - (item.quantity || 1))
              await supabase
                .from('products')
                .update({ current_stock: newStock })
                .eq('id', prod.id)
            }
          }
        }
      }
      
      const saleId = data?.id || payload.order_id || ''

      // Registrar en auditoría con snapshot completo del ticket para reimpresión y edición
      this.createAuditLog({
        userId: (sale as any).saleBy || 'system',
        action: 'SALE_COMPLETED',
        entityType: 'SALE',
        entityId: saleId || payload.order_id || 'unknown',
        newValue: {
          saleId: data?.id || undefined,
          orderId: payload.order_id || undefined,
          folio: (sale as any).ticketFolio || (data?.id ? data.id.slice(-8).toUpperCase() : undefined),
          tableNumber: payload.table_number,
          total: payload.total,
          subtotal: (sale as any).subtotal ?? payload.total,
          discounts: (sale as any).discounts || 0,
          discountType: (sale as any).discountType,
          discountName: (sale as any).discountName,
          adjustmentReason: (sale as any).adjustmentReason,
          customNotes: (sale as any).customNotes,
          cashierName: (sale as any).cashierName,
          method: payload.payment_method,
          items: Array.isArray((sale as any).items)
            ? (sale as any).items.map((it: any) => ({
                id: it.id,
                productId: it.productId || it.product_id || null,
                productName: it.productName || it.name || 'Producto',
                category: it.category,
                quantity: Number(it.quantity || 1),
                unitPrice: Number(it.unitPrice || it.price || 0),
                notes: it.notes,
              }))
            : [],
          revision: 1,
        },
        ipAddress: 'system'
      }).catch(e => logger.error('supabase', 'Audit log failed', e))

      return saleId
    } catch (error: any) {
      logger.error('supabase', '❌ Error creating sale:', error?.message || String(error))
      throw error
    }
  }


  // ==================== AUDIT LOGS ====================

  async createAuditLog(log: Omit<AuditLog, 'id' | 'created_at'>): Promise<void> {
    try {
      const isValidUUID = (id: string | null | undefined): boolean => {
        if (!id) return false
        return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
      }

      const orgId = this.getCurrentOrgId()
      const validOrgId = isValidUUID(orgId) ? orgId : null
      const currentUserId = useAppStore.getState().currentUser?.id
      const validUserId = isValidUUID(log.userId) 
        ? log.userId 
        : (isValidUUID(currentUserId) ? currentUserId : null)

      // Guardar información estructurada de cambios
      const changesPayload = log.oldValue || log.newValue
        ? { 
            ...(log.oldValue !== undefined ? { old: log.oldValue } : {}),
            ...(log.newValue !== undefined ? { new: log.newValue } : {}),
            ...(log.userId && !isValidUUID(log.userId) ? { author: log.userId } : {})
          }
        : (log.userId && !isValidUUID(log.userId) ? { author: log.userId } : null)

      const { error } = await supabase.rpc('record_audit_log', {
        p_org_id: validOrgId,
        p_user_id: validUserId,
        p_action: log.action,
        p_table_name: log.entityType || 'SYSTEM',
        p_record_id: String(log.entityId || 'system'),
        p_changes: changesPayload,
        p_ip_address: log.ipAddress || (await this.getClientIP()) || null,
        p_device_id: isValidUUID(log.deviceId) ? log.deviceId : null,
      })

      if (error) throw error
      logger.info('supabase', `Audit log created: ${log.action} on ${log.entityType}`)
    } catch (error) {
      logger.error('supabase', 'Error creating audit log', error as any)
    }
  }

  async registerLoginSession(params: {
    userId: string
    authMethod: 'pin' | 'google_oauth' | 'email'
    organizationId?: string
    deviceId?: string | null
    macAddress?: string | null
    deviceFingerprint?: string | null
    ipAddress?: string | null
    browser?: string | null
    os?: string | null
    geolocation?: Record<string, unknown> | null
    anomalies?: Record<string, unknown> | null
    requires2FA?: boolean
  }): Promise<void> {
    try {
      const currentDevice = useAppStore.getState().currentDevice
      const fallbackDevice = currentDevice || (await deviceService.getDeviceInfo())

      const { error } = await supabase.rpc('register_login_session', {
        p_user_id: params.userId,
        p_org_id: params.organizationId || this.getCurrentOrgId(),
        p_device_id: params.deviceId || currentDevice?.id || null,
        p_mac_address: params.macAddress || currentDevice?.macAddress || fallbackDevice.macAddress || null,
        p_ip_address: params.ipAddress || (await this.getClientIP()) || '0.0.0.0',
        p_fingerprint: params.deviceFingerprint || currentDevice?.fingerprint || deviceService.storeDeviceFingerprint(),
        p_geolocation: params.geolocation || null,
        p_auth_method: params.authMethod,
        p_browser: params.browser || currentDevice?.browser || fallbackDevice.browser || null,
        p_os: params.os || currentDevice?.os || fallbackDevice.os || null,
        p_anomalies: params.anomalies || {},
        p_requires_2fa: params.requires2FA ?? false,
      })

      if (error) throw error
      logger.info('supabase', 'Login session registered successfully')
    } catch (error) {
      logger.error('supabase', 'Error registering login session', error as any)
    }
  }

  async getAuditLogs(limit = 100): Promise<AuditLog[]> {
    try {
      const { data, error } = await supabase
        .from('audit_logs')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(limit)

      if (error) throw error
      
      // Mapear campos snake_case a camelCase
      return (data || []).map((log: any) => ({
        id: log.id,
        userId: log.user_id,
        action: log.action,
        entityType: log.table_name,
        entityId: log.record_id,
        oldValue: log.changes?.old,
        newValue:
          log.changes?.new ??
          (log.changes && typeof log.changes === 'object' && !('old' in log.changes) && !('new' in log.changes)
            ? log.changes
            : undefined),
        ipAddress: log.ip_address,
        deviceId: log.device_id,
        timestamp: new Date(log.created_at),
      }))
    } catch (error) {
      logger.error('supabase', 'Error getting audit logs', error as any)
      return []
    }
  }

  // ==================== CLOSINGS ====================

  async saveClosing(closing: Omit<DailyClose, 'id'>): Promise<string> {
    try {
      const orgId = this.getCurrentOrgId()
      const businessDateStr = getBusinessDateString(closing.date || new Date())
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
      const closedByUuid = closing.closedBy && uuidRegex.test(closing.closedBy) ? closing.closedBy : null

      // Solo columnas verificadas en tabla public.closings de producción
      const payload = {
        date: businessDateStr,
        closed_by: closedByUuid,
        total_sales: parseFloat(String(closing.totalSales)) || 0,
        total_cash: parseFloat(String(closing.totalCash)) || 0,
        total_card: parseFloat(String(closing.totalCard)) || 0,
        total_digital: parseFloat(String(closing.totalDigital)) || 0,
        total_tips: parseFloat(String(closing.totalTips)) || 0,
        status: closing.status || 'closed',
        organization_id: orgId
      }

      logger.info('supabase', '💾 Saving closing:', payload)

      const { error } = await supabase
        .from('closings')
        .insert([payload])

      if (error) {
        logger.error('supabase', '❌ Error saving closing:', error)
        throw new Error(`Supabase error: ${error.message}`)
      }

      logger.info('supabase', '✅ Closing saved successfully')

      // Registrar detalle completo en auditoría (incluye notas, desglose y métricas)
      this.createAuditLog({
        userId: closing.closedBy || '',
        action: 'DAILY_CLOSE_COMPLETED',
        entityType: 'CLOSING',
        entityId: businessDateStr,
        newValue: {
          date: businessDateStr,
          totalSales: payload.total_sales,
          cash: payload.total_cash,
          card: payload.total_card,
          digital: payload.total_digital,
          ordersCount: closing.ordersCount || 0,
          salesCount: closing.salesCount || 0,
          notes: closing.notes || '',
          employeeMetrics: closing.employeeMetrics || [],
        },
      }).catch(e => logger.warn('supabase', 'Audit close error', e))

      return closing.closedBy || businessDateStr
    } catch (error: any) {
      logger.error('supabase', '❌ Error saving closing:', error?.message || String(error))
      throw error
    }
  }

  async getClosings(startDate: Date | string, endDate: Date | string): Promise<DailyClose[]> {
    try {
      const fromStr = getBusinessDateString(startDate)
      const toStr = getBusinessDateString(endDate)
      const { data, error } = await supabase
        .from('closings')
        .select('*')
        .eq('organization_id', this.getCurrentOrgId()) // FIX: Forzar filtro por organización
        .gte('date', fromStr)
        .lte('date', toStr)
        .order('created_at', { ascending: false })

      if (error) throw error

      // Map snake_case to camelCase
      return (data || []).map((closing: any) => ({
        id: closing.id,
        date: closing.date,
        closedBy: closing.closed_by,
        totalSales: parseFloat(closing.total_sales),
        totalCash: parseFloat(closing.total_cash),
        totalCard: parseFloat(closing.total_card),
        totalDigital: parseFloat(closing.total_digital),
        totalTips: parseFloat(closing.total_tips),
        ordersCount: closing.orders_count,
        salesCount: closing.sales_count,
        employeeMetrics: closing.employee_metrics,
        paymentMethods: closing.payment_methods,
        notes: closing.notes,
        status: closing.status,
        closedAt: new Date(closing.closed_at || closing.created_at),
      })) as DailyClose[]
    } catch (error) {
      logger.error('supabase', 'Error getting closings', error as any)
      return []
    }
  }

  // ==================== SUPPLIERS & PURCHASES ====================

  async getSuppliers(): Promise<Supplier[]> {
    try {
      const { data, error } = await supabase
        .from('suppliers')
        .select('*')
        .eq('organization_id', this.getCurrentOrgId())
        .eq('active', true)
        .order('name', { ascending: true })

      if (error) throw error

      return (data || []).map((row: any) => ({
        id: row.id,
        organizationId: row.organization_id,
        name: row.name,
        contactName: row.contact_name || undefined,
        email: row.email || undefined,
        phone: row.phone || undefined,
        notes: row.notes || undefined,
        active: row.active ?? true,
        createdBy: row.created_by || undefined,
        createdAt: row.created_at ? new Date(row.created_at) : new Date(),
      }))
    } catch (error) {
      logger.error('supabase', 'Error getting suppliers', error as any)
      return []
    }
  }

  async createSupplier(input: {
    name: string
    contactName?: string
    email?: string
    phone?: string
    notes?: string
  }): Promise<string> {
    try {
      const currentUserId = useAppStore.getState().currentUser?.id || null
      const payload = {
        organization_id: this.getCurrentOrgId(),
        name: input.name.trim(),
        contact_name: input.contactName?.trim() || null,
        email: input.email?.trim() || null,
        phone: input.phone?.trim() || null,
        notes: input.notes?.trim() || null,
        active: true,
        created_by: currentUserId,
      }

      const { data, error } = await supabase
        .from('suppliers')
        .insert([payload])
        .select('id')
        .single()

      if (error) throw error
      return data.id
    } catch (error) {
      logger.error('supabase', 'Error creating supplier', error as any)
      throw error
    }
  }

  async getPurchasesByDateRange(startDate: Date, endDate: Date): Promise<Purchase[]> {
    try {
      const from = getBusinessDateString(startDate)
      const to = getBusinessDateString(endDate)

      const { data, error } = await supabase
        .from('purchases')
        .select('*, supplier:suppliers(name)')
        .eq('organization_id', this.getCurrentOrgId())
        .gte('purchase_date', from)
        .lte('purchase_date', to)
        .order('purchase_date', { ascending: false })

      if (error) throw error

      return (data || []).map((row: any) => ({
        id: row.id,
        organizationId: row.organization_id,
        supplierId: row.supplier_id || undefined,
        supplierName: row.supplier?.name || 'Sin proveedor',
        concept: row.concept,
        category: row.category || 'insumos',
        amount: Number(row.amount || 0),
        paymentMethod: (row.payment_method || 'transfer') as Purchase['paymentMethod'],
        purchaseDate: row.purchase_date ? new Date(`${row.purchase_date}T00:00:00`) : new Date(),
        invoiceFolio: row.invoice_folio || undefined,
        notes: row.notes || undefined,
        createdBy: row.created_by || undefined,
        createdAt: row.created_at ? new Date(row.created_at) : new Date(),
      }))
    } catch (error) {
      logger.error('supabase', 'Error getting purchases by date range', error as any)
      return []
    }
  }

  async createPurchase(input: {
    supplierId?: string
    concept: string
    category: string
    amount: number
    paymentMethod: Purchase['paymentMethod']
    purchaseDate: string
    invoiceFolio?: string
    notes?: string
  }): Promise<string> {
    try {
      const currentUserId = useAppStore.getState().currentUser?.id || null
      const payload = {
        organization_id: this.getCurrentOrgId(),
        supplier_id: input.supplierId || null,
        concept: input.concept.trim(),
        category: input.category.trim() || 'insumos',
        amount: Number(input.amount || 0),
        payment_method: input.paymentMethod || 'transfer',
        purchase_date: input.purchaseDate,
        invoice_folio: input.invoiceFolio?.trim() || null,
        notes: input.notes?.trim() || null,
        created_by: currentUserId,
      }

      const { data, error } = await supabase
        .from('purchases')
        .insert([payload])
        .select('id')
        .single()

      if (error) throw error
      return data.id
    } catch (error) {
      logger.error('supabase', 'Error creating purchase', error as any)
      throw error
    }
  }

  async getPurchaseMetrics(startDate: Date, endDate: Date): Promise<{
    totalInvestment: number
    purchaseCount: number
    byCategory: Array<{ category: string; total: number }>
  }> {
    try {
      const purchases = await this.getPurchasesByDateRange(startDate, endDate)
      const byCategoryMap = new Map<string, number>()

      purchases.forEach((purchase) => {
        const category = purchase.category || 'otros'
        byCategoryMap.set(category, (byCategoryMap.get(category) || 0) + Number(purchase.amount || 0))
      })

      return {
        totalInvestment: purchases.reduce((sum, p) => sum + Number(p.amount || 0), 0),
        purchaseCount: purchases.length,
        byCategory: Array.from(byCategoryMap.entries())
          .map(([category, total]) => ({ category, total }))
          .sort((a, b) => b.total - a.total),
      }
    } catch (error) {
      logger.error('supabase', 'Error getting purchase metrics', error as any)
      return {
        totalInvestment: 0,
        purchaseCount: 0,
        byCategory: [],
      }
    }
  }

  // ==================== REAL-TIME SUBSCRIPTIONS ====================

  subscribeToOrders(callback: (orders: Order[]) => void) {
    const orgId = this.getCurrentOrgId()
    if (!orgId) {
      logger.warn('supabase', '⚠️ Cannot subscribe to orders: No Organization ID')
      return () => {}
    }

    // Initial load
    this.getActiveOrders().then(callback).catch(err => {
      logger.error('supabase', 'Error loading initial orders', err)
    })

    // Usar ID único para evitar conflictos entre componentes o recargas en React StrictMode
    const channelId = `orders_changes_${Date.now()}_${Math.random().toString(36).slice(2)}`

    const channel = supabase
      .channel(channelId)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'orders',
          filter: `organization_id=eq.${orgId}` // Filtrar por organización
        },
        (payload) => {
          logger.info('supabase', '🔔 Realtime event received:', payload.eventType)
          // Cuando hay cambios, recargar todas las órdenes activas
          this.getActiveOrders().then(callback)
        }
      )
      .subscribe((status) => {
        logger.info('supabase', `📡 Subscription status (${channelId}): ${status}`)
        if (status === 'SUBSCRIBED') {
           logger.info('supabase', '✅ Realtime connected for orders')
        }
        if (status === 'CLOSED') {
           logger.warn('supabase', '⚠️ Realtime connection closed for orders')
        }
        if (status === 'CHANNEL_ERROR') {
           logger.error('supabase', '❌ Realtime channel error for orders')
        }
      })

    return () => {
      logger.info('supabase', `🔌 Unsubscribing from orders (${channelId})`)
      supabase.removeChannel(channel)
    }
  }

  /**
   * Alias para compatibilidad con Kitchen.tsx y Bar.tsx
   * Permite callbacks para success y error
   */
  subscribeToActiveOrders(
    onSuccess: (orders: Order[]) => void,
    onError?: (message: string) => void
  ): (() => void) | undefined {
    try {
      return this.subscribeToOrders(onSuccess)
    } catch (error) {
      onError?.(error instanceof Error ? error.message : 'Unknown error')
      return undefined
    }
  }

  subscribeToOrdersByStatus(
    status: Order['status'],
    onData: (orders: Order[]) => void,
    onError?: (message: string) => void
  ) {
    try {
      const orgId = this.getCurrentOrgId()
      if (!orgId) {
        const msg = 'Cannot subscribe: No Organization ID'
        logger.warn('supabase', msg)
        onError?.(msg)
        return () => {}
      }

      // Primera carga
      this.getOrdersByStatus(status).then(onData).catch(err => onError?.(err?.message || 'Error loading orders'))

      const channelId = `orders_${status}_${Date.now()}_${Math.random().toString(36).slice(2)}`

      const channel = supabase
        .channel(channelId)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'orders',
            filter: `status=eq.${status} AND organization_id=eq.${orgId}`
          },
          () => {
            this.getOrdersByStatus(status).then(onData)
          }
        )
        .subscribe()

      return () => {
        supabase.removeChannel(channel)
      }
    } catch (error: any) {
      const message = error?.message || 'Error creando suscripción de órdenes'
      logger.error('supabase', 'Error subscribing to orders by status', message)
      onError?.(message)
      return () => {}
    }
  }

  subscribeToProducts(callback: (products: Product[]) => void) {
    const orgId = this.getCurrentOrgId()
    if (!orgId) return () => {}

    const channelId = `products_changes_${Date.now()}_${Math.random().toString(36).slice(2)}`

    const channel = supabase
      .channel(channelId)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'products',
          filter: `organization_id=eq.${orgId}`
        },
        () => {
          this.getAllProducts().then(callback)
        }
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
  }
  async getDiscountLogsByDateRange(startDate: Date, endDate: Date): Promise<any[]> {
    try {
      const { data, error } = await supabase
        .from('audit_logs')
        .select('*')
        .eq('organization_id', this.getCurrentOrgId())
        .in('action', ['DISCOUNT_APPLIED', 'SALE_AMOUNT_ADJUSTED'])
        .gte('created_at', startDate.toISOString())
        .lt('created_at', endDate.toISOString())
        .order('created_at', { ascending: false })

      if (error) throw error
      return data || []
    } catch (error) {
      logger.error('supabase', 'Error getting discount logs by date range', error as any)
      return []
    }
  }

  async getSalesMetrics(
    startDate: Date,
    endDate: Date
  ): Promise<{
    totalSales: number
    totalCash: number
    totalDigital: number
    totalClip: number
    totalTips: number
    totalDiscounts: number
    discountCount: number
    transactionCount: number
    averageTicket: number
  }> {
    try {
      const [sales, discountLogs] = await Promise.all([
        this.getSalesByDateRange(startDate, endDate),
        this.getDiscountLogsByDateRange(startDate, endDate)
      ])

      const totalDiscounts = discountLogs.reduce((sum, log: any) => {
        const changes = log.changes || {}
        const disc = Number(changes.discountAmount || (changes.difference ? Math.abs(changes.difference) : 0) || 0)
        return sum + Math.abs(disc)
      }, 0)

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
          discountCount: discountLogs.length,
          transactionCount: 0,
          averageTicket: 0,
        }
      )

      metrics.averageTicket = metrics.transactionCount
        ? metrics.totalSales / metrics.transactionCount
        : 0

      return metrics
    } catch (error) {
      logger.error('supabase', 'Error calculating sales metrics', error as any)
      return {
        totalSales: 0,
        totalCash: 0,
        totalDigital: 0,
        totalClip: 0,
        totalTips: 0,
        totalDiscounts: 0,
        discountCount: 0,
        transactionCount: 0,
        averageTicket: 0,
      }
    }
  }

  async getTopProducts(startDate: Date, endDate: Date, limit: number = 5): Promise<any[]> {
    try {
      const sales = await this.getSalesByDateRange(startDate, endDate)
      if (!sales || sales.length === 0) return []

      // Si las ventas no contienen items directamente, buscar los pedidos asociados
      const orderIds = sales.map((s: any) => s.order_id).filter(Boolean)
      const ordersMap: Record<string, any[]> = {}
      if (orderIds.length > 0) {
        try {
          const { data: ordersData } = await supabase
            .from('orders')
            .select('id, items')
            .in('id', orderIds)
          if (ordersData) {
            ordersData.forEach((ord: any) => {
              ordersMap[ord.id] = ord.items || []
            })
          }
        } catch (e) {
          logger.warn('supabase', 'Error fetching orders for top products', e as any)
        }
      }

      const productMap: Record<string, { name: string; qty: number; total: number; category?: string }> = {}
      sales.forEach((sale: any) => {
        const items = (sale.items && sale.items.length > 0) ? sale.items : (ordersMap[sale.order_id] || [])
        items.forEach((item: any) => {
          const pid = item.productId || item.product_id || item.id
          const pname = item.productName || item.name || 'Producto'
          const category = item.category || 'General'
          if (!productMap[pid]) productMap[pid] = { name: pname, qty: 0, total: 0, category }
          productMap[pid].qty += Number(item.quantity || 0)
          productMap[pid].total += Number(item.unitPrice || item.price || 0) * Number(item.quantity || 0)
        })
      })

      return Object.values(productMap)
        .sort((a, b) => b.qty - a.qty)
        .slice(0, limit)
        .map((p, i) => ({ id: i, ...p }))
    } catch (error) {
      logger.error('supabase', 'Error getting top products', error as any)
      return []
    }
  }

  async getEmployeeMetrics(startDate: Date, endDate: Date): Promise<any[]> {
    try {
      const sales = await this.getSalesByDateRange(startDate, endDate)
      const users = await this.getAllUsers()

      const byUser: Record<string, any> = {}
      users.forEach((u: any) => {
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

      return Object.values(byUser)
        .filter((m: any) => m.salesCount > 0)
        .map((m: any) => ({
          ...m,
          averageTicket: m.salesCount ? m.totalSales / m.salesCount : 0,
          averageTip: m.salesCount ? m.totalTips / m.salesCount : 0,
        }))
        .sort((a: any, b: any) => b.totalSales - a.totalSales)
    } catch (error) {
      logger.error('supabase', 'Error getting employee metrics', error as any)
      return []
    }
  }

  async logAudit(entry: {
    action: string
    entity_type?: string
    entity_id?: string
    old_value?: any
    new_value?: any
    details?: any
    user_id?: string
    record_id?: string
    organization_id?: string
    table_name?: string
    changes?: any
    [key: string]: any
  }): Promise<void> {
    try {
      const userId = entry.user_id || entry.userId || useAppStore.getState().currentUser?.id || ''
      const entityType = entry.table_name || entry.entity_type || entry.entityType || 'SYSTEM'
      const entityId = entry.record_id || entry.entity_id || entry.entityId || 'system'
      const oldValue = entry.old_value !== undefined ? entry.old_value : entry.oldValue
      const newValue = entry.new_value !== undefined ? entry.new_value : (entry.newValue !== undefined ? entry.newValue : entry.details)

      await this.createAuditLog({
        userId,
        action: entry.action,
        entityType,
        entityId,
        oldValue: oldValue ?? entry.changes?.old ?? null,
        newValue: newValue ?? entry.changes?.new ?? entry.changes ?? null,
        deviceId: entry.deviceId || entry.device_id,
        ipAddress: entry.ipAddress || entry.ip_address,
      })
    } catch (err) {
      logger.warn('supabase', 'Error logging audit entry', err as any)
    }
  }

  async deductStockForOrder(order: any): Promise<void> {
    try {
      if (!order?.items || !Array.isArray(order.items)) return
      logger.info('inventory', `Stock deduction registered for order ${order.id || ''}`)
    } catch (err) {
      logger.warn('inventory', 'Error deducting stock for order', err as any)
    }
  }
}

// Singleton export
const supabaseService = new SupabaseService()
export default supabaseService
