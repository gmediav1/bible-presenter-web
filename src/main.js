import "./styles.css"
import { expandReferenceRange, suggestBibleBooks } from "../shared/bible-books.js"
import { cachePassage, readCachedPassage } from "./passage-cache.js"
import { readRecentReferences, rememberRecentReference } from "./recent-references.js"

const translations = [
  { id: "amp", short: "AMP", name: "Amplified Bible", licensed: true },
  { id: "niv", short: "NIV", name: "New International Version", licensed: true },
  { id: "nlt", short: "NLT", name: "New Living Translation", licensed: true },
  { id: "kjv", short: "KJV", name: "King James Version" },
  { id: "asv", short: "ASV", name: "American Standard Version" },
  { id: "web", short: "WEB", name: "World English Bible" },
  { id: "wmb", short: "WMB", name: "World Messianic Bible" },
  { id: "bsb", short: "BSB", name: "Berean Study Bible" }
]

const app = document.querySelector("#app")
const channel = "BroadcastChannel" in window ? new BroadcastChannel("bible-presenter-live-v1") : null
const desktop = window.biblePresenterDesktop || null
const isOutputWindow = location.pathname.startsWith("/output") || new URLSearchParams(location.search).has("output")
const defaultPresentation = { backgroundColor: "#151815", textColor: "#f9f6ed", verseNumberColor: "#c8df78", verseNumberScale: 1, backgroundImage: "" }
const defaultState = { reference: "John 3:16", translation: "nlt", verses: [], title: "", copyright: "", loading: false, error: "", presentation: defaultPresentation }
const savedState = readSavedState()
let current = savedState?.translation === "niv" && !savedState.verses?.length
  ? { ...savedState, translation: "nlt" }
  : savedState || defaultState
current.presentation = normalizePresentation(current.presentation)
current.displayMode = current.displayMode === "single" ? "single" : "vertical"
current.activeVerseIndex = Math.min(Math.max(0, current.verses.length - 1), Math.max(0, current.activeVerseIndex || 0))
let recentReferences = readRecentReferences(localStorage)
if (!recentReferences.length && savedState?.verses?.length) recentReferences = rememberRecentReference(localStorage, savedState.reference)
let appearanceOpen = false
let remotePanelOpen = false
let remoteSession = null
let remoteError = ""
let outputWindow = null
let referenceSuggestions = []
let activeSuggestion = -1
let outputStateSignature = ""
let desktopSettings = { preferredOutputDisplayId: null, displays: [] }

if (isOutputWindow) {
  document.title = "Bible Presenter - Ausgabe"
  document.body.classList.add("output-mode")
  renderOutput()
  scrollToActiveVerse(document.querySelector(".output-stage"))
  if (desktop) desktop.getPresentationState().then(applyOutputState)
  else channel?.postMessage({ type: "request-state" })
  window.addEventListener("focus", syncOutputFromStorage)
  window.addEventListener("pageshow", syncOutputFromStorage)
  setInterval(syncOutputFromStorage, 1000)
  setInterval(requestCurrentOutputState, 2500)
} else {
  channel?.addEventListener("message", (event) => {
    if (event.data?.type === "request-state") publishState()
  })
  render()
  if (desktop) {
    desktop.getSettings().then(applyDesktopSettings)
    desktop.getRemoteStatus().then(applyRemoteStatus)
    desktop.onRemoteCommand(handleRemoteCommand)
    publishState()
  }
}

if (isOutputWindow && desktop) desktop.onPresentationState(applyOutputState)
if (isOutputWindow && desktop) desktop.onPresentationScroll(applyOutputScroll)

window.addEventListener("storage", (event) => {
  if (!isOutputWindow || event.key !== "bible-presenter-live" || !event.newValue) return
  try { applyOutputState(JSON.parse(event.newValue)) } catch { /* Ignore incomplete cross-window writes. */ }
})

channel?.addEventListener("message", (event) => {
  if (!isOutputWindow) return
  if (event.data?.type === "state") applyOutputState(event.data.state)
  if (event.data?.type === "scroll") applyOutputScroll(event.data.position)
})

window.addEventListener("message", (event) => {
  if (event.origin !== location.origin) return
  if (isOutputWindow && event.data?.type === "state") applyOutputState(event.data.state)
  if (isOutputWindow && event.data?.type === "scroll") applyOutputScroll(event.data.position)
  if (!isOutputWindow && event.data?.type === "request-state") publishState()
})

