export interface DealerCounterOffer {
  status: string;
  lastCounteredBy?: 'BUYER' | 'SELLER' | null;
  counterAttemptsBuyer?: number | null;
  counterExpiresAt?: string | null;
  sellerCounterAmount?: number | null;
  counterAmount?: number | null;
  listing?: { status?: string; price?: number };
}

export function dealerCounterState(offer: DealerCounterOffer, now = Date.now()) {
  const expiry = offer.counterExpiresAt ? Date.parse(offer.counterExpiresAt) : null;
  const expired = expiry !== null && (!Number.isFinite(expiry) || expiry <= now);
  const active = !offer.listing?.status || offer.listing.status === 'ACTIVE';
  const buyerTurn = offer.status === 'COUNTERED' && offer.lastCounteredBy === 'SELLER';
  const canRespond = buyerTurn && active && !expired;
  const limitReached = (offer.counterAttemptsBuyer ?? 0) >= 5;
  return { canRespond, canCounter: canRespond && !limitReached, expired, limitReached };
}

export function validateDealerCounter(offer: DealerCounterOffer, input: string): number {
  const state = dealerCounterState(offer);
  if (!state.canRespond) throw new Error('This counter can no longer be answered. Refresh your offers.');
  if (state.limitReached) throw new Error('Counter limit reached. Accept or decline the seller’s counter.');
  if (!/^\d+(?:\.\d{1,2})?$/.test(input.trim())) {
    throw new Error('Enter a valid amount with no more than two decimal places.');
  }
  const amount = Number(input);
  const sellerAmount = Number(offer.sellerCounterAmount ?? offer.counterAmount);
  if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter an amount greater than zero.');
  if (!Number.isFinite(sellerAmount) || sellerAmount <= 0) throw new Error('Refresh to load the seller’s counter.');
  if (amount >= sellerAmount) throw new Error('Your counter must be below the seller’s counter. Accept it if you agree.');
  const minimum = Math.floor(Number(offer.listing?.price ?? 0) * 0.7);
  if (amount < minimum) throw new Error(`Your counter must be at least £${minimum.toLocaleString('en-GB')} (70% of the asking price).`);
  return amount;
}
