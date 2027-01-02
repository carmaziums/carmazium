import type { NextFunction, Request, Response } from 'express';

/** Capability variants must never share cached adverts or authenticated evidence. */
export function damageCompatibilityCache(req: Request, res: Response, next: NextFunction): void {
  const path = req.path;
  const relevant = /^\/(listings|auctions|damage|watchlist)(\/|$)/.test(path)
    || /^\/dealers\/(purchases|inventory)(\/|$)/.test(path)
    || /^\/sellers\/[^/]+\/listings(\/|$)/.test(path);
  if (relevant) {
    // res.vary appends case-insensitively and retains CORS/other cache dimensions.
    res.vary('Origin');
    res.vary('X-CarMazium-Damage-Schema');
    if (/^\/damage\/capabilities\/?$/.test(path)) res.setHeader('Cache-Control', 'no-store');
    const privateRoute = /^\/(auctions|watchlist)(\/|$)/.test(path)
      || /^\/dealers\/(purchases|inventory)(\/|$)/.test(path)
      || /^\/listings\/(my|my-purchase-sales|stats|performance|earnings|retail-conversion-candidate)(\/|$)/.test(path)
      || /^\/damage\/(?!capabilities(?:\/|$))/.test(path);
    // Bearer authentication happens later in guards. Presence of credentials
    // is enough to require private caching, without trusting them as identity.
    if (privateRoute || req.headers.authorization || req.headers.cookie
      || !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
      res.setHeader('Cache-Control', 'private, no-store');
    }
  }
  next();
}
