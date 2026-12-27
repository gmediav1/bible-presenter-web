import { expandReferenceRange, suggestBibleBooks } from "/bible-books.js"

const pairing = document.querySelector("#pairing")
const controller = document.querySelector("#controller")
const message = document.querySelector("#message")
const currentPassage = document.querySelector("#current-passage")
const referenceInput = document.querySelector("#reference")
const suggestionList = document.querySelector("#reference-suggestions")
const recentList = document.querySelector("#recent-list")
const previousVerse = document.querySelector("#previous-verse")
const nextVerse = document.querySelector("#next-verse")
const activeVerse = document.querySelector("#active-verse")
const translation = document.querySelector("#translation")
const tokenKey = "bible-presenter-remote-token"
let token = sessionStorage.getItem(tokenKey) || ""
let sending = false
let translationTouched = false
let referenceSuggestions = []
let activeSuggestion = -1
let recentReferences = []
let verseNavigation = null
let stepping = false
let refreshing = false

function setMessage(text, error = false) {
  message.textContent = text
  message.classList.toggle("error", error)
}

function showPaired(paired) {
  pairing.hidden = paired
  controller.hidden = !paired
}

async function request(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers
    },
    cache: "no-store"
  })
  const body = await response.json()
  if (!response.ok) throw Object.assign(new Error(body.error || "Verbindung fehlgeschlagen."), { status: response.status })
  return body
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character])
}

function paintSuggestions() {
  suggestionList.hidden = !referenceSuggestions.length
  referenceInput.setAttribute("aria-expanded", String(Boolean(referenceSuggestions.length)))
  referenceInput.setAttribute("aria-activedescendant", activeSuggestion >= 0 ? `reference-option-${activeSuggestion}` : "")
  suggestionList.innerHTML = referenceSuggestions.map((book, index) => `
    <button id="reference-option-${index}" class="reference-suggestion ${index === activeSuggestion ? "active" : ""}" type="button" role="option" aria-selected="${index === activeSuggestion}" data-suggestion="${index}">
      <span><strong>${escapeHtml(book.name)}</strong><small>${escapeHtml(book.aliases.slice(0, 3).join(" · "))}</small></span>
      <span class="suggested-reference">${escapeHtml(book.reference)}</span>
    </button>`).join("")
  suggestionList.querySelectorAll("[data-suggestion]").forEach((button) => {
    button.addEventListener("mousedown", (event) => event.preventDefault())
    button.addEventListener("click", () => selectReferenceSuggestion(Number(button.dataset.suggestion)))
  })
}

function updateReferenceSuggestions() {
  const entered = referenceInput.value
  const completePassage = /\d+:\d+(?:-\d+)?\s*$/.test(entered)
    ? suggestBibleBooks(entered, 1)[0]
    : null
  if (completePassage) {
    referenceInput.value = completePassage.reference
    referenceSuggestions = []
    activeSuggestion = -1
    paintSuggestions()
    return
  }
  referenceSuggestions = suggestBibleBooks(entered)
  activeSuggestion = referenceSuggestions.length ? 0 : -1
  paintSuggestions()
}

function closeSuggestions() {
  referenceSuggestions = []
  activeSuggestion = -1
  paintSuggestions()
}

function selectReferenceSuggestion(index) {
  const suggestion = referenceSuggestions[index]
  if (!suggestion) return
  referenceInput.value = suggestion.reference
  closeSuggestions()
  referenceInput.focus()
}

function handleReferenceKeys(event) {
  if (!referenceSuggestions.length || event.isComposing) return
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault()
    const direction = event.key === "ArrowDown" ? 1 : -1
    activeSuggestion = (activeSuggestion + direction + referenceSuggestions.length) % referenceSuggestions.length
    paintSuggestions()
  } else if (event.key === "Enter" && activeSuggestion >= 0) {
    event.preventDefault()
    selectReferenceSuggestion(activeSuggestion)
  } else if (event.key === "Escape") {
    event.preventDefault()
    closeSuggestions()
  }
}

function insertReferenceKey(key) {
  const start = referenceInput.selectionStart ?? referenceInput.value.length
  const end = referenceInput.selectionEnd ?? referenceInput.value.length
  referenceInput.setRangeText(key, start, end, "end")
  updateReferenceSuggestions()
  referenceInput.focus()
}

function clearReference() {
  referenceInput.value = ""
  closeSuggestions()
  referenceInput.focus()
}

function paintRecentReferences(references) {
  const next = Array.isArray(references) ? references.slice(0, 3) : []
  if (next.length === recentReferences.length && next.every((reference, index) => reference === recentReferences[index])) return
  recentReferences = next
  recentList.innerHTML = recentReferences.length
    ? recentReferences.map((reference) => `<button type="button" data-recent-reference="${escapeHtml(reference)}" title="${escapeHtml(reference)} erneut anzeigen">${escapeHtml(reference)}</button>`).join("")
    : '<span class="recent-empty">Noch keine Stellen angezeigt.</span>'
  recentList.querySelectorAll("[data-recent-reference]").forEach((button) => {
    button.addEventListener("click", () => sendReference(false, button.dataset.recentReference))
  })
}