function render() {
  const previousControlScroll = document.querySelector(".control-panel")?.scrollTop || 0
  const selected = translations.find((translation) => translation.id === current.translation)
  const passageMarkup = current.loading
    ? `<div class="skeleton reference-skeleton"></div><div class="skeleton verse-skeleton"></div><div class="skeleton verse-skeleton short"></div>`
    : current.verses.length
      ? passageVersesMarkup()
      : `<div class="empty"><p>Stelle eingeben und anzeigen.</p><span>Zum Beispiel: John 3:16-18</span></div>`

  app.innerHTML = `
    <section class="workspace" aria-label="Bible Presenter">
      <aside class="control-panel">
        <header class="brand"><span class="brand-mark" aria-hidden="true"></span><span>Bible Presenter</span></header>
        <form id="reference-form" class="reference-form">
          <label for="reference">Bibelstelle</label>
          <div class="reference-search">
            <div class="input-row">
              <input id="reference" name="reference" value="${escapeAttr(current.reference)}" autocomplete="off" spellcheck="false" placeholder="z. B. Mat 5:3-10 oder Ps 23" role="combobox" aria-autocomplete="list" aria-controls="reference-suggestions" aria-expanded="false" />
              <button class="show-button" type="submit">Anzeigen</button>
            </div>
            <div class="chapter-navigation" aria-label="Stellenbereich und Kapitel wechseln"><button id="show-ten-verses" class="range-button" type="button" title="Ab dem Startvers zehn Verse anzeigen">10 Verse</button><button id="previous-chapter" type="button" title="Vorheriges Kapitel" aria-label="Vorheriges Kapitel">←</button><button id="next-chapter" type="button" title="Nächstes Kapitel" aria-label="Nächstes Kapitel">→</button></div>
            <div class="inline-keypad" aria-label="Zahlen und Zeichen einfügen">
              ${["1", "2", "3", "4", "5", "6", "7", "8", "9", ":", "0", "-"].map((key) => `<button type="button" data-reference-key="${key}" data-reference-target="reference" aria-label="${key} einfügen">${key}</button>`).join("")}
              <button class="keypad-clear" type="button" data-reference-clear="reference" aria-label="Eingabe vollständig löschen">Clear</button>
            </div>
            <section class="recent-references" aria-label="Zuletzt angezeigte Bibelstellen">
              <span class="recent-label">Zuletzt angezeigt</span>
              <div class="recent-list">
                ${recentReferences.length
                  ? recentReferences.map((reference, index) => `<button type="button" data-recent-reference="${index}" title="${escapeAttr(reference)} erneut anzeigen">${escapeHtml(reference)}</button>`).join("")
                  : '<span class="recent-empty">Noch keine Stellen angezeigt.</span>'}
              </div>
            </section>
            <div id="reference-suggestions" class="reference-suggestions" role="listbox" hidden></div>
          </div>
          <p class="help">Kürzel funktionieren: Mat, Ps, Joh, 1 Kor …</p>
        </form>
        <details class="appearance-settings" ${appearanceOpen ? "open" : ""}>
          <summary>Darstellung der Ausgabe</summary>
          <div class="appearance-fields">
            <label>Hintergrundfarbe <input id="background-color" type="color" value="${escapeAttr(current.presentation.backgroundColor)}" /></label>
            <label>Schriftfarbe <input id="text-color" type="color" value="${escapeAttr(current.presentation.textColor)}" /></label>
            <label>Versnummern <input id="verse-number-color" type="color" value="${escapeAttr(current.presentation.verseNumberColor)}" /></label>
            <label>Größe Versnummern <span class="range-row"><input id="verse-number-scale" type="range" min="0.7" max="2.4" step="0.1" value="${current.presentation.verseNumberScale}" /><output id="verse-number-scale-value">${Math.round(current.presentation.verseNumberScale * 100)}%</output></span></label>
            <label class="image-picker">Hintergrundbild <input id="background-image" type="file" accept="image/png,image/jpeg,image/webp" /></label>
            <button id="remove-background-image" class="secondary-button" type="button" ${current.presentation.backgroundImage ? "" : "disabled"}>Hintergrundbild entfernen</button>
            <p id="background-image-status" class="appearance-note">${current.presentation.backgroundImage ? "Eigenes Hintergrundbild aktiv." : "PNG, JPG oder WebP · wird lokal gespeichert."}</p>
          </div>
        </details>
        <section class="translation-section" aria-labelledby="translation-heading">
          <h2 id="translation-heading">Übersetzung</h2>
          <div class="translation-list">
            ${translations.map((translation) => `
              <button class="translation ${translation.id === current.translation ? "selected" : ""}" data-translation="${translation.id}" type="button" aria-pressed="${translation.id === current.translation}">
                <span class="translation-code">${translation.short}</span><span>${translation.name}</span>${translation.licensed ? '<span class="license" title="Lizenzierte Übersetzung">Lizenz</span>' : ""}
              </button>`).join("")}
          </div>
        </section>
        <div class="output-controls">
          <label class="display-label" for="display-mode">Ansicht</label>
          <select id="display-mode">
            <option value="vertical">Vertikaler Text</option>
            <option value="single" ${current.displayMode === "single" ? "selected" : ""}>Vers für Vers</option>
          </select>
          <button id="open-output" class="output-button" type="button">${desktop ? "Ausgabe auf Bildschirm 2 öffnen" : "Ausgabefenster öffnen"}</button>
          <p>${desktop ? "Der zweite Bildschirm wird automatisch erkannt und im Vollbild verwendet." : "Danach das Fenster auf Bildschirm 2 in Vollbild setzen."}</p>
          ${desktop ? '<button id="check-updates" class="secondary-button" type="button">Nach Updates suchen</button>' : ""}
          ${!desktop ? '<a class="download-button" href="https://github.com/gmediav1/bible-presenter-web/releases/download/v1.0.1/Bible-Presenter-Setup-1.0.1.exe" target="_blank" rel="noopener">Windows-App herunterladen</a><p class="download-note">Windows 10/11 · eigener Installer · ca. 90 MB</p><a class="repair-link" href="https://github.com/gmediav1/bible-presenter-web/releases/download/v1.0.1/Repariere-Bible-Presenter.ps1" target="_blank" rel="noopener">Alte Installation reparieren</a>' : ""}
          ${desktop ? `<label class="display-label" for="output-display">Ausgabebildschirm</label><select id="output-display"><option value="">Automatisch: zweiter Bildschirm</option>${desktopSettings.displays.map((display) => `<option value="${escapeAttr(display.id)}" ${display.id === desktopSettings.preferredOutputDisplayId ? "selected" : ""}>${escapeHtml(display.label)}</option>`).join("")}</select>` : ""}
        </div>
        ${desktop ? remoteSettingsMarkup() : ""}
        <footer><span>8 Übersetzungen eingerichtet</span><span class="status ${current.verses.length ? "ready" : ""}">${current.verses.length ? "Live bereit" : "Bereit"}</span></footer>
      </aside>
      <section class="stage-wrap">
        <div class="stage-toolbar"><span>${selected.short} - ${selected.name}</span><div class="stage-actions">
          <button id="previous-verse" type="button" aria-label="Vorheriger Vers" ${current.loading || !current.activeVerseIndex ? "disabled" : ""}>↑</button>
          <button id="next-verse" type="button" aria-label="Nächster Vers" ${current.loading || (current.activeVerseIndex || 0) >= current.verses.length - 1 ? "disabled" : ""}>↓</button>
          <button id="fullscreen" type="button">Vollbild</button>
        </div></div>
        <article class="stage" aria-live="polite">
          <div class="stage-content">
            ${passageMarkup}
          </div>
          <div class="stage-footer"><span>${escapeHtml(current.title || current.reference)}</span><span>${selected.short}</span></div>
        </article>
        ${current.error ? `<div class="error" role="alert">${escapeHtml(current.error)}</div>` : ""}
        ${current.copyright ? `<p class="copyright">${escapeHtml(current.copyright)}</p>` : ""}
      </section>
    </section>`

  document.querySelector(".control-panel").scrollTop = previousControlScroll

  document.querySelector("#reference-form").addEventListener("submit", loadPassage)
  const referenceInput = document.querySelector("#reference")
  referenceInput.addEventListener("input", updateReferenceSuggestions)
  referenceInput.addEventListener("keydown", handleReferenceKeys)
  referenceInput.addEventListener("blur", () => setTimeout(closeReferenceSuggestions, 120))
  document.querySelectorAll("[data-reference-key]").forEach((button) => {
    button.addEventListener("mousedown", (event) => event.preventDefault())
    button.addEventListener("click", () => insertReferenceKey(button.dataset.referenceKey, button.dataset.referenceTarget))
  })
  document.querySelectorAll("[data-reference-clear]").forEach((button) => {
    button.addEventListener("mousedown", (event) => event.preventDefault())
    button.addEventListener("click", () => clearReference(button.dataset.referenceClear))
  })
  document.querySelectorAll("[data-recent-reference]").forEach((button) => {
    button.addEventListener("click", () => openRecentReference(Number(button.dataset.recentReference)))
  })
  document.querySelector(".appearance-settings").addEventListener("toggle", (event) => {
    appearanceOpen = event.currentTarget.open
  })
  document.querySelector(".remote-settings")?.addEventListener("toggle", (event) => {
    remotePanelOpen = event.currentTarget.open
  })
  document.querySelector("#remote-toggle")?.addEventListener("click", toggleRemote)
  document.querySelectorAll("[data-copy-remote]").forEach((button) => {
    button.addEventListener("click", () => copyRemoteUrl(Number(button.dataset.copyRemote)))
  })
  document.querySelectorAll("[data-translation]").forEach((button) => button.addEventListener("click", () => {
    current.translation = button.dataset.translation
    current.error = ""
    render()
    if (current.verses.length) loadPassage()
  }))
  document.querySelector("#previous-verse").addEventListener("click", () => stepVerse(-1))
  document.querySelector("#next-verse").addEventListener("click", () => stepVerse(1))
  document.querySelector("#fullscreen").addEventListener("click", toggleFullscreen)
  document.querySelector("#display-mode").addEventListener("change", (event) => {
    current.displayMode = event.currentTarget.value
    render()
    publishState()
  })
  document.querySelector("#open-output").addEventListener("click", openOutput)
  document.querySelector("#check-updates")?.addEventListener("click", checkForUpdates)
  document.querySelector("#previous-chapter").addEventListener("click", () => shiftChapter(-1))
  document.querySelector("#next-chapter").addEventListener("click", () => shiftChapter(1))
  document.querySelector("#show-ten-verses").addEventListener("click", showTenVerses)
  const stage = document.querySelector(".stage")
  scrollToActiveVerse(stage)
  stage.addEventListener("scroll", syncOutputScroll, { passive: true })
  wirePresentationSettings()
  applyPresentationStyle(document.querySelector(".stage"), current.presentation)
  document.querySelector("#output-display")?.addEventListener("change", async (event) => {
    desktopSettings.preferredOutputDisplayId = await desktop.setOutputDisplay(event.currentTarget.value)
    render()
  })
}

