export const RECENT_REFERENCES_KEY = "bible-presenter-recent-references-v1"

function cleanReference(value) {
  if (typeof value !== "string") return ""
  const reference = value.trim().replace(/\s+/g, " ")
  return reference.length <= 120 ? reference : ""
}

export function normalizeRecentReferences(values) {
  if (!Array.isArray(values)) return []
  const references = []
  const seen = new Set()
  for (const value of values) {
    const reference = cleanReference(value)
    const key = reference.toLocaleLowerCase()
    if (!reference || seen.has(key)) continue
    seen.add(key)
    references.push(reference)
    if (references.length === 3) break
  }
  return references
}

export function readRecentReferences(storage) {
  try {
    return normalizeRecentReferences(JSON.parse(storage.getItem(RECENT_REFERENCES_KEY)))
  } catch {
    return []
  }
}

export function rememberRecentReference(storage, reference) {
  const references = normalizeRecentReferences([reference, ...readRecentReferences(storage)])
  try { storage.setItem(RECENT_REFERENCES_KEY, JSON.stringify(references)) } catch { /* Storage may be full or unavailable. */ }
  return references
}
