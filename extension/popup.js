/*
 * Popup: the only place a person triggers a fill or a save. Everything is
 * injected into the active tab on that click via chrome.scripting, so the
 * extension holds no standing host access to job sites.
 */
const API_BASE = 'http://localhost:3000'

const statusEl = document.getElementById('status')
const fillButton = document.getElementById('fill')
const saveButton = document.getElementById('save')

function say(text, tone) {
  statusEl.textContent = text
  statusEl.dataset.tone = tone || ''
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

function isApplicationPage(url) {
  return /(apply|application|jobs?\/)/i.test(url)
}

async function inject(tabId, files) {
  await chrome.scripting.executeScript({ target: { tabId }, files })
}

async function sameOriginApi(path, options) {
  const response = await fetch(API_BASE + path, options)
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.error || `Dashboard said ${response.status}.`)
  return data
}

fillButton.addEventListener('click', async () => {
  fillButton.disabled = true
  saveButton.disabled = true

  try {
    const tab = await activeTab()

    if (!isJobSite(tab.url || '')) {
      say('This is not an application page. Open the form you want to fill, then click again.', 'warn')
      return
    }

    const { answers } = await sameOriginApi('/api/answers')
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

    await sameOriginApi('/api/fill', {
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

    if (!result) {
      say('Could not read anything useful from this page.', 'bad')
      return
    }

    const data = await sameOriginApi('/api/jobs', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ...result, url: tab.url, source: 'extension' }),
    })

    say(data.duplicate ? 'Already in your list. Rescored it.' : 'Saved and scored. Open the dashboard to see it.', 'ok')
  } catch (error) {
    say(String(error.message || error), 'bad')
  } finally {
    fillButton.disabled = false
    saveButton.disabled = false
  }
})

// Tell the person up front if the dashboard is not running.
fetch(API_BASE + '/api/answers', { method: 'GET' })
  .then((response) => {
    if (response.status === 401) say('Dashboard is running. Sign in there first.', 'warn')
  })
  .catch(() => say('Dashboard is not reachable at localhost:3000. Start it with npm run dev.', 'bad'))