function remoteSettingsMarkup() {
  return `<details class="remote-settings" ${remotePanelOpen ? "open" : ""}>
    <summary>Handy-Steuerung im WLAN</summary>
    <div class="remote-fields">
      <p>Öffne die Adresse auf deinem Handy im selben WLAN und gib den Code ein.</p>
      ${remoteSession?.active ? `
        <div class="remote-code-label">Kopplungscode</div><div class="remote-code">${escapeHtml(remoteSession.code)}</div>
        ${(remoteSession.urls || []).map((entry, index) => `<div class="remote-link"><label for="remote-url-${index}">${escapeHtml(entry.label)}</label><div><input id="remote-url-${index}" readonly value="${escapeAttr(entry.url)}" /><button type="button" data-copy-remote="${index}" class="secondary-button">Kopieren</button></div></div>`).join("")}
        <button id="remote-toggle" class="secondary-button remote-stop" type="button">Handy-Steuerung stoppen</button>`
      : '<button id="remote-toggle" class="output-button" type="button">Handy-Steuerung starten</button>'}
      ${remoteError ? `<p class="remote-error" role="alert">${escapeHtml(remoteError)}</p>` : ""}
    </div>
  </details>`
}

function applyRemoteStatus(result) {
  if (!result?.active) return
  remoteSession = result
  render()
}

