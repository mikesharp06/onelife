export interface StorageStatus {
  persisted: boolean | null // null = API unavailable
  usageBytes?: number
  quotaBytes?: number
}

/** Ask the browser to protect our data from automatic eviction. */
export async function requestPersistence(): Promise<boolean | null> {
  if (!navigator.storage?.persist) return null
  if (await navigator.storage.persisted()) return true
  return navigator.storage.persist()
}

export async function storageStatus(): Promise<StorageStatus> {
  const persisted = navigator.storage?.persisted ? await navigator.storage.persisted() : null
  const est = navigator.storage?.estimate ? await navigator.storage.estimate() : undefined
  return { persisted, usageBytes: est?.usage, quotaBytes: est?.quota }
}

export const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true

export function formatBytes(n?: number) {
  if (n === undefined) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(1)} GB`
}
