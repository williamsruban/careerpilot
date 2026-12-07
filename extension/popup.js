/*
 * Popup: the only place a person triggers a fill or a save. Everything is
 * injected into the active tab on that click via chrome.scripting, so the
 * extension holds no standing host access to job sites.
 *
 * Authentication is a per-device token created in the dashboard under
 * Settings. It is sent as `Authorization: Bearer ...` and never shares the
 * dashboard cookie, so this extension can only ever reach the account that
 * issued the token. Revoking it in Settings cuts this browser off at once.
 */
const DEFAULT_BASE = 'https://careerpilot-bice-sigma.vercel.app'

const statusEl = document.getElementById('status')
const fillButton = document.getElementById('fill')
const saveButton = document.getElementById('save')
const baseInput = document.getElementById('base')
const tokenInput = document.getElementById('token')
const baseButton = document.getElementById('save-base')
const baseLabel = document.getElementById('base-label')
const dashLink = document.getElementById('dash')

let apiBase = DEFAULT_BASE
let apiToken = ''

function say(text, tone) {
  statusEl.textContent = text
  statusEl.dataset.tone = tone || ''
}

function normaliseBase(value) {
  let base = String(value || '').trim()
  if (!base) return DEFAULT_BASE
  if (!/^https?:\/\//i.test(base)) base = 'https://' + base
  return base.replace(/\/+$/, '')
}

async function loadBase() {
  try {
    const stored = await chrome.storage.local.get(['apiBase', 'extensionToken'])
    if (stored && stored.apiBase) apiBase = normaliseBase(stored.apiBase)
    if (stored && stored.extensionToken) apiToken = String(stored.extensionToken).trim()
  } catch (error) {
    // Storage is optional; fall back to the compiled default.
  }
  baseLabel.textContent = apiBase.replace(/^https?:\/\//, '')
  baseInput.value = apiBase
  tokenInput.value = apiToken
  dashLink.href = apiBase + '/settings'
}

function authHeaders() {
  const headers = {}
  if (apiToken) headers.authorization = 'Bearer ' + apiToken
  return headers
}

async function health() {
  try {
    const response = await fetch(apiBase + '/api/answers', {
      headers: authHeaders(),
      cache: 'no-store',
    })
    if (response.status === 401) {
      say(
        apiToken
          ? 'That token is invalid or was revoked. Create a new one in Settings.'
          : 'Paste an extension token from Settings, then save the connection.',
        'warn',
      )
    } else if (response.status === 403) {
      say('This account cannot use the extension right now. Check Settings.', 'warn')
    } else if (!response.ok) {
      say(`Dashboard answered ${response.status}. Check the URL under Connected to.`, 'bad')
    } else {
      say('Ready. Connected with a device token.', 'ok')
    }
  } catch (error) {
    say(`Dashboard not reachable at ${apiBase}. Check the URL under Connected to.`, 'bad')
  }
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (!tab || !tab.id) throw new Error('No active tab.')
  return tab
}

function isJobSite(url) {
  return /(^|\.)(linkedin\.com|greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|workday\.com|myworkdayjobs\.com|naukri\.com)$/.test(
    new URL(url).hostname.replace(/^www\./, ''),
  )
}

async function inject(tabId, files) {
  await chrome.scripting.executeScript({ target: { tabId }, files })
}

async function api(path, options) {
  const request = { ...(options || {}) }
  request.headers = { ...(request.headers || {}), ...authHeaders() }
  const response = await fetch(apiBase + path, {
    cache: 'no-store',
    ...request,
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    if (response.status === 401) {
      throw new Error('The extension token is invalid or was revoked. Create a new one in Settings.')
    }
    if (response.status === 403) {
      throw new Error('This account is not allowed to use the extension. Check Settings.')
    }
    throw new Error(data.error || `Dashboard said ${response.status}.`)
  }
  return data
}

baseButton.addEventListener('click', async () => {
  baseButton.disabled = true
  try {
    apiBase = normaliseBase(baseInput.value)
    apiToken = tokenInput.value.trim()
    try {
      await chrome.storage.local.set({ apiBase, extensionToken: apiToken })
    } catch (error) {
      // Keep the in-memory value even when storage is unavailable.
    }
    baseInput.value = apiBase
    tokenInput.value = apiToken
    baseLabel.textContent = apiBase.replace(/^https?:\/\//, '')
    dashLink.href = apiBase + '/settings'
    await health()
  } finally {
    baseButton.disabled = false
  }
})

const ready = loadBase().then(health)

fillButton.addEventListener('click', async () => {
  fillButton.disabled = true
  saveButton.disabled = true

  try {
    await ready
    const tab = await activeTab()

    if (!isJobSite(tab.url || '')) {
      say('This is not an application page. Open the form you want to fill, then click again.', 'warn')
      return
    }

    const { answers } = await api('/api/answers')
    if (!answers || Object.keys(answers).length === 0) {
      say('Your answer vault is empty. Fill it in the dashboard first.', 'warn')
      return
    }

    await inject(tab.id, ['engine.js'])

    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: (vault) => {
        const engine = window.CPEngine
        if (!engine) return { error: 'Fill engine did not load.' }
        const items = engine.plan(document, vault, { overwrite: false })
        const outcome = engine.apply(items)
        return { ...outcome, plan: engine.serialise(engine.plan(document, vault, { overwrite: false })) }
      },
      args: [answers],
    })

    if (result?.error) {
      say(result.error, 'bad')
      return
    }

    if (!result || result.filled === 0) {
      say(
        'Nothing was filled. Either the fields already have values, or their labels did not match an answer. Add the missing answers to the vault and try again.',
        'warn',
      )
      return
    }

    const lines = result.diff.map((entry) => `${entry.label || entry.key} → ${entry.after.slice(0, 40)}`)
    statusEl.dataset.tone = 'ok'
    statusEl.textContent = `Filled ${result.filled} field${result.filled === 1 ? '' : 's'}. Review them, then submit yourself.\n\n${lines.slice(0, 6).join('\n')}`

    await api('/api/fill', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ host: new URL(tab.url).hostname, url: tab.url, filled: 1 }),
    }).catch(() => {})
  } catch (error) {
    say(String(error.message || error), 'bad')
  } finally {
    fillButton.disabled = false
    saveButton.disabled = false
  }
})

saveButton.addEventListener('click', async () => {
  fillButton.disabled = true
  saveButton.disabled = true

  try {
    await ready
    const tab = await activeTab()
    if (!isJobSite(tab.url || '')) {
      say('This page does not look like a job posting.', 'warn')
      return
    }

    await inject(tab.id, ['content.js'])
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => window.CPSave.capture(),
    })

    if (!result || !result.title) {
      say('Could not read anything useful from this page.', 'bad')
      return
    }

    const data = await api('/api/jobs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...result, url: result.url || tab.url }),
    })

    say(
      data.duplicate
        ? 'Already in your list. Rescored it against your searches.'
        : 'Saved and scored. Open the dashboard to review it.',
      'ok',
    )
  } catch (error) {
    say(String(error.message || error), 'bad')
  } finally {
    fillButton.disabled = false
    saveButton.disabled = false
  }
})
