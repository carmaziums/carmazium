import { PARTNER_DISCLOSURE, PARTNER_DISCLOSURE_SHA256 } from './partner-disclosure';

// Old installed clients can still save listings, but cannot attest to unseen text.
// These metadata fields are never accepted independently of the explicit checkbox.
export function partnerDisclosureReceipt(body: {
  partnerDistributionAccepted?: boolean;
  partnerDisclosureVersion?: string;
  partnerDisclosureSha256?: string;
  partnerDisclosureChannel?: string;
}, now = new Date()) {
  const current = body.partnerDistributionAccepted === true &&
    body.partnerDisclosureVersion === PARTNER_DISCLOSURE.version &&
    body.partnerDisclosureSha256 === PARTNER_DISCLOSURE_SHA256 &&
    ['WEB', 'ANDROID', 'IOS'].includes(body.partnerDisclosureChannel || '');
  return {
    partnerDistributionAcceptedAt: body.partnerDistributionAccepted === true ? now : null,
    partnerDisclosureVersion: current ? PARTNER_DISCLOSURE.version : null,
    partnerDisclosureSha256: current ? PARTNER_DISCLOSURE_SHA256 : null,
    partnerDisclosureChannel: current ? body.partnerDisclosureChannel! : null,
  };
}
