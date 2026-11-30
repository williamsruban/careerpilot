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

  function pickText(selectors, minLength) {
    for (var i = 0; i < selectors.length; i += 1) {
      var value = text(document.querySelector(selectors[i]))
      if (value && value.length >= (minLength || 1)) return value
    }
    return ''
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

  /*
   * LinkedIn's own markup. Its pages sometimes publish a JobPosting block for
   * a different card than the one on screen, so the visible pane wins here.
   * Everything is read from the page the person already has open.
   */
  function linkedIn() {
    var host = window.location.hostname.replace(/^www\./, '')
    if (!/(^|\.)linkedin\.com$/.test(host)) return null

    var title = pickText([
      '.job-details-jobs-unified-top-card__job-title h1',
      '.job-details-jobs-unified-top-card__job-title',
      '.jobs-unified-top-card__job-title',
      'h1.t-24',
      'h1',
    ])
    if (!title) return null

    var company = pickText([
      '.job-details-jobs-unified-top-card__company-name a',
      '.job-details-jobs-unified-top-card__company-name',
      '.jobs-unified-top-card__company-name a',
      '.jobs-unified-top-card__subtitle-primary-grouping a',
      '.job-details-jobs-unified-top-card__subtitle-primary-grouping a',
    ])

    if (!company) {
      var docTitle = document.title.replace(/\s*\|\s*LinkedIn\s*$/i, '')
      var hiring = docTitle.match(/^(.+?)\s+hiring\s+/i)
      if (hiring) {
        company = hiring[1]
      } else {
        var bits = docTitle.split(/\s*\|\s*/)
        if (bits.length > 1 && bits[1].length < 80) company = bits[1]
      }
    }

    var where = firstChunk(
      pickText([
        '.job-details-jobs-unified-top-card__primary-description-container .tvm__text--low-emphasis',
        '.job-details-jobs-unified-top-card__primary-description-container',
        '.job-details-jobs-unified-top-card__bullet',
        '.jobs-unified-top-card__bullet',
      ]),
    )

    var meta = pickText([
      '.job-details-jobs-unified-top-card__primary-description-container',
      '.job-details-jobs-unified-top-card__tertiary-description-container',
      '.jobs-unified-top-card__subtitle-secondary-grouping',
    ])
    var postedAt = postedIso(meta.split('\u00b7'))

    var description = pickText(
      [
        '.jobs-description-content__text',
        '.jobs-description__content',
        '.jobs-box__html-content',
        '#job-details',
      ],
      200,
    )
    if (!description) description = visibleDescription()

    var url = window.location.href
    try {
      var currentJobId = new URL(url).searchParams.get('currentJobId')
      if (currentJobId) url = 'https://www.linkedin.com/jobs/view/' + currentJobId + '/'
    } catch (error) {
      // Keep the page URL when it cannot be parsed.
    }

    return {
      url: url,
      title: title,
      company: company,
      location: where,
      postedAt: postedAt,
      description: description.slice(0, 20000),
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