function paintVerseNavigation() {
  activeVerse.textContent = verseNavigation ? `Vers ${verseNavigation.number ?? "–"}` : "Kein Vers aktiv"
  previousVerse.disabled = stepping || !verseNavigation?.hasPrevious
  nextVerse.disabled = stepping || !verseNavigation?.hasNext
}

async function stepVerse(direction) {
  if (stepping) return
  stepping = true
  paintVerseNavigation()
  try {
    await request("/api/command", { method: "POST", body: JSON.stringify({ verseStep: direction }) })
  } catch (error) {
    setMessage(error.message || "Vers konnte nicht gewechselt werden.", true)
  } finally {
    stepping = false
    paintVerseNavigation()
    refreshStatus()
  }
}

async function refreshStatus() {
  if (!token || refreshing) return
  refreshing = true
  try {
    const state = await request("/api/status")
    showPaired(true)
    currentPassage.textContent = state.title || state.reference || "Noch keine Bibelstelle angezeigt"
    paintRecentReferences(state.recentReferences)
    verseNavigation = state.activeVerse
    paintVerseNavigation()
    if (translationTouched && state.translation === translation.value) translationTouched = false
    if (state.translation && !sending && !translationTouched) translation.value = state.translation
    if (state.error) setMessage(state.error, true)
  } catch (error) {
    if (error.status === 401 || error.status === 403) {
      token = ""
      sessionStorage.removeItem(tokenKey)
      showPaired(false)
      setMessage("Verbindung beendet. Starte die Handy-Steuerung am Laptop erneut.", true)
    } else setMessage("Laptop gerade nicht erreichbar.", true)
  } finally {
    refreshing = false
  }
}

document.querySelector("#pair-form").addEventListener("submit", async (event) => {
  event.preventDefault()
  const button = event.currentTarget.querySelector("button")
  button.disabled = true
  try {
    const code = document.querySelector("#pair-code").value.trim()
    const result = await request("/api/pair", { method: "POST", body: JSON.stringify({ code }) })
    token = result.token
    sessionStorage.setItem(tokenKey, token)
    showPaired(true)
    setMessage("Verbunden.")
    await refreshStatus()
  } catch (error) {
    setMessage(error.message || "Kopplung fehlgeschlagen.", true)
  } finally { button.disabled = false }
})

async function sendReference(tenVerses, referenceOverride = "") {
  if (sending) return
  const entered = (referenceOverride || referenceInput.value).trim()
  const completePassage = /\d+:\d+(?:-\d+)?\s*$/.test(entered) ? suggestBibleBooks(entered, 1)[0] : null
  const reference = completePassage?.reference || entered
  if (!reference) { setMessage("Bitte eine Bibelstelle eingeben.", true); return }
  if (tenVerses && !expandReferenceRange(reference, 10)) {
    setMessage("Gib zuerst einen Startvers wie Joh 3:1 ein.", true)
    return
  }
  sending = true
  document.querySelectorAll(".actions button").forEach((button) => { button.disabled = true })
  setMessage("Wird auf dem Laptop geladen …")
  try {
    await request("/api/command", {
      method: "POST",
      body: JSON.stringify({ reference, translation: translation.value, tenVerses })
    })
    referenceInput.value = reference
    closeSuggestions()
    setMessage("Bibelstelle an den Laptop gesendet.")
    setTimeout(refreshStatus, 1200)
  } catch (error) {
    setMessage(error.message || "Bibelstelle konnte nicht gesendet werden.", true)
  } finally {
    sending = false
    document.querySelectorAll(".actions button").forEach((button) => { button.disabled = false })
  }
}

function shiftChapter(direction) {
  const reference = referenceInput.value.trim()
  const match = reference.match(/^(.+?\s+)(\d+)(.*)$/)
  if (!match) {
    setMessage("Gib zuerst eine Bibelstelle wie John 3:16 ein.", true)
    return
  }
  const chapter = Math.max(1, Number(match[2]) + direction)
  sendReference(false, `${match[1]}${chapter}${match[3]}`)
}

document.querySelector("#reference-form").addEventListener("submit", (event) => { event.preventDefault(); sendReference(false) })
referenceInput.addEventListener("input", updateReferenceSuggestions)
referenceInput.addEventListener("keydown", handleReferenceKeys)
referenceInput.addEventListener("blur", () => setTimeout(closeSuggestions, 120))
document.querySelectorAll("[data-reference-key]").forEach((button) => {
  button.addEventListener("mousedown", (event) => event.preventDefault())
  button.addEventListener("click", () => insertReferenceKey(button.dataset.referenceKey))
})
document.querySelector("#clear-reference").addEventListener("mousedown", (event) => event.preventDefault())
document.querySelector("#clear-reference").addEventListener("click", clearReference)
document.querySelector("#ten-verses").addEventListener("click", () => sendReference(true))
document.querySelector("#previous-chapter").addEventListener("click", () => shiftChapter(-1))
document.querySelector("#next-chapter").addEventListener("click", () => shiftChapter(1))
document.querySelector("#translation").addEventListener("change", () => { translationTouched = true })
previousVerse.addEventListener("click", () => stepVerse(-1))
nextVerse.addEventListener("click", () => stepVerse(1))
document.addEventListener("visibilitychange", () => { if (!document.hidden) refreshStatus() })
showPaired(Boolean(token))
if (token) refreshStatus()
setInterval(() => { if (!document.hidden) refreshStatus() }, 1000)