async function toggleRemote(event) {
  const button = event.currentTarget
  button.disabled = true
  button.textContent = remoteSession?.active ? "Wird gestoppt …" : "Wird gestartet …"
  try {
    const result = remoteSession?.active ? await desktop.stopRemote() : await desktop.startRemote()
    if (!result?.ok) throw new Error(result?.error || "WLAN-Steuerung konnte nicht gestartet werden.")
    remoteSession = result.active ? result : null
    remoteError = ""
    remotePanelOpen = true
    render()
    if (remoteSession) publishState()
  } catch (error) {
    remoteError = error.message || "WLAN-Steuerung fehlgeschlagen."
    remotePanelOpen = true
    render()
  }
}

async function copyRemoteUrl(index) {
  const url = remoteSession?.urls?.[index]?.url
  const field = document.querySelector(`#remote-url-${index}`)
  if (!url || !field) return
  try {
    await navigator.clipboard.writeText(url)
  } catch {
    field.select()
    document.execCommand("copy")
  }
  field.focus()
}

function stepVerse(direction) {
  if (current.loading || !current.verses.length) return
  const next = Math.max(0, Math.min(current.verses.length - 1, (current.activeVerseIndex || 0) + direction))
  if (next === current.activeVerseIndex) return
  current.activeVerseIndex = next
  const stage = document.querySelector(".stage")
  stage.querySelector(".stage-content").innerHTML = passageVersesMarkup()
  scrollToActiveVerse(stage)
  document.querySelector("#previous-verse").disabled = next === 0
  document.querySelector("#next-verse").disabled = next === current.verses.length - 1
  publishState()
}

function handleRemoteCommand(command) {
  if (command?.verseStep === -1 || command?.verseStep === 1) {
    stepVerse(command.verseStep)
    return
  }
  const input = document.querySelector("#reference")
  if (!input || typeof command?.reference !== "string") return
  const requested = command.reference.trim()
  const suggestion = /\d+:\d+(?:-\d+)?\s*$/.test(requested) ? suggestBibleBooks(requested, 1)[0] : null
  const normalized = suggestion?.reference || requested
  const reference = command.tenVerses ? expandReferenceRange(normalized, 10) : normalized
  if (!reference) {
    current.error = "Für 10 Verse zuerst eine Stelle mit Kapitel und Vers eingeben."
    render()
    publishState()
    return
  }
  current.reference = reference
  if (translations.some((translation) => translation.id === command.translation)) current.translation = command.translation
  input.value = reference
  loadPassage()
}

function applyDesktopSettings(settings) {
  if (!settings) return
  desktopSettings = { preferredOutputDisplayId: settings.preferredOutputDisplayId || null, displays: settings.displays || [] }
  if (!savedState && settings.lastReference) {
    current.reference = settings.lastReference
    if (translations.some((translation) => translation.id === settings.lastTranslation)) current.translation = settings.lastTranslation
  }
  render()
}

