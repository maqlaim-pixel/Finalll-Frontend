/**
 * Tracking layer: Google Tag Manager dataLayer bridge, plus optional direct
 * loaders for Google Analytics 4, Google Ads and Meta Pixel.
 *
 * - The GTM container (GTM-NVCZD65G) is installed in index.html and loads on
 *   every page. Every tracked event is also pushed to window.dataLayer, so a
 *   GTM tag can send it to GA4, Google Ads or Meta.
 * - Direct GA4 (gtag.js) loads only when VITE_GA_MEASUREMENT_ID is set and the
 *   visitor granted analytics consent.
 * - Google Ads (VITE_GOOGLE_ADS_ID + VITE_GOOGLE_ADS_CONVERSION_LABEL) and
 *   Meta Pixel (VITE_META_PIXEL_ID) load only after consent.
 * - Events are de-duplicated so page views and clicks never double count
 *   (including React StrictMode double effects).
 */

const MEASUREMENT_ID = String((import.meta.env && import.meta.env.VITE_GA_MEASUREMENT_ID) || '').trim()
/** Google Ads tag and lead-form conversion installed for the whole site. */
export const INSTALLED_ADS_ID = 'AW-18634027563'
export const INSTALLED_ADS_CONVERSION_LABEL = '5e79CLOokMwdEKvksrVF'
const CONFIGURED_ADS_ID = String((import.meta.env && import.meta.env.VITE_GOOGLE_ADS_ID) || '').trim()
const ADS_ID = CONFIGURED_ADS_ID || INSTALLED_ADS_ID
const CONFIGURED_ADS_CONVERSION_LABEL = String(
  (import.meta.env && import.meta.env.VITE_GOOGLE_ADS_CONVERSION_LABEL) || '',
).trim()
const ADS_CONVERSION_LABEL = CONFIGURED_ADS_CONVERSION_LABEL || INSTALLED_ADS_CONVERSION_LABEL
const PIXEL_ID = String((import.meta.env && import.meta.env.VITE_META_PIXEL_ID) || '').trim()

/** Container installed in index.html. Kept here for reference and tooling. */
export const GTM_ID = 'GTM-NVCZD65G'
export const adsConfigured = Boolean(CONFIGURED_ADS_ID || CONFIGURED_ADS_CONVERSION_LABEL)
export const pixelConfigured = Boolean(PIXEL_ID)
export const analyticsConfigured = Boolean(
  MEASUREMENT_ID || CONFIGURED_ADS_ID || CONFIGURED_ADS_CONVERSION_LABEL || PIXEL_ID,
)

const CONSENT_KEY = 'maqlaim_analytics_consent'
const EVENT_DEDUPE_MS = 1200

/**
 * Events that count as a confirmed lead. Only the API success interceptor
 * sends `generate_lead`, so page views, clicks and failed forms never count.
 */
const LEAD_EVENTS = new Set(['generate_lead'])
const CONTACT_EVENTS = new Set(['phone_click', 'whatsapp_click'])

let initialized = false
let adsLoaded = false
let pixelLoaded = false
let lastPageView = ''
let lastEvent = { key: '', at: 0 }
const consentListeners = new Set()

export function getAnalyticsConsent() {
  try {
    const value = window.localStorage.getItem(CONSENT_KEY)
    return value === 'granted' || value === 'denied' ? value : null
  } catch {
    return null
  }
}

export function hasAnalyticsConsent() {
  return getAnalyticsConsent() === 'granted'
}

/**
 * dataLayer events carry no personal data. They are sent unless the visitor
 * explicitly declined, so GTM can trigger on them while GTM Consent Mode
 * controls which tags may store data.
 */
function isTrackingAllowed() {
  return getAnalyticsConsent() !== 'denied'
}

/**
 * Push an event to the GTM dataLayer. Tag Manager uses `event` in a custom
 * event trigger, for example `generate_lead` or `whatsapp_click`.
 */
export function pushDataLayerEvent(event, params = {}) {
  if (typeof window === 'undefined' || !event) return
  window.dataLayer = window.dataLayer || []
  window.dataLayer.push({ event, ...params })
}

function ensureGtag() {
  if (typeof window === 'undefined') return null
  window.dataLayer = window.dataLayer || []
  if (typeof window.gtag !== 'function') {
    window.gtag = function gtag() {
      window.dataLayer.push(arguments)
    }
  }
  return window.gtag
}

/** Share the consent choice with GTM Consent Mode and any direct tag. */
function applyConsentState(value) {
  const granted = value === 'granted'
  pushDataLayerEvent('consent_update', {
    analytics_consent: granted ? 'granted' : 'denied',
    ads_consent: granted ? 'granted' : 'denied',
  })
  if (typeof window.gtag === 'function') {
    window.gtag('consent', 'update', {
      ad_storage: granted ? 'granted' : 'denied',
      ad_user_data: granted ? 'granted' : 'denied',
      ad_personalization: granted ? 'granted' : 'denied',
      analytics_storage: granted ? 'granted' : 'denied',
    })
  }
}

export function setAnalyticsConsent(value) {
  try {
    window.localStorage.setItem(CONSENT_KEY, value)
  } catch {
    /* storage can be blocked; consent still applies for this session */
  }
  consentListeners.forEach((listener) => listener(value))
  applyConsentState(value)
  if (value === 'granted') loadTracking()
}

export function subscribeAnalyticsConsent(listener) {
  consentListeners.add(listener)
  return () => consentListeners.delete(listener)
}

