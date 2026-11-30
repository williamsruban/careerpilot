/*
 * Page-side capture for "Save this job".
 *
 * Reads what the person can already see: schema.org JobPosting when the site
 * publishes it, otherwise the visible heading, company and description. No
 * requests, no background tabs, no navigation.
 */
;(function attach(global) {
  'use strict'

  function text(node) {
    return node ? String(node.textContent || '').replace(/\s+/g, ' ').trim() : ''
  }

  function meta(name) {
    var node =
      document.querySelector('meta[property="og:' + name + '"]') ||
      document.querySelector('meta[name="' + name + '"]')
    return node ? node.getAttribute('content') || '' : ''
  }

  function jsonLd() {
    var scripts = document.querySelectorAll('script[type="application/ld+json"]')
    for (var i = 0; i < scripts.length; i += 1) {
      var parsed
      try {
        parsed = JSON.parse(scripts[i].textContent || '{}')
      } catch (error) {
        continue
      }

      var queue = Array.isArray(parsed) ? parsed.slice() : [parsed]
      if (parsed && parsed['@graph']) queue = queue.concat(parsed['@graph'])

      for (var j = 0; j < queue.length; j += 1) {
        var node = queue[j]
        if (!node || typeof node !== 'object') continue
        var type = node['@type']
        var isPosting = type === 'JobPosting' || (Array.isArray(type) && type.indexOf('JobPosting') !== -1)
        if (isPosting) return node
      }
    }
    return null
  }

  function locationFromNode(node) {
    if (!node) return ''
    if (String(node.jobLocationType || '').toUpperCase() === 'TELECOMMUTE') return 'Remote'

    var place = Array.isArray(node.jobLocation) ? node.jobLocation[0] : node.jobLocation
    if (!place) return ''
    if (typeof place === 'string') return place

    var address = place.address || {}
    var parts = [address.addressLocality, address.addressRegion, address.addressCountry]
      .filter(Boolean)
      .map(String)
    return parts.join(', ')
  }

  function stripHtml(html) {
    var holder = document.createElement('div')
    holder.innerHTML = html
    return text(holder)
  }

  function visibleDescription() {
    var selectors = [
      '[class*="job-description"]',
      '[class*="description"]',
      '#job-details',
      '[data-testid*="description"]',
      'article',
      'main',
    ]

    for (var i = 0; i < selectors.length; i += 1) {
      var node = document.querySelector(selectors[i])
      var value = text(node)
      if (value.length > 200) return value.slice(0, 20000)
    }

    return text(document.body).slice(0, 20000)
  }

  function pickTextIn(root, selectors, minLength) {
    for (var i = 0; i < selectors.length; i += 1) {
      var value = text(root.querySelector(selectors[i]))
      if (value && value.length >= (minLength || 1)) return value
    }
    return ''
  }

  function pickText(selectors, minLength) {
    return pickTextIn(document, selectors, minLength)
  }

  function firstChunk(value) {
    return String(value || '')
      .split('\u00b7')[0]
      .replace(/\s+/g, ' ')
      .trim()
  }

  /*
   * LinkedIn renders "6 hours ago" / "Reposted 2 days ago" instead of a date.
   * Turning that into an ISO instant keeps the matcher's recency score honest.
   */
  function postedIso(chunks) {
    for (var i = 0; i < chunks.length; i += 1) {
      var match = chunks[i].match(/(\d+)\s*(minute|hour|day|week|month)s?\s+ago/i)
      if (!match) continue
      var unitMs = {
        minute: 60 * 1000,
        hour: 60 * 60 * 1000,
        day: 24 * 60 * 60 * 1000,
        week: 7 * 24 * 60 * 60 * 1000,
        month: 30 * 24 * 60 * 60 * 1000,
      }[match[2].toLowerCase()]
      if (!unitMs) continue
      return new Date(Date.now() - Number(match[1]) * unitMs).toISOString()
    }
    return ''
  }

  function linkedInJobId() {
    try {
      var id = new URL(window.location.href).searchParams.get('currentJobId') || ''
      return /^\d+$/.test(id) ? id : ''
    } catch (error) {
      return ''
    }
  }

  function linkedInUrl() {
    var id = linkedInJobId()
    return id ? 'https://www.linkedin.com/jobs/view/' + id + '/' : window.location.href
  }

  /*
   * A search-results page carries a list of other jobs. If a description
   * candidate looks like that list rather than one posting, drop it: a wrong
   * description would poison the matcher, and an empty one scores honestly.
   */
  function saneDescription(value) {
    if (!value) return ''
    if (/how promoted jobs are ranked/i.test(value)) return ''
    if (/all filters/i.test(value) && /\bresults\b/i.test(value)) return ''
    return value
  }

  /*
   * The open posting is the smallest container that holds both the title and
   * the description. Climbing from the description keeps the search results
   * list (a sibling column) out of the capture.
   */
  function linkedInPane() {
    var heading = document.querySelector('[class*="job-title"]') || document.querySelector('h1')
    var description = document.querySelector(
      '#job-details, [class*="jobs-description-content"], [class*="jobs-description"], [class*="job-description"]',
    )

    var node = description || heading
    while (node && node !== document.documentElement) {
      var bigEnough = text(node).length > 400
      var hasHeading = !heading || node.contains(heading)
      if (bigEnough && hasHeading) return node
      node = node.parentElement
    }

    var candidates = document.querySelectorAll(
      '[class*="jobs-search__job-details"], [class*="job-view-layout"], [class*="job-details-layout"], [class*="scaffold-layout__detail"]',
    )
    for (var i = 0; i < candidates.length; i += 1) {
      if (text(candidates[i]).length > 400) return candidates[i]
    }

    return null
  }

  function paneDescription(pane) {
    var root = pane || document
    var value = pickTextIn(
      root,
      [
        '#job-details',
        '[class*="jobs-description-content"]',
        '[class*="jobs-description"]',
        '[class*="job-description"]',
        '[data-testid*="description"]',
        '[class*="description"]',
      ],
      120,
    )
    if (value) return value

    if (!pane) return ''
    var whole = text(pane)
    return whole.length > 200 ? whole : ''
  }

  function paneCompany(pane) {
    var root = pane || document
    var link = root.querySelector('a[href*="/company/"]')
    if (link) {
      var name = text(link)
      if (name) return name
    }
    return pickTextIn(root, [
      '.job-details-jobs-unified-top-card__company-name a',
      '.job-details-jobs-unified-top-card__company-name',
      '.jobs-unified-top-card__company-name a',
      '[class*="company-name"]',
      '[class*="subtitle-primary-grouping"] a',
    ])
  }

  function paneLocation(pane) {
    var root = pane || document
    var value = pickTextIn(root, [
      '.job-details-jobs-unified-top-card__primary-description-container .tvm__text--low-emphasis',
      '.job-details-jobs-unified-top-card__primary-description-container',
      '[class*="primary-description"]',
      '.job-details-jobs-unified-top-card__bullet',
      '.jobs-unified-top-card__bullet',
      '[class*="workplace-type"]',
    ])
    return firstChunk(value)
  }

  /*
   * LinkedIn's own markup. A schema.org JobPosting block is used only when it
   * names the role already on screen; otherwise the visible pane wins.
   * Everything is read from the page the person already has open.
   */
  function linkedIn() {
    var host = window.location.hostname.replace(/^www\./, '')
    if (!/(^|\.)linkedin\.com$/.test(host)) return null

    var pane = linkedInPane()
    var docTitle = document.title.replace(/\s*\|\s*LinkedIn\s*$/i, '').trim()
    var fallbackTitle = docTitle
      .split(/\s*\|\s*/)[0]
      .replace(/^\s*\d+\+?\s*/, '')
      .replace(/\s+jobs?\s+in\s+.*$/i, '')
      .trim()

    var title = ''
    if (pane && pane !== document.body) {
      title = pickTextIn(pane, ['[class*="job-title"]', 'h1', 'h2'])
    }
    title = title || fallbackTitle || pickTextIn(document, ['h1'])

    var posting = jsonLd()
    if (posting) {
      var postedTitle = String(posting.title || '').trim()
      var sameAsScreen =
        !title ||
        !postedTitle ||
        title.toLowerCase().indexOf(postedTitle.toLowerCase()) !== -1 ||
        postedTitle.toLowerCase().indexOf(title.toLowerCase()) !== -1

      if (postedTitle && sameAsScreen) {
        var iso = ''
        if (posting.datePosted) {
          var when = new Date(String(posting.datePosted))
          if (!isNaN(when.getTime())) iso = when.toISOString()
        }
        return {
          url: linkedInUrl(),
          title: postedTitle,
          company: String((posting.hiringOrganization || {}).name || '').trim(),
          location: locationFromNode(posting) || '',
          postedAt: iso,
          description: stripHtml(String(posting.description || '')).slice(0, 20000),
        }
      }
    }

    if (!title) return null

    var company = paneCompany(pane)
    if (!company) {
      var hiring = docTitle.match(/^(.+?)\s+hiring\s+/i)
      if (hiring) {
        company = hiring[1].trim()
      } else {
        var bits = docTitle.split(/\s*\|\s*/)
        if (bits.length > 1 && bits[1].length < 80 && !/linkedin/i.test(bits[1])) company = bits[1].trim()
      }
    }

    var where = paneLocation(pane)
    if (!where) {
      var hiringIn = docTitle.match(/\s+hiring\s+.+?\s+in\s+(.+)$/i)
      if (hiringIn) where = hiringIn[1].trim()
    }

    return {
      url: linkedInUrl(),
      title: title,
      company: company,
      location: where,
      postedAt: pane ? postedIso([text(pane)]) : '',
      description: saneDescription(paneDescription(pane)).slice(0, 20000),
    }
  }

  function capture() {
    try {
      var linkedInJob = linkedIn()
      if (linkedInJob) return linkedInJob

      var posting = jsonLd()

      if (posting) {
        var organization = posting.hiringOrganization || {}
        return {
          url: window.location.href,
          title: String(posting.title || '').trim() || text(document.querySelector('h1')),
          company: String(organization.name || '').trim(),
          location: locationFromNode(posting),
          description: stripHtml(String(posting.description || '')).slice(0, 20000),
        }
      }

      var heading = text(document.querySelector('h1')) || document.title.split(/[|\u2013-]/)[0]
      return {
        url: window.location.href,
        title: heading,
        company: meta('site_name') || '',
        location: /remote/i.test(text(document.body).slice(0, 4000)) ? 'Remote' : '',
        description: visibleDescription(),
      }
    } catch (error) {
      return null
    }
  }

  global.CPSave = { capture: capture }
})(typeof globalThis !== 'undefined' ? globalThis : this)