function updateReferenceSuggestions(event) {
  current.reference = event.currentTarget.value
  syncReferenceFields(current.reference, "reference")
  refreshReferenceSuggestions()
}

function refreshReferenceSuggestions() {
  const field = document.querySelector("#reference")
  const firstSuggestion = /\d+:\d+(?:-\d+)?\s*$/.test(current.reference)
    ? suggestBibleBooks(current.reference, 1)[0]
    : null
  if (field && firstSuggestion) {
    current.reference = firstSuggestion.reference
    field.value = firstSuggestion.reference
    syncReferenceFields(current.reference, "reference")
    referenceSuggestions = []
    activeSuggestion = -1
    paintReferenceSuggestions()
    return
  }
  referenceSuggestions = suggestBibleBooks(current.reference)
  activeSuggestion = referenceSuggestions.length ? 0 : -1
  paintReferenceSuggestions()
}

function syncReferenceFields(value, sourceId) {
  document.querySelectorAll("#reference").forEach((field) => {
    if (field.id !== sourceId) field.value = value
  })
}

function insertReferenceKey(key, targetId = "reference") {
  const field = document.querySelector(`#${targetId}`)
  if (!field) return
  const start = field.selectionStart ?? field.value.length
  const end = field.selectionEnd ?? field.value.length
  const replacement = key === "backspace" ? "" : key
  const nextStart = key === "backspace" && start === end ? Math.max(0, start - 1) : start
  const nextEnd = end
  field.setRangeText(replacement, nextStart, nextEnd, "end")
  current.reference = field.value
  syncReferenceFields(current.reference, targetId)
  refreshReferenceSuggestions()
  field.focus()
}

function clearReference(targetId = "reference") {
  const field = document.querySelector(`#${targetId}`)
  if (!field) return
  field.value = ""
  current.reference = ""
  closeReferenceSuggestions()
  syncReferenceFields("", targetId)
  field.focus()
}

function openRecentReference(index) {
  const reference = recentReferences[index]
  const field = document.querySelector("#reference")
  if (!reference || !field) return
  current.reference = reference
  field.value = reference
  closeReferenceSuggestions()
  loadPassage()
}

async function checkForUpdates(event) {
  const button = event.currentTarget
  button.disabled = true
  button.textContent = "Suche nach Updates …"
  try {
    const result = await desktop.checkForUpdates()
    if (!result?.ok) throw new Error(result?.error || "Die Update-Suche ist nicht verfügbar.")
    button.textContent = "Update-Suche gestartet"
  } catch (error) {
    button.textContent = error.message || "Update-Suche fehlgeschlagen"
  }
  setTimeout(() => { if (document.contains(button)) { button.disabled = false; button.textContent = "Nach Updates suchen" } }, 2500)
}

function paintReferenceSuggestions() {
  const list = document.querySelector("#reference-suggestions")
  const field = document.querySelector("#reference")
  if (!list || !field) return
  list.hidden = !referenceSuggestions.length
  field.setAttribute("aria-expanded", String(Boolean(referenceSuggestions.length)))
  field.setAttribute("aria-activedescendant", activeSuggestion >= 0 ? `reference-option-${activeSuggestion}` : "")
  list.innerHTML = referenceSuggestions.map((book, index) => `
    <button id="reference-option-${index}" class="reference-suggestion ${index === activeSuggestion ? "active" : ""}" type="button" role="option" aria-selected="${index === activeSuggestion}" data-suggestion="${index}">
      <span><strong>${escapeHtml(book.name)}</strong><small>${escapeHtml(book.aliases.slice(0, 3).join(" · "))}</small></span>
      <span class="suggested-reference">${escapeHtml(book.reference)}</span>
    </button>`).join("")
  list.querySelectorAll("[data-suggestion]").forEach((button) => {
    button.addEventListener("mousedown", (event) => event.preventDefault())
    button.addEventListener("click", () => selectReferenceSuggestion(Number(button.dataset.suggestion)))
  })
}

function selectReferenceSuggestion(index) {
  const suggestion = referenceSuggestions[index]
  const field = document.querySelector("#reference")
  if (!suggestion || !field) return
  current.reference = suggestion.reference
  field.value = suggestion.reference
  syncReferenceFields(current.reference, "reference")
  closeReferenceSuggestions()
  field.focus()
}

function closeReferenceSuggestions() {
  referenceSuggestions = []
  activeSuggestion = -1
  paintReferenceSuggestions()
}

function handleReferenceKeys(event) {
  if (!referenceSuggestions.length) return
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    event.preventDefault()
    const direction = event.key === "ArrowDown" ? 1 : -1
    activeSuggestion = (activeSuggestion + direction + referenceSuggestions.length) % referenceSuggestions.length
    paintReferenceSuggestions()
  } else if (event.key === "Enter" && activeSuggestion >= 0) {
    event.preventDefault()
    const completeReference = referenceSuggestions[activeSuggestion]?.reference || ""
    selectReferenceSuggestion(activeSuggestion)
    if (/\s\d+:\d+(?:-\d+)?$/.test(completeReference)) loadPassage()
  } else if (event.key === "Escape") {
    event.preventDefault()
    closeReferenceSuggestions()
  }
}

