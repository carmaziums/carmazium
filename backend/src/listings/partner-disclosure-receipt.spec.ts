import { partnerDisclosureReceipt } from './partner-disclosure-receipt';
import { PARTNER_DISCLOSURE, PARTNER_DISCLOSURE_SHA256 } from './partner-disclosure';

const current = { partnerDistributionAccepted: true, partnerDisclosureVersion: PARTNER_DISCLOSURE.version,
  partnerDisclosureSha256: PARTNER_DISCLOSURE_SHA256, partnerDisclosureChannel: 'WEB' };
describe('versioned listing disclosure receipt', () => {
  it.each(['WEB', 'ANDROID', 'IOS'])('records explicit current disclosure on %s', channel => {
    const now = new Date('2026-11-29T19:00:00Z');
    expect(partnerDisclosureReceipt({...current, partnerDisclosureChannel: channel}, now)).toEqual({
      partnerDistributionAcceptedAt: now, partnerDisclosureVersion: PARTNER_DISCLOSURE.version,
      partnerDisclosureSha256: PARTNER_DISCLOSURE_SHA256, partnerDisclosureChannel: channel,
    });
  });
  it.each([{}, {partnerDistributionAccepted: true}, {...current, partnerDistributionAccepted: false},
    {...current, partnerDisclosureVersion: 'old'}, {...current, partnerDisclosureSha256: '0'.repeat(64)},
    {...current, partnerDisclosureChannel: 'ADMIN'}])('never creates current evidence from missing, old or unaccepted text (%j)', body => {
    const receipt = partnerDisclosureReceipt(body);
    expect(receipt.partnerDisclosureVersion).toBeNull();
    expect(receipt.partnerDisclosureSha256).toBeNull();
    expect(receipt.partnerDisclosureChannel).toBeNull();
    if (!body.partnerDistributionAccepted) expect(receipt.partnerDistributionAcceptedAt).toBeNull();
  });
});
