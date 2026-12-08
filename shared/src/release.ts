/** Bump once per published asset set. CSS/favicon literals are checked by cache-version tests. */
export const APP_VERSION = '0.1.4';
export const ASSET_CACHE_VERSION = '20261208-photoreal-1';

export function assetUrl(path: string): string {
  const hashAt = path.indexOf('#');
  const hash = hashAt < 0 ? '' : path.slice(hashAt);
  const [base, query] = (hashAt < 0 ? path : path.slice(0, hashAt)).split('?');
  const params = new URLSearchParams(query);
  params.set('v', ASSET_CACHE_VERSION);
  return `${base}?${params}${hash}`;
}