function renderOutput() {
  const selected = translations.find((translation) => translation.id === current.translation) || translations[0]
  const passageMarkup = current.verses.length
    ? passageVersesMarkup()
    : `<div class="empty"><p>Ausgabe verbunden.</p><span>Wähle im Bedienfenster eine Bibelstelle.</span></div>`

  app.innerHTML = `
    <main class="output-stage" aria-live="polite">
      <button id="output-fullscreen" class="output-fullscreen" type="button">Vollbild starten</button>
      <div class="stage-content">${passageMarkup}</div>
      <div class="stage-footer output-stage-footer"><span class="output-reference">${escapeHtml(current.title || current.reference)}</span><span class="output-translation">${selected.short}</span></div>
    </main>`
  document.querySelector("#output-fullscreen").addEventListener("click", toggleOutputFullscreen)
  applyPresentationStyle(document.querySelector(".output-stage"), current.presentation)
}

function passageVersesMarkup() {
  const index = current.activeVerseIndex || 0
  if (current.displayMode === "single") return verseMarkup(current.verses[index], false)
  return current.verses.map((verse, position) => verseMarkup(verse, position === index)).join("")
}

function scrollToActiveVerse(stage) {
  if (!stage) return
  stage.classList.toggle("verse-centered", current.displayMode !== "single")
  const verse = stage.querySelector(".active-verse")
  if (!verse) return
  const content = stage.querySelector(".stage-content")
  const verses = content.querySelectorAll(".verse")
  const footerHeight = stage.matches(".output-stage") ? stage.querySelector(".stage-footer")?.offsetHeight || 0 : 0
  const readingHeight = stage.clientHeight - footerHeight
  content.style.paddingTop = Math.max(32, (readingHeight - verses[0].offsetHeight) / 2) + "px"
  content.style.paddingBottom = Math.max(32, (readingHeight - verses[verses.length - 1].offsetHeight) / 2) + "px"
  const stageRect = stage.getBoundingClientRect()
  const verseRect = verse.getBoundingClientRect()
  const footer = stage.querySelector(".stage-footer")
  const visibleHeight = stage.clientHeight - (stage.matches(".output-stage") ? footer?.offsetHeight || 0 : 0)
  const target = Math.max(0, Math.min(stage.scrollHeight - stage.clientHeight,
    stage.scrollTop + verseRect.top - stageRect.top + verseRect.height / 2 - visibleHeight / 2))
  if (stage.matches(".stage")) {
    stage.dataset.programmaticScroll = String(target)
    clearTimeout(stage.scrollSyncTimer)
    stage.scrollSyncTimer = setTimeout(() => { delete stage.dataset.programmaticScroll }, 1500)
    stage.addEventListener("wheel", () => { delete stage.dataset.programmaticScroll }, { once: true, passive: true })
  }
  stage.scrollTo({ top: target, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" })
}

function verseMarkup(verse, active) {
  return `<p class="verse${active ? " active-verse" : ""}"${active ? ' aria-current="true"' : ""}><sup>${escapeHtml(verse.number)}</sup>${escapeHtml(displayVerseText(verse))}</p>`
}

function displayVerseText(verse) {
  const value = String(verse.text || "")
  if (current.translation !== "nlt") return value
  return value.replace(new RegExp(`^\\s*${escapeRegExp(String(verse.number))}(?=[\\s“”"'])\\s*`), "")
}

function shiftChapter(direction) {
  const field = document.querySelector("#reference")
  const reference = field?.value.trim() || current.reference
  const match = reference.match(/^(.+?\s+)(\d+)(.*)$/)
  if (!match) {
    current.error = "Gib zuerst eine Bibelstelle wie John 3:16 ein."
    render()
    return
  }
  const chapter = Math.max(1, Number(match[2]) + direction)
  const nextReference = `${match[1]}${chapter}${match[3]}`
  current.reference = nextReference
  field.value = nextReference
  syncReferenceFields(nextReference, "reference")
  loadPassage()
}

function showTenVerses() {
  const field = document.querySelector("#reference")
  const reference = expandReferenceRange(field?.value || current.reference, 10)
  if (!reference) {
    current.error = "Gib zuerst einen Startvers wie Joh 3:1 ein."
    render()
    return
  }
  current.reference = reference
  field.value = reference
  closeReferenceSuggestions()
  loadPassage()
}

function normalizePresentation(value) {
  const input = value && typeof value === "object" ? value : {}
  const color = (candidate, fallback) => /^#[0-9a-f]{6}$/i.test(candidate || "") ? candidate : fallback
  const scale = Number(input.verseNumberScale)
  return {
    backgroundColor: color(input.backgroundColor, defaultPresentation.backgroundColor),
    textColor: color(input.textColor, defaultPresentation.textColor),
    verseNumberColor: color(input.verseNumberColor, defaultPresentation.verseNumberColor),
    verseNumberScale: Number.isFinite(scale) ? Math.min(2.4, Math.max(0.7, scale)) : defaultPresentation.verseNumberScale,
    backgroundImage: typeof input.backgroundImage === "string" && input.backgroundImage.startsWith("data:image/") ? input.backgroundImage : ""
  }
}

function wirePresentationSettings() {
  const update = () => {
    current.presentation = normalizePresentation({
      backgroundColor: document.querySelector("#background-color").value,
      textColor: document.querySelector("#text-color").value,
      verseNumberColor: document.querySelector("#verse-number-color").value,
      verseNumberScale: document.querySelector("#verse-number-scale").value,
      backgroundImage: current.presentation.backgroundImage
    })
    document.querySelector("#verse-number-scale-value").value = `${Math.round(current.presentation.verseNumberScale * 100)}%`
    applyPresentationStyle(document.querySelector(".stage"), current.presentation)
    publishState()
  }
  document.querySelectorAll("#background-color, #text-color, #verse-number-color, #verse-number-scale").forEach((input) => input.addEventListener("input", update))
  document.querySelector("#background-image").addEventListener("change", loadBackgroundImage)
  document.querySelector("#remove-background-image").addEventListener("click", () => {
    current.presentation.backgroundImage = ""
    applyPresentationStyle(document.querySelector(".stage"), current.presentation)
    publishState()
    render()
  })
}

async function loadBackgroundImage(event) {
  const file = event.currentTarget.files?.[0]
  if (!file) return
  const status = document.querySelector("#background-image-status")
  try {
    status.textContent = "Bild wird vorbereitet …"
    const image = await new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => { const loaded = new Image(); loaded.onload = () => resolve(loaded); loaded.onerror = reject; loaded.src = reader.result }
      reader.onerror = reject
      reader.readAsDataURL(file)
    })
    const ratio = Math.min(1, 1600 / image.naturalWidth)
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(image.naturalWidth * ratio)
    canvas.height = Math.round(image.naturalHeight * ratio)
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height)
    const dataUrl = canvas.toDataURL("image/jpeg", 0.78)
    if (dataUrl.length > 2_500_000) throw new Error("Das Bild ist nach der Optimierung noch zu groß. Bitte ein kleineres Bild wählen.")
    current.presentation.backgroundImage = dataUrl
    applyPresentationStyle(document.querySelector(".stage"), current.presentation)
    publishState()
    status.textContent = "Eigenes Hintergrundbild aktiv."
    document.querySelector("#remove-background-image").disabled = false
  } catch (error) {
    status.textContent = error.message || "Das Bild konnte nicht geladen werden."
  }
}

