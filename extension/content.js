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

  function capture() {
    try {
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
