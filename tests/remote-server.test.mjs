import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const { createRemoteServer, getLanAddresses } = require("../electron/remote-server.cjs")

test("Handy wird gekoppelt und kann nur mit Token Bibelstellen senden", async () => {
  const commands = []
  const remote = createRemoteServer({
    host: "127.0.0.1",
    addresses: [{ label: "Test", address: "127.0.0.1" }],
    getState: () => ({ reference: "John 3", translation: "kjv", title: "King James Version · John 3", verses: [{ text: "nicht senden" }] }),
    onCommand: (command) => commands.push(command)
  })
  const session = await remote.start()
  const origin = new URL(session.urls[0].url).origin
  try {
    assert.equal(session.active, true)
    assert.match(session.code, /^[0-9]{8}$/)
    const page = await fetch(session.urls[0].url)
    assert.equal(page.status, 200)
    assert.match(await page.text(), /Handy-Steuerung im WLAN/)

    const unauthenticated = await fetch(`${origin}/api/command`, {
      method: "POST", headers: { Origin: origin, "Content-Type": "application/json" },
      body: JSON.stringify({ reference: "Joh 3:1", translation: "nlt", tenVerses: false })
    })
    assert.equal(unauthenticated.status, 401)

    const wrongCode = await fetch(`${origin}/api/pair`, {
      method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ code: "999999999" })
    })
    assert.equal(wrongCode.status, 401)

    const paired = await fetch(`${origin}/api/pair`, {
      method: "POST", headers: { Origin: origin, "Content-Type": "application/json" }, body: JSON.stringify({ code: session.code })
    })
    assert.equal(paired.status, 200)
    const { token } = await paired.json()
    assert.ok(token.length > 30)

    const status = await fetch(`${origin}/api/status`, { headers: { Authorization: `Bearer ${token}` } })
    assert.deepEqual(await status.json(), { reference: "John 3", translation: "kjv", title: "King James Version · John 3", error: "" })

    const invalid = await fetch(`${origin}/api/command`, {
      method: "POST", headers: { Origin: origin, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ reference: "Joh 3:1", translation: "falsch", tenVerses: false })
    })
    assert.equal(invalid.status, 400)

    const accepted = await fetch(`${origin}/api/command`, {
      method: "POST", headers: { Origin: origin, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ reference: "Joh 3:1", translation: "nlt", tenVerses: true })
    })
    assert.equal(accepted.status, 202)
    assert.deepEqual(commands, [{ reference: "Joh 3:1", translation: "nlt", tenVerses: true }])
  } finally { await remote.stop() }
  assert.equal(remote.status().active, false)
})

test("nur private Netzwerkadressen werden angeboten", () => {
  const addresses = getLanAddresses({
    Ethernet: [{ family: "IPv4", address: "192.168.1.8", internal: false }],
    "Wi-Fi": [{ family: "IPv4", address: "10.0.0.5", internal: false }],
    Public: [{ family: "IPv4", address: "8.8.8.8", internal: false }],
    Loopback: [{ family: "IPv4", address: "127.0.0.1", internal: true }]
  })
  assert.deepEqual(addresses.map((entry) => entry.address), ["10.0.0.5", "192.168.1.8"])
})
