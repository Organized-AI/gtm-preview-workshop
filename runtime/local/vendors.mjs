// The vendor table. A measurement request is recognised by its URL here.
// Plain JavaScript so Node and a Worker can both import it.

/** @type {ReadonlyArray<{id: string, name: string, test: RegExp}>} */
export const VENDORS = [
  { id: 'ga4', name: 'GA4', test: /\/g\/collect\b/ },
  { id: 'ads', name: 'Google Ads', test: /googleadservices\.com\/pagead|\/pagead\/(conversion|viewthroughconversion)|\/ccm\/collect\b/ },
  { id: 'floodlight', name: 'Floodlight', test: /fls\.doubleclick\.net/ },
  { id: 'meta', name: 'Meta', test: /facebook\.com\/tr\b/ },
  { id: 'tiktok', name: 'TikTok', test: /analytics\.tiktok\.com\/api\/v2\/pixel/ },
]

/** The vendor a URL belongs to, or null. @param {string} url */
export function vendorOf(url) {
  return VENDORS.find(vendor => vendor.test.test(url)) ?? null
}

/** Display name of the vendor a URL belongs to, or null. @param {string} url @returns {string | null} */
export function classifyUrl(url) {
  return vendorOf(url)?.name ?? null
}
