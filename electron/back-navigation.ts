export type BackNavigationChannel = 'floral:event:back' | 'app:navigate-back'

export function resolveBackNavigationChannel(url: string): BackNavigationChannel {
  return url.includes('/dist/floral/') ? 'floral:event:back' : 'app:navigate-back'
}
