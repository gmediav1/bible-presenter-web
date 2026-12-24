import test from "node:test"
import assert from "node:assert/strict"
import { normalizeRecentReferences, readRecentReferences, rememberRecentReference } from "../src/recent-references.js"

function storage() {
  const entries = new Map()
  return { getItem: (key) => entries.get(key) ?? null, setItem: (key, value) => entries.set(key, value) }
}

test("nur die letzten drei erfolgreich gemerkten Stellen bleiben sichtbar", () => {
  const local = storage()
  rememberRecentReference(local, "John 3:16")
  rememberRecentReference(local, "Ps 23")
  rememberRecentReference(local, "Mat 5:3")
  assert.deepEqual(rememberRecentReference(local, "john   3:16"), ["john 3:16", "Mat 5:3", "Ps 23"])
  assert.deepEqual(rememberRecentReference(local, "1 Kor 13"), ["1 Kor 13", "john 3:16", "Mat 5:3"])
  assert.deepEqual(readRecentReferences(local), ["1 Kor 13", "john 3:16", "Mat 5:3"])
})

test("kaputte oder zu lange Verlaufseinträge werden ignoriert", () => {
  const local = storage()
  assert.deepEqual(normalizeRecentReferences([null, "", "x".repeat(121), "John 3"]), ["John 3"])
  local.setItem("bible-presenter-recent-references-v1", "nicht JSON")
  assert.deepEqual(readRecentReferences(local), [])
})
