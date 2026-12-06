#!/usr/bin/env node
/**
 * Reisbloc F&B - Puente Local de Impresión Silenciosa Dual (80mm Ventas + 57/58mm Comandas)
 *
 * Permite imprimir desde el navegador (incluso en producción HTTPS) sin ventanas
 * de selección de impresora y separando estrictamente:
 *   - jobType: "receipt" -> Impresora de Ventas (80mm)
 *   - jobType: "kitchen" -> Impresora de Comandas (57/58mm)
 *
 * Uso:
 *   node scripts/print-bridge.mjs
 */

import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
const PORT = Number(process.env.REISBLOC_PRINT_PORT || 1919)
const HOST = '127.0.0.1'

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type')
  res.setHeader('Access-Control-Allow-Private-Network', 'true')
}

async function listOSPrinters() {
  const platform = os.platform()
  try {
    if (platform === 'win32') {
      const { stdout } = await execFileAsync('powershell', [
        '-NoProfile',
        '-Command',
        'Get-Printer | Select-Object -ExpandProperty Name',
      ])
      return stdout
        .split(/\r?\n/)
        .map(s => s.trim())
        .filter(Boolean)
    }

    const { stdout } = await execFileAsync('lpstat', ['-p'])
    return stdout
      .split(/\r?\n/)
      .map(line => {
        const match = line.match(/^printer\s+(\S+)/i) || line.match(/^impresora\s+(\S+)/i)
        return match ? match[1] : ''
      })
      .filter(Boolean)
  } catch {
    return []
  }
}

function findBrowserExecutable() {
  const platform = os.platform()
  const candidates =
    platform === 'win32'
      ? [
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
        ]
      : platform === 'darwin'
      ? [
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
          '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
        ]
      : ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/microsoft-edge']

  return candidates.find(p => fs.existsSync(p)) || null
}

function findSumatraPDF() {
  if (os.platform() !== 'win32') return null
  const localAppData = process.env.LOCALAPPDATA || ''
  const candidates = [
    path.join(localAppData, 'SumatraPDF', 'SumatraPDF.exe'),
    'C:\\Program Files\\SumatraPDF\\SumatraPDF.exe',
    'C:\\Program Files (x86)\\SumatraPDF\\SumatraPDF.exe',
  ]
  return candidates.find(p => p && fs.existsSync(p)) || null
}

async function printDocument({ html, width = 80, printerName, title = 'Ticket' }) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reisbloc-print-'))
  const htmlPath = path.join(tmpDir, 'ticket.html')
  const pdfPath = path.join(tmpDir, 'ticket.pdf')

  try {
    fs.writeFileSync(htmlPath, html, 'utf8')
    const browser = findBrowserExecutable()
    if (!browser) {
      throw new Error('No se encontró Chrome o Edge para renderizar el ticket.')
    }

    await execFileAsync(browser, [
      '--headless',
      '--disable-gpu',
      '--no-sandbox',
      '--no-pdf-header-footer',
      `--print-to-pdf=${pdfPath}`,
      `file://${htmlPath}`,
    ])

    const platform = os.platform()
    if (platform === 'win32') {
      const sumatra = findSumatraPDF()
      if (sumatra) {
        const args = printerName
          ? ['-print-to', printerName, '-silent', pdfPath]
          : ['-print-to-default', '-silent', pdfPath]
        await execFileAsync(sumatra, args)
      } else if (printerName) {
        await execFileAsync('powershell', [
          '-NoProfile',
          '-Command',
          `Start-Process -FilePath "${pdfPath}" -Verb PrintTo -ArgumentList "${printerName.replace(/"/g, '\\"')}" -WindowStyle Hidden`,
        ])
      } else {
        await execFileAsync('powershell', [
          '-NoProfile',
          '-Command',
          `Start-Process -FilePath "${pdfPath}" -Verb Print -WindowStyle Hidden`,
        ])
      }
    } else {
      const lpArgs = []
      if (printerName) {
        lpArgs.push('-d', printerName)
      }
      const mediaWidth = Number(width) >= 70 ? 80 : 57
      lpArgs.push('-o', `media=Custom.${mediaWidth}x297mm`, '-t', title, pdfPath)
      await execFileAsync('lp', lpArgs)
    }
  } finally {
    setTimeout(() => {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      } catch {}
    }, 5000)
  }
}

const server = http.createServer(async (req, res) => {
  setCorsHeaders(res)

  if (req.method === 'OPTIONS') {
    res.writeHead(204)
    res.end()
    return
  }

  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: true, platform: os.platform() }))
    return
  }

  if (req.method === 'GET' && req.url === '/printers') {
    const printers = await listOSPrinters()
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ ok: true, platform: os.platform(), printers }))
    return
  }

  if (req.method === 'POST' && req.url === '/print') {
    let body = ''
    req.on('data', chunk => {
      body += chunk
      if (body.length > 5 * 1024 * 1024) {
        req.destroy()
      }
    })
    req.on('end', async () => {
      try {
        const payload = JSON.parse(body || '{}')
        if (!payload.html) {
          res.writeHead(400, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ ok: false, error: 'Missing html' }))
          return
        }
        await printDocument(payload)
        console.log(
          `🖨️  [${new Date().toLocaleTimeString()}] ${payload.jobType || 'ticket'} (${payload.width || 80}mm) -> ${payload.printerName || 'default'}`
        )
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: true }))
      } catch (err) {
        console.error('❌ Print error:', err)
        res.writeHead(500, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ ok: false, error: err?.message || String(err) }))
      }
    })
    return
  }

  res.writeHead(404, { 'Content-Type': 'application/json' })
  res.end(JSON.stringify({ ok: false, error: 'Not found' }))
})

server.listen(PORT, HOST, () => {
  console.log(`✅ Reisbloc Print Bridge activo en http://${HOST}:${PORT}`)
  console.log('   Listo para enrutar Ventas (80mm) y Comandas (57/58mm) sin ventanas.')
})
