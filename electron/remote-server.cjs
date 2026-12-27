const http = require("node:http")
const os = require("node:os")
const path = require("node:path")
const fs = require("node:fs/promises")
const { randomBytes, randomInt, timingSafeEqual } = require("node:crypto")

const TRANSLATIONS = new Set(["amp", "niv", "nlt", "kjv", "asv", "web", "wmb", "bsb"])
const MAX_BODY_BYTES = 1024
const MAX_PAIR_ATTEMPTS = 5
const STATIC_FILES = {
  "/": ["remote.html", "text/html; charset=utf-8"],
  "/remote": ["remote.html", "text/html; charset=utf-8"],
  "/remote.js": ["remote.js", "text/javascript; charset=utf-8"],
  "/remote.css": ["remote.css", "text/css; charset=utf-8"],
  "/bible-books.js": ["../shared/bible-books.js", "text/javascript; charset=utf-8"]
}

function isPrivateIpv4(address) {
  const parts = String(address).split(".").map(Number)
  if (parts.length !== 4 || parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false
  return parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168)
}

function getLanAddresses(interfaces = os.networkInterfaces()) {
  const addresses = []
  for (const [label, entries] of Object.entries(interfaces)) {
    for (const entry of entries || []) {
      if ((entry.family !== "IPv4" && entry.family !== 4) || entry.internal || !isPrivateIpv4(entry.address)) continue
      if (!addresses.some((item) => item.address === entry.address)) addresses.push({ label, address: entry.address })
    }
  }
  return addresses.sort((a, b) => Number(/wi.?fi|wlan/i.test(b.label)) - Number(/wi.?fi|wlan/i.test(a.label)))
}

function constantEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string") return false
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  return a.length === b.length && timingSafeEqual(a, b)
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  })
  response.end(JSON.stringify(body))
}

async function readJson(request) {
  if (!request.headers["content-type"]?.startsWith("application/json")) throw Object.assign(new Error("JSON erwartet."), { status: 415 })
  let text = ""
  for await (const chunk of request) {
    text += chunk.toString("utf8")
    if (Buffer.byteLength(text) > MAX_BODY_BYTES) throw Object.assign(new Error("Anfrage zu groß."), { status: 413 })
  }
  try { return JSON.parse(text) } catch { throw Object.assign(new Error("Ungültiges JSON."), { status: 400 }) }
}