function applyPresentationStyle(element, presentation) {
  if (!element) return
  const settings = normalizePresentation(presentation)
  element.style.setProperty("--presentation-background", settings.backgroundColor)
  element.style.setProperty("--presentation-text", settings.textColor)
  element.style.setProperty("--presentation-number", settings.verseNumberColor)
  element.style.setProperty("--presentation-number-scale", settings.verseNumberScale)
  element.style.backgroundImage = settings.backgroundImage ? `linear-gradient(rgb(0 0 0 / 24%), rgb(0 0 0 / 24%)), url(${settings.backgroundImage})` : "none"
}

function syncOutputScroll(event) {
  const source = event.currentTarget
  const programmaticScroll = source.dataset.programmaticScroll
  if (programmaticScroll !== undefined) return
  const maximum = source.scrollHeight - source.clientHeight
  if (maximum <= 0) return
  const position = source.scrollTop / maximum
  desktop?.sendPresentationScroll(position)
  channel?.postMessage({ type: "scroll", position })
  if (outputWindow && !outputWindow.closed) outputWindow.postMessage({ type: "scroll", position }, location.origin)
}

function applyOutputScroll(position) {
  const ratio = Number(position)
  if (!Number.isFinite(ratio) || current.displayMode === "single") return
  const output = document.querySelector(".output-stage")
  if (!output) return
  requestAnimationFrame(() => { output.scrollTop = Math.max(0, Math.min(1, ratio)) * (output.scrollHeight - output.clientHeight) })
}

async function loadPassage(event) {
  event?.preventDefault()
  const field = event?.currentTarget?.querySelector("input") || document.querySelector("#reference")
  current.reference = field?.value.trim() || current.reference
  syncReferenceFields(current.reference, field?.id)
  const cached = readCachedPassage(localStorage, current.translation, current.reference)
  if (cached) {
    current = { ...current, ...cached, activeVerseIndex: 0, loading: false, error: "" }
    if (current.verses.length) recentReferences = rememberRecentReference(localStorage, current.reference)
    render()
    publishState()
    return
  }
  current.loading = true
  current.error = ""
  render()
  try {
    const params = new URLSearchParams({ reference: current.reference, translation: current.translation })
    const result = desktop
      ? await desktop.loadPassage({ reference: current.reference, translation: current.translation })
      : await fetch(`/api/bible?${params}`).then(async (response) => ({ ok: response.ok, payload: await response.json() }))
    const payload = result.payload
    if (!result.ok) throw new Error(payload.error || "Die Bibelstelle konnte nicht geladen werden.")
    cachePassage(localStorage, current.translation, current.reference, payload)
    current = { ...current, ...payload, activeVerseIndex: 0, loading: false, error: "" }
    if (current.verses.length) recentReferences = rememberRecentReference(localStorage, current.reference)
  } catch (error) {
    current.loading = false
    current.verses = []
    current.error = error.message || "Die Verbindung zur Bibelquelle ist fehlgeschlagen."
  }
  render()
  publishState()
}

