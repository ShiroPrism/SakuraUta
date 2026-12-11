/**
 * Append an `apiPort` query parameter without assuming a particular renderer URL shape.
 */
export function appendApiPortQuery(startUrl: string, apiPort: number | null | undefined): string {
  if (typeof apiPort !== 'number' || !Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) {
    return startUrl;
  }

  const url = new URL(startUrl);
  url.searchParams.set('apiPort', String(apiPort));
  return url.toString();
}

/**
 * Append a hash route without assuming a particular renderer URL shape.
 *
 * electron-vite serves development windows over HTTP, while packaged windows
 * load a file URL. The hash router consumes the same `#/settings` suffix in
 * both environments.
 */
export function appendInitialRouteHash(startUrl: string, route: string | null | undefined): string {
  if (!route) {
    return startUrl;
  }

  const normalizedRoute = route.startsWith('/') ? route : `/${route}`;
  const url = new URL(startUrl);
  url.hash = normalizedRoute;
  return url.toString();
}