function createRemoteServer({ onCommand, getState, addresses = null, host = "0.0.0.0" }) {
  let server = null
  let token = null
  let pairingCode = null
  let sessionAddresses = []
  const failedAttempts = new Map()

  function sessionInfo() {
    if (!server?.listening) return { ok: true, active: false }
    const port = server.address().port
    return {
      ok: true,
      active: true,
      code: pairingCode,
      urls: sessionAddresses.map(({ label, address }) => ({ label, url: `http://${address}:${port}/remote` }))
    }
  }

  function authorized(request) {
    const header = request.headers.authorization || ""
    return header.startsWith("Bearer ") && constantEqual(header.slice(7), token)
  }

  function originAllowed(request) {
    const origin = request.headers.origin
    return typeof origin === "string" && origin === `http://${request.headers.host}`
  }

  async function handle(request, response) {
    const client = String(request.socket.remoteAddress || "").replace(/^::ffff:/, "")
    if (client !== "127.0.0.1" && !isPrivateIpv4(client)) return sendJson(response, 403, { error: "Nur im lokalen Netzwerk verfügbar." })
    const port = server?.address()?.port
    let requestedHost
    try { requestedHost = new URL(`http://${request.headers.host}`).hostname } catch { return sendJson(response, 400, { error: "Ungültiger Host." }) }
    if (Number(new URL(`http://${request.headers.host}`).port) !== port || !sessionAddresses.some(({ address }) => address === requestedHost)) {
      return sendJson(response, 403, { error: "Ungültiger Host." })
    }
    const pathname = new URL(request.url, `http://${request.headers.host}`).pathname

    if (request.method === "GET" && STATIC_FILES[pathname]) {
      const [filename, contentType] = STATIC_FILES[pathname]
      const contents = await fs.readFile(path.join(__dirname, filename))
      response.writeHead(200, {
        "Content-Type": contentType,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"
      })
      return response.end(contents)
    }

    if (request.method === "POST" && pathname === "/api/pair") {
      if (!originAllowed(request)) return sendJson(response, 403, { error: "Ungültiger Ursprung." })
      if ((failedAttempts.get(client) || 0) >= MAX_PAIR_ATTEMPTS) return sendJson(response, 429, { error: "Zu viele Versuche. Kopplung neu starten." })
      const body = await readJson(request)
      if (!constantEqual(body?.code, pairingCode)) {
        failedAttempts.set(client, (failedAttempts.get(client) || 0) + 1)
        return sendJson(response, 401, { error: "Code stimmt nicht." })
      }
      failedAttempts.delete(client)
      return sendJson(response, 200, { token })
    }

    if (pathname === "/api/status" || pathname === "/api/command") {
      if (!authorized(request)) return sendJson(response, 401, { error: "Bitte erneut koppeln." })
      if (request.method === "GET" && pathname === "/api/status") {
        const state = getState() || {}
        const recentReferences = Array.isArray(state.recentReferences)
          ? [...new Set(state.recentReferences.filter((reference) => typeof reference === "string").map((reference) => reference.trim()).filter((reference) => reference && reference.length <= 120))].slice(0, 3)
          : []
        const verseCount = Array.isArray(state.verses) ? state.verses.length : 0
        const index = Number.isInteger(state.activeVerseIndex)
          ? Math.max(0, Math.min(verseCount - 1, state.activeVerseIndex))
          : 0
        const number = state.verses?.[index]?.number
        return sendJson(response, 200, {
          reference: typeof state.reference === "string" ? state.reference.slice(0, 120) : "",
          translation: TRANSLATIONS.has(state.translation) ? state.translation : "nlt",
          title: typeof state.title === "string" ? state.title.slice(0, 160) : "",
          error: typeof state.error === "string" ? state.error.slice(0, 240) : "",
          recentReferences,
          activeVerse: verseCount ? {
            number: typeof number === "number" || typeof number === "string" ? number : null,
            hasPrevious: index > 0,
            hasNext: index < verseCount - 1
          } : null
        })
      }
      if (request.method === "POST" && pathname === "/api/command") {
        if (!originAllowed(request)) return sendJson(response, 403, { error: "Ungültiger Ursprung." })
        const body = await readJson(request)
        if (body && Object.hasOwn(body, "verseStep")) {
          if (body.verseStep !== -1 && body.verseStep !== 1) {
            return sendJson(response, 400, { error: "Ungültige Versrichtung." })
          }
          await onCommand({ verseStep: body.verseStep })
          return sendJson(response, 202, { ok: true })
        }
        const reference = typeof body?.reference === "string" ? body.reference.trim() : ""
        const translation = body?.translation
        if (!reference || reference.length > 120 || !TRANSLATIONS.has(translation) || typeof body?.tenVerses !== "boolean") {
          return sendJson(response, 400, { error: "Ungültige Bibelstelle oder Übersetzung." })
        }
        await onCommand({ reference, translation, tenVerses: body.tenVerses })
        return sendJson(response, 202, { ok: true })
      }
      return sendJson(response, 405, { error: "Methode nicht erlaubt." })
    }
    return sendJson(response, 404, { error: "Nicht gefunden." })
  }

  async function start() {
    if (server?.listening) return sessionInfo()
    sessionAddresses = addresses || getLanAddresses()
    if (!sessionAddresses.length) return { ok: false, active: false, error: "Kein privates WLAN oder LAN gefunden." }
    token = randomBytes(32).toString("base64url")
    pairingCode = String(randomInt(0, 100_000_000)).padStart(8, "0")
    failedAttempts.clear()
    server = http.createServer((request, response) => {
      handle(request, response).catch((error) => sendJson(response, error.status || 500, { error: error.status ? error.message : "Verbindungsfehler." }))
    })
    try {
      await new Promise((resolve, reject) => {
        server.once("error", reject)
        server.listen(0, host, resolve)
      })
      return sessionInfo()
    } catch (error) {
      server = null
      token = null
      pairingCode = null
      sessionAddresses = []
      return { ok: false, active: false, error: error.message || "WLAN-Steuerung konnte nicht gestartet werden." }
    }
  }

  async function stop() {
    const previous = server
    server = null
    token = null
    pairingCode = null
    sessionAddresses = []
    failedAttempts.clear()
    if (previous) {
      previous.closeAllConnections()
      await new Promise((resolve) => previous.close(resolve))
    }
    return { ok: true, active: false }
  }

  return { start, stop, status: sessionInfo }
}

module.exports = { createRemoteServer, getLanAddresses, isPrivateIpv4 }