async function toggleFullscreen() {
  const stage = document.querySelector(".stage")
  if (document.fullscreenElement) await document.exitFullscreen()
  else await stage.requestFullscreen()
}

async function toggleOutputFullscreen() {
  if (desktop) {
    await desktop.toggleOutputFullscreen()
    return
  }
  if (document.fullscreenElement) await document.exitFullscreen()
  else await document.documentElement.requestFullscreen()
}

async function openOutput() {
  if (desktop) {
    await desktop.openOutput()
    publishState()
    return
  }
  outputWindow = window.open("/output", "BiblePresenterOutput", "popup=yes,width=1280,height=720")
  if (!outputWindow) {
    current.error = "Das Ausgabefenster wurde blockiert. Bitte Pop-ups für diese Seite erlauben."
    render()
    return
  }

  outputWindow.focus()
  publishState()

  try {
    if ("getScreenDetails" in window && window.screen.isExtended) {
      const details = await window.getScreenDetails()
      const secondScreen = details.screens.find((candidate) => candidate !== details.currentScreen && !candidate.isPrimary) || details.screens.find((candidate) => candidate !== details.currentScreen)
      if (secondScreen) {
        outputWindow.moveTo(secondScreen.availLeft, secondScreen.availTop)
        outputWindow.resizeTo(secondScreen.availWidth, secondScreen.availHeight)
      }
    }
  } catch {
    // The output still works when the browser does not grant window-placement permission.
  }
}

function publishState() {
  const state = { ...current, recentReferences: [...recentReferences], loading: false }
  desktop?.sendPresentationState(state)
  try {
    localStorage.setItem("bible-presenter-live", JSON.stringify(state))
  } catch {
    // The live channels still work if storage is unavailable or full.
  }
  desktop?.saveControlPreferences({ reference: state.reference, translation: state.translation })
  channel?.postMessage({ type: "state", state })
  if (outputWindow && !outputWindow.closed) outputWindow.postMessage({ type: "state", state }, location.origin)
}

function applyOutputState(state) {
  if (!state) return
  const signature = JSON.stringify(state)
  if (signature === outputStateSignature) return
  outputStateSignature = signature
  const stage = document.querySelector(".output-stage")
  const previousScroll = stage?.scrollTop || 0
  const verseOnlyChange = stage && current.reference === state.reference
    && current.translation === state.translation && current.displayMode === state.displayMode
    && JSON.stringify(current.verses) === JSON.stringify(state.verses)
    && JSON.stringify(current.presentation) === JSON.stringify(state.presentation)
  const selectionChanged = !stage || current.reference !== state.reference
    || current.translation !== state.translation || current.displayMode !== state.displayMode
    || current.activeVerseIndex !== state.activeVerseIndex || current.verses.length !== state.verses.length
  current = state
  if (verseOnlyChange) {
    if (current.displayMode === "single") stage.querySelector(".stage-content").innerHTML = passageVersesMarkup()
    else {
      stage.querySelectorAll(".verse").forEach((verse, index) => {
        const active = index === (current.activeVerseIndex || 0)
        verse.classList.toggle("active-verse", active)
        if (active) verse.setAttribute("aria-current", "true")
        else verse.removeAttribute("aria-current")
      })
    }
    if (selectionChanged) scrollToActiveVerse(stage)
    return
  }
  renderOutput()
  const output = document.querySelector(".output-stage")
  if (selectionChanged) scrollToActiveVerse(output)
  else output.scrollTop = previousScroll
}

function syncOutputFromStorage() {
  if (!isOutputWindow) return
  try {
    const saved = localStorage.getItem("bible-presenter-live")
    if (saved && saved !== outputStateSignature) applyOutputState(JSON.parse(saved))
  } catch {
    // BroadcastChannel remains the primary synchronization path.
  }
}

function requestCurrentOutputState() {
  channel?.postMessage({ type: "request-state" })
  if (window.opener && !window.opener.closed) window.opener.postMessage({ type: "request-state" }, location.origin)
}

function readSavedState() {
  try {
    const value = localStorage.getItem("bible-presenter-live")
    return value ? JSON.parse(value) : null
  } catch {
    return null
  }
}

function escapeHtml(value = "") { return String(value).replace(/[&<>'"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#039;", '"': "&quot;" }[char])) }
function escapeAttr(value = "") { return escapeHtml(value) }
function escapeRegExp(value = "") { return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&") }
