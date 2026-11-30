/*
 * CareerPilot fill engine.
 *
 * A classic script on purpose: Chrome injects it with chrome.scripting, which
 * does not support module imports, and the CLI feeds the same file to
 * agent-browser's eval. One implementation, two surfaces, no bundler.
 *
 * It can read fields and set values. It has no code path that clicks a button,
 * submits a form, or navigates anywhere.
 */
;(function attach(global) {
  'use strict'

  var PATTERNS = [
    { key: 'firstName', test: [/first[\s_-]?name/i, /given[\s_-]?name/i, /\bfname\b/i] },
    { key: 'lastName', test: [/last[\s_-]?name/i, /surname/i, /family[\s_-]?name/i, /\blname\b/i] },
    { key: 'fullName', test: [/full[\s_-]?name/i, /your[\s_-]?name/i, /^name$/i] },
    { key: 'email', test: [/e[\s_-]?mail/i] },
    { key: 'phone', test: [/phone/i, /mobile/i, /contact[\s_-]?number/i, /^tel$/i] },
    { key: 'city', test: [/^city$/i, /current[\s_-]?(city|location)/i, /location/i, /town/i] },
    { key: 'linkedin', test: [/linked[\s_-]?in/i] },
    { key: 'github', test: [/git[\s_-]?hub/i] },
    { key: 'portfolio', test: [/portfolio/i, /personal[\s_-]?site/i, /website/i, /^url$/i, /\bblog\b/i] },
    { key: 'noticePeriod', test: [/notice[\s_-]?period/i, /notice/i] },
    { key: 'currentCtc', test: [/(current|present)[\s_-]?(ctc|salary|compensation)/i, /\bcurrent[\s_-]?pay\b/i] },
    { key: 'expectedCtc', test: [/(expected|desired)[\s_-]?(ctc|salary|compensation)/i, /salary[\s_-]?expectation/i] },
    { key: 'workAuthorization', test: [/authoriz(ed|ation)/i, /work[\s_-]?(permit|status)/i, /right[\s_-]?to[\s_-]?work/i, /\bvisa\b/i] },
    { key: 'relocate', test: [/relocat/i, /willing[\s_-]?to[\s_-]?(move|travel)/i] },
    { key: 'startAvailability', test: [/availab/i, /start[\s_-]?date/i, /earliest[\s_-]?start/i, /joining/i] },
    { key: 'whyCompany', test: [/why[\s_-]?(do|would)[\s_-]?you/i, /cover[\s_-]?letter/i, /tell[\s_-]?us[\s_-]?about/i, /anything[\s_-]?else/i] },
  ]

  // Never filled automatically. Listed so the review panel can say why.
  var MANUAL_KEYS = { whyCompany: true }

  // Values that should never be typed into by this tool, whatever the label says.
  var FORBIDDEN_TYPES = {
    password: true,
    submit: true,
    button: true,
    reset: true,
    image: true,
    file: true,
    hidden: true,
    checkbox: true,
    radio: true,
    color: true,
    range: true,
  }

  var SUBMIT_WORDS = /(^|\b)(submit|send|apply|apply now|continue|finish|complete|confirm|save and continue)(\b|$)/i

  function norm(value) {
    return String(value || '')
      .replace(/[_\-[\]{}]+/g, ' ')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase()
  }

  function textOf(node) {
    return node && node.textContent ? node.textContent.replace(/\s+/g, ' ').trim() : ''
  }

  function labelFor(el) {
    var parts = []

    try {
      if (el.labels && el.labels.length) {
        for (var i = 0; i < el.labels.length; i += 1) parts.push(textOf(el.labels[i]))
      }
    } catch (error) {
      /* detached or unusual element */
    }

    var closestLabel = el.closest ? el.closest('label') : null
    if (closestLabel) parts.push(textOf(closestLabel))

    var labelledBy = el.getAttribute ? el.getAttribute('aria-labelledby') : ''
    if (labelledBy) {
      labelledBy.split(/\s+/).forEach(function (id) {
        var node = el.ownerDocument.getElementById(id)
        if (node) parts.push(textOf(node))
      })
    }

    if (el.getAttribute) {
      parts.push(el.getAttribute('aria-label') || '')
      parts.push(el.getAttribute('placeholder') || '')
      parts.push(el.getAttribute('name') || '')
      parts.push(el.getAttribute('id') || '')
      parts.push(el.getAttribute('autocomplete') || '')
    }

    return parts.filter(Boolean).join(' | ')
  }

  function isForbidden(el) {
    var tag = (el.tagName || '').toLowerCase()
    if (tag === 'button' || tag === 'input' && FORBIDDEN_TYPES[(el.type || 'text').toLowerCase()]) return true
    if (el.disabled || el.readOnly) return true
    var role = (el.getAttribute && el.getAttribute('role')) || ''
    if (/button/i.test(role)) return true
    return false
  }

  function isSubmitControl(el) {
    if (!el) return false
    var tag = (el.tagName || '').toLowerCase()
    var type = (el.type || '').toLowerCase()
    var role = (el.getAttribute && el.getAttribute('role')) || ''
    var text = textOf(el) || (el.value && String(el.value)) || ''

    // A submit-typed button or image is a submit control whatever it says.
    // Buttons default to type="submit" in the DOM, so Cancel (type="button")
    // is not caught here, while a real Submit button is.
    if (type === 'submit' || type === 'image') return true
    if (SUBMIT_WORDS.test(text)) return true
    if (tag === 'button' || /button/i.test(role)) return SUBMIT_WORDS.test(text)
    return false
  }

  function kindFor(el) {
    var haystack = norm(labelFor(el))
    if (!haystack) return null
    for (var i = 0; i < PATTERNS.length; i += 1) {
      var entry = PATTERNS[i]
      for (var j = 0; j < entry.test.length; j += 1) {
        if (entry.test[j].test(haystack)) return entry.key
      }
    }
    return null
  }

  function visible(el) {
    if (!el.getClientRects) return true
    if (el.getClientRects().length === 0) return false
    var style = el.ownerDocument.defaultView.getComputedStyle(el)
    return style.visibility !== 'hidden' && style.display !== 'none'
  }

  function collect(root) {
    var scope = root || (typeof document !== 'undefined' ? document : null)
    if (!scope) return []
    var nodes = scope.querySelectorAll('input, textarea, select')
    var fields = []

    for (var i = 0; i < nodes.length; i += 1) {
      var el = nodes[i]
      if (isForbidden(el)) continue
      if (isSubmitControl(el)) continue
      if (!visible(el)) continue

      var tag = (el.tagName || '').toLowerCase()
      var type = (el.type || 'text').toLowerCase()
      var multiline = tag === 'textarea'
      var allowed = tag === 'select' || multiline || /^(text|email|tel|url|search|number)$/.test(type)
      if (!allowed) continue

      // Search boxes on a page are not application fields.
      if (/search/i.test(el.getAttribute('name') || '') || /search/i.test(el.getAttribute('placeholder') || '')) continue

      fields.push({
        el: el,
        key: kindFor(el),
        label: labelFor(el),
        tag: tag,
        type: type,
        name: el.getAttribute('name') || '',
        current: el.value || '',
      })
    }

    return fields
  }

  function displayValue(key, answers) {
    if (key === 'fullName') {
      var first = answers.firstName || ''
      var last = answers.lastName || ''
      var combined = (first + ' ' + last).trim()
      return combined || answers.fullName || ''
    }
    var value = answers[key]
    return typeof value === 'string' ? value.trim() : ''
  }

  /**
   * Builds the plan without touching the page. `overwrite` defaults to false:
   * a field that already has a value is left alone.
   */
  function plan(root, answers, options) {
    var settings = options || {}
    var fields = collect(root)
    var items = []
    var used = {}

    for (var i = 0; i < fields.length; i += 1) {
      var field = fields[i]
      if (!field.key) continue
      if (used[field.key]) continue

      var value = displayValue(field.key, answers || {})
      if (!value) continue

      var manual = Boolean(MANUAL_KEYS[field.key])
      var occupied = String(field.current || '').trim().length > 0
      var action = 'fill'

      if (manual) action = 'manual'
      else if (occupied && !settings.overwrite) action = 'skip-filled'

      if (action === 'fill') used[field.key] = true

      items.push({
        key: field.key,
        label: field.label.split('|')[0].trim().slice(0, 90),
        value: value,
        action: action,
        tag: field.tag,
        name: field.name,
        el: field.el,
      })
    }

    return items
  }

  function nativeSetter(el, value) {
    var win = el.ownerDocument.defaultView || global
    var proto = (el.tagName || '').toLowerCase() === 'textarea' ? win.HTMLTextAreaElement.prototype : win.HTMLInputElement.prototype
    var descriptor = Object.getOwnPropertyDescriptor(proto, 'value')
    if (descriptor && descriptor.set) descriptor.set.call(el, value)
    else el.value = value
  }

  function setValue(el, value) {
    nativeSetter(el, value)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    el.dispatchEvent(new Event('blur', { bubbles: true }))
  }

  function setSelect(el, value) {
    var options = el.options || []
    for (var i = 0; i < options.length; i += 1) {
      var text = norm(options[i].textContent)
      if (text === norm(value) || text.indexOf(norm(value)) !== -1) {
        el.selectedIndex = i
        el.dispatchEvent(new Event('input', { bubbles: true }))
        el.dispatchEvent(new Event('change', { bubbles: true }))
        return true
      }
    }
    return false
  }

  /**
   * Applies a plan. Returns a diff for the review panel. Refuses any entry
   * whose element turns out to be a submit control.
   */
  function apply(items) {
    var filled = 0
    var skipped = 0
    var refused = 0
    var diff = []

    for (var i = 0; i < items.length; i += 1) {
      var item = items[i]
      var el = item.el

      if (!el || item.action !== 'fill') {
        skipped += 1
        continue
      }
      if (isSubmitControl(el)) {
        refused += 1
        continue
      }

      var before = el.value || ''
      try {
        if ((el.tagName || '').toLowerCase() === 'select') {
          if (!setSelect(el, item.value)) {
            skipped += 1
            continue
          }
        } else {
          setValue(el, item.value)
        }
        filled += 1
        diff.push({ key: item.key, label: item.label, before: before, after: el.value })
      } catch (error) {
        skipped += 1
      }
    }

    return { filled: filled, skipped: skipped, refused: refused, diff: diff }
  }

  /** JSON-safe view for the popup and the CLI. */
  function serialise(items) {
    return items.map(function (item) {
      return {
        key: item.key,
        label: item.label,
        value: item.value,
        action: item.action,
        tag: item.tag,
        name: item.name,
      }
    })
  }

  var api = {
    version: '1.0.0',
    collect: collect,
    plan: plan,
    apply: apply,
    serialise: serialise,
    isSubmitControl: isSubmitControl,
    kindFor: kindFor,
    MANUAL_KEYS: MANUAL_KEYS,
  }

  global.CPEngine = api
  if (typeof module !== 'undefined' && module.exports) module.exports = api
})(typeof globalThis !== 'undefined' ? globalThis : this)