function loadTracking() {
  if (typeof window === 'undefined' || !hasAnalyticsConsent()) return
  loadGtag()
  loadGoogleAds()
  loadMetaPixel()
}

function loadGtag() {
  if (typeof window === 'undefined' || initialized || !MEASUREMENT_ID || !hasAnalyticsConsent()) return
  initialized = true

  const gtag = ensureGtag()

  gtag('js', new Date())
  gtag('consent', 'default', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'granted',
  })
  gtag('config', MEASUREMENT_ID, {
    send_page_view: false,
    anonymize_ip: true,
    transport_type: 'beacon',
  })

  if (!document.querySelector(`script[src*="gtag/js?id=${MEASUREMENT_ID}"]`)) {
    const script = document.createElement('script')
    script.async = true
    script.dataset.ga4 = MEASUREMENT_ID
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(MEASUREMENT_ID)}`
    document.head.appendChild(script)
  }
}

/** Google Ads remarketing and conversion tracking (consent required). */
function loadGoogleAds() {
  if (typeof window === 'undefined' || adsLoaded || !ADS_ID || !hasAnalyticsConsent()) return
  adsLoaded = true

  // The installed Ads tag is already configured in index.html. Do not add a
  // second script or a second config call for the same ID.
  if (ADS_ID === INSTALLED_ADS_ID) {
    ensureGtag()
    return
  }

  const gtag = ensureGtag()
  gtag('js', new Date())
  gtag('config', ADS_ID, { anonymize_ip: true })

  if (!document.querySelector(`script[src*="gtag/js?id=${ADS_ID}"]`)) {
    const script = document.createElement('script')
    script.async = true
    script.dataset.googleAds = ADS_ID
    script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ADS_ID)}`
    document.head.appendChild(script)
  }
}

/** Meta (Facebook) Pixel, used for Lead and Contact conversion tracking. */
function loadMetaPixel() {
  if (typeof window === 'undefined' || pixelLoaded || !PIXEL_ID || !hasAnalyticsConsent()) return
  pixelLoaded = true

  if (typeof window.fbq !== 'function') {
    const fbq = function fbq() {
      if (fbq.callMethod) fbq.callMethod.apply(fbq, arguments)
      else fbq.queue.push(arguments)
    }
    if (!window._fbq) window._fbq = fbq
    fbq.push = fbq
    fbq.loaded = true
    fbq.version = '2.0'
    fbq.queue = []
    window.fbq = fbq

    const script = document.createElement('script')
    script.async = true
    script.src = 'https://connect.facebook.net/en_US/fbevents.js'
    document.head.appendChild(script)
  }

  window.fbq('init', PIXEL_ID)
  window.fbq('track', 'PageView')
}

/** Google Ads lead conversion, sent through the existing gtag() setup. */
function trackAdsConversion(params = {}) {
  if (typeof window === 'undefined' || !ADS_ID || !ADS_CONVERSION_LABEL) return
  const gtag = ensureGtag()
  gtag('event', 'conversion', {
    send_to: `${ADS_ID}/${ADS_CONVERSION_LABEL}`,
    value: Number(params.value) || 1.0,
    currency: params.currency || 'INR',
  })
}

/** Meta Pixel standard events (consent required). */
function trackMetaConversion(name, params = {}) {
  if (typeof window === 'undefined' || !hasAnalyticsConsent() || typeof window.fbq !== 'function') return

  if (LEAD_EVENTS.has(name)) {
    window.fbq('track', 'Lead', {
      content_name: params.package_name || params.subject || params.source || name,
    })
    return
  }

  if (CONTACT_EVENTS.has(name)) {
    window.fbq('track', 'Contact', { content_name: name })
  }
}

export function initAnalytics() {
  if (typeof window === 'undefined') return
  const consent = getAnalyticsConsent()
  if (consent) applyConsentState(consent)
  if (consent === 'granted') loadTracking()
}

const TRACKABLE_EXCLUSIONS = ['/admin', '/account', '/login', '/register', '/verify-otp', '/forgot-password']

export function isTrackablePath(pathname = '/') {
  const path = pathname.split(/[?#]/, 1)[0]
  return !TRACKABLE_EXCLUSIONS.some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
}

export function trackPageView(pathname = '/') {
  if (typeof window === 'undefined') return
  const path = pathname.split(/[?#]/, 1)[0] || '/'
  if (!isTrackablePath(path)) return
  if (lastPageView === path) return
  lastPageView = path

  const payload = {
    page_path: path,
    page_location: window.location.href,
    page_title: document.title,
  }

  if (isTrackingAllowed()) pushDataLayerEvent('page_view', payload)
  if (!MEASUREMENT_ID || !hasAnalyticsConsent()) return

  loadGtag()
  window.gtag('event', 'page_view', payload)
}

export function trackEvent(name, params = {}) {
  if (typeof window === 'undefined' || !name) return

  const key = `${name}:${JSON.stringify(params)}`
  const now = Date.now()
  if (lastEvent.key === key && now - lastEvent.at < EVENT_DEDUPE_MS) return
  lastEvent = { key, at: now }

  if (!isTrackingAllowed()) return

  pushDataLayerEvent(name, params)
  if (LEAD_EVENTS.has(name)) trackAdsConversion(params)

  if (!hasAnalyticsConsent()) return

  if (MEASUREMENT_ID) {
    loadGtag()
    window.gtag('event', name, params)
  }
  trackMetaConversion(name, params)
}
