/**
 * Customer-facing next steps for the backend's same-seller / same-VRM
 * duplicate protection. Never invite a seller to create another vehicle row.
 *
 * "Put to Auction" is only available on ACTIVE retail listings in My Listings.
 * "Also Retail" is offered on ACTIVE/SCHEDULED auctions in My Auctions.
 */
export interface ExistingListingGuidance {
    heading: string
    status: string
    explanation: string
    steps: string[]
    href: string
    actionLabel: string
    extraHref?: string
    extraActionLabel?: string
}

export function getExistingListingGuidance(message: string): ExistingListingGuidance | null {
    const match = /^This vehicle already has an existing (classified|auction) listing \(([^)]+)\)\./i.exec(message.trim())
    if (!match) return null
    const isRetail = match[1].toUpperCase() === 'CLASSIFIED'
    const status = match[2].trim().toUpperCase()
    const retailHref = '/dashboard/user?tab=inventory'
    const auctionHref = '/dashboard/seller/auctions'

    if (isRetail) {
        const shared = {
            heading: 'Your vehicle is already listed in Retail',
            status: status === 'PENDING_REVIEW' ? 'Under review' : status === 'ACTIVE' ? 'Live' : status === 'REJECTED' ? 'Needs attention' : status === 'DRAFT' ? 'Draft' : status.replace(/_/g, ' ').toLowerCase(),
            href: retailHref,
            actionLabel: 'Open My Listings',
        }
        if (status === 'ACTIVE') return {
            ...shared,
            explanation: 'You can put this vehicle into an auction without uploading it again. Your live Retail listing will remain in place.',
            steps: [
                'Open My Listings and find this vehicle.',
                'Select More options (the three dots on desktop) then Put to Auction.',
                'Choose the auction start time, reserve and bidding details, then submit it for review.',
            ],
        }
        if (status === 'PENDING_REVIEW') return {
            ...shared,
            explanation: 'Your Retail listing has already been submitted and is awaiting approval. The Put to Auction action becomes available after it is Live.',
            steps: [
                'Open My Listings to see the existing vehicle and its Under Review status.',
                'Wait for CarMazium to approve the Retail listing.',
                'Once it shows Live, open More options and choose Put to Auction. Confirm the auction details and submit.',
            ],
        }
        if (status === 'DRAFT' || status === 'REJECTED') return {
            ...shared,
            explanation: status === 'DRAFT' ? 'Finish your saved Retail listing first. There is no need to start over.' : 'Your existing Retail listing needs corrections before it can be published.',
            steps: [
                'Open My Listings and find this vehicle.',
                status === 'DRAFT' ? 'Edit or Publish the draft and complete any required Retail payment.' : 'Choose Edit, correct the issue and resubmit for approval.',
                'After it is approved and Live, use More options → Put to Auction.',
            ],
        }
        return {
            ...shared,
            explanation: 'A Retail listing already exists for this registration. A sale-pending or completed vehicle must not be placed into another auction.',
            steps: ['Open My Listings and check the vehicle status.', 'Resolve any pending sale or listing restriction before requesting a channel change.'],
        }
    }

    const shared = {
        heading: 'Your vehicle already has an Auction listing',
        status: status === 'PENDING_REVIEW' ? 'Under review' : status === 'ACTIVE' ? 'Live' : status === 'DRAFT' ? 'Draft' : status.replace(/_/g, ' ').toLowerCase(),
        href: auctionHref,
        actionLabel: 'Open My Auctions',
    }
    if (status === 'ACTIVE' || status === 'PENDING_REVIEW') return {
        ...shared,
        explanation: status === 'PENDING_REVIEW'
            ? 'Your Auction listing is awaiting approval. Do not create another listing for the same vehicle.'
            : 'To advertise in Retail as well, use the existing auction rather than re-uploading the vehicle.',
        steps: [
            'Open My Auctions and find your vehicle.',
            status === 'PENDING_REVIEW' ? 'Wait until the auction is approved and the Also Retail option is available.' : 'Choose Also Retail for the existing auction.',
            'Enter your Retail asking price, choose a package (Basic £1), and complete the payment and review steps.',
        ],
        extraHref: retailHref,
        extraActionLabel: 'View My Listings',
    }
    if (status === 'DRAFT' || status === 'REJECTED') return {
        ...shared,
        explanation: 'Complete or correct the existing Auction listing first. It is not necessary to create a second auction.',
        steps: [
            'Open My Listings to edit the saved listing or resubmit it for review.',
            'When the auction is approved and available in My Auctions, select Also Retail.',
            'Set the Retail price and complete the normal Retail payment and review steps.',
        ],
        href: retailHref,
        actionLabel: 'Open My Listings',
        extraHref: auctionHref,
        extraActionLabel: 'View My Auctions',
    }
    return {
        ...shared,
        explanation: 'An Auction record already exists for this vehicle. Check its result and any transaction before listing it elsewhere.',
        steps: ['Open My Auctions and find the vehicle.', 'Use the available post-auction Retail options, if permitted; completed sales and winner commitments cannot be bypassed.'],
    }
}

/** Recovery for a Retail publish attempt whose owner-scoped lookup already
 * returned a Retail listing. Do not initiate another checkout or channel change.
 * A linked Retail row has its own lifecycle: never infer its status from the
 * Auction source or send a potentially private draft to a public detail URL.
 */
export function getExistingRetailCandidateGuidance(candidate: {
    listingId: string
    listingType: 'AUCTION' | 'CLASSIFIED'
    listingStatus: string
    existingRetailListingId: string | null
    existingRetailSlug: string | null
}): ExistingListingGuidance | null {
    if (!candidate.existingRetailListingId) return null
    const sameRetail = candidate.listingType === 'CLASSIFIED' && candidate.existingRetailListingId === candidate.listingId
    const status = sameRetail ? candidate.listingStatus.toUpperCase() : ''
    const dashboard = '/dashboard/user?tab=cars'
    if (status === 'ACTIVE' && candidate.existingRetailSlug) return {
        heading: 'Your Retail advert is already live',
        status: 'Live',
        explanation: 'This vehicle already has an active Retail advert. You do not need to publish it again or make another listing payment. Your latest form changes have not been saved to the existing advert.',
        steps: ['View your public advert to check its current details.', 'To change the asking price or other details, open the existing listing in your dashboard and edit it.'],
        href: '/buy-cars/' + encodeURIComponent(candidate.existingRetailSlug),
        actionLabel: 'View Live Retail Advert',
        extraHref: dashboard,
        extraActionLabel: 'Manage My Cars',
    }
    const statusLabel = status === 'PENDING_REVIEW' ? 'Under review'
        : status === 'DRAFT' ? 'Draft' : status === 'REJECTED' ? 'Needs attention'
        : status ? status.replace(/_/g, ' ').toLowerCase() : 'Existing Retail listing'
    return {
        heading: 'Your vehicle already has a Retail listing',
        status: statusLabel,
        explanation: 'Your existing Retail listing is safe. Open it to check its status and continue the appropriate payment, review or editing process. Do not create a duplicate or pay again if a payment has already completed.',
        steps: ['Open My Cars and find the existing Retail listing.', 'Follow the available actions for its current status. If it is awaiting payment, use the existing listing; if a payment is pending confirmation, do not pay again.'],
        href: dashboard,
        actionLabel: 'Open My Cars',
    }
}
