import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { AuctionsService } from './auctions.service';

function makeAuction(overrides: Record<string, any> = {}) {
    return {
        id: 'auction-1',
        listingId: 'listing-1',
        status: 'ENDED',
        deletedAt: null,
        winnerId: 'buyer-1',
        buyerFeePaid: true,
        buyerFeeTransactionId: 'txn-125',
        sellerFundsConfirmedAt: new Date('2026-09-27T11:30:00.000Z'),
        sellerFundsConfirmedById: 'seller-1',
        sellerFundsConfirmationRequired: true,
        buyerRefusedAt: null,
        handoverProofPath: 'auction-1/proof.jpg',
        handoverProofUrl: null,
        handoverSubmittedAt: new Date('2026-09-27T12:00:00.000Z'),
        sellerBonusReleased: false,
        sellerBonusReleasedAt: null,
        stripePayoutTransferId: null,
        manualPayoutConfirmedAt: null,
        listing: {
            id: 'listing-1',
            sellerId: 'seller-1',
            title: 'BMW M3',
            deletedAt: null,
            seller: { id: 'seller-1', deletedAt: null },
        },
        winner: { id: 'buyer-1', deletedAt: null },
        ...overrides,
    };
}

function makeFee(overrides: Record<string, any> = {}) {
    return {
        id: 'txn-125',
        listingId: 'listing-1',
        userId: 'buyer-1',
        amount: 125,
        type: 'COMMISSION',
        status: 'COMPLETED',
        deletedAt: null,
        description: null,
        ...overrides,
    };
}

function makeHarness() {
    const prisma: any = {
        sale: { findUnique: jest.fn().mockResolvedValue(null) },
        user: { findUnique: jest.fn().mockResolvedValue({ preferences: {} }) },
        auction: {
            findUnique: jest.fn().mockResolvedValue(makeAuction()),
            findMany: jest.fn().mockResolvedValue([]),
            count: jest.fn().mockResolvedValue(0),
            update: jest.fn().mockResolvedValue(makeAuction()),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        transaction: {
            findUnique: jest.fn().mockResolvedValue(makeFee()),
        },
        saleCancellationRequest: {
            findFirst: jest.fn().mockResolvedValue(null),
        },
        dealerProfile: {
            findUnique: jest.fn().mockResolvedValue(null),
        },
        dealerStaff: {
            findFirst: jest.fn().mockResolvedValue(null),
        },
    };

    const notificationsService = {
        create: jest.fn().mockResolvedValue({ id: 'notification-1' }),
    };

    const handoverDocuments = {
        hydrateProof: jest.fn(async (auction: any) => auction),
        hydrateMany: jest.fn(async (auctions: any[]) =>
            auctions.map((auction) => ({
                ...auction,
                handoverProofUrl: auction.handoverProofPath
                    ? 'https://signed.example/handover'
                    : auction.handoverProofUrl,
                handoverProofIsPrivate: !!auction.handoverProofPath,
            })),
        ),
        signPath: jest.fn(),
        deleteProof: jest.fn(),
    };

    const service = new AuctionsService(
        prisma,
        notificationsService as any,
        {} as any,
        {} as any,
        {} as any,
        handoverDocuments as any,
        {} as any,
    );

    return { service, prisma, notificationsService, handoverDocuments };
}

describe('AuctionsService handover and seller-bonus eligibility', () => {
    it('accepts a valid ended auction with a real winner and exact completed £125 buyer fee', async () => {
        const { service } = makeHarness();

        await expect(service.assertHandoverBusinessRules('auction-1', {
            expectedSellerId: 'seller-1',
            requireProof: true,
            requireUnapproved: true,
        })).resolves.toEqual(expect.objectContaining({ id: 'auction-1' }));
    });

    it('rejects approval and payout for a NEW handover without seller funds confirmation', async () => {
        const { service, prisma } = makeHarness();
        prisma.auction.findUnique.mockResolvedValue(makeAuction({ sellerFundsConfirmedAt: null }));
        await expect(service.assertHandoverBusinessRules('auction-1', { requireProof: true }))
            .rejects.toThrow(/confirm receiving the vehicle payment/i);
    });

    it('does not fabricate a seller confirmation for previously submitted legacy proofs', async () => {
        const { service, prisma } = makeHarness();
        prisma.auction.findUnique.mockResolvedValue(makeAuction({
            sellerFundsConfirmedAt: null,
            sellerFundsConfirmedById: null,
            sellerFundsConfirmationRequired: false,
        }));
        await expect(service.assertHandoverBusinessRules('auction-1', { requireProof: true }))
            .resolves.toEqual(expect.objectContaining({ sellerFundsConfirmedAt: null }));
        await expect(service.assertHandoverSubmissionEligibility('auction-1', 'seller-1'))
            .rejects.toThrow(/already been submitted/i);
    });

    it('blocks even grandfathered auctions from submitting NEW proof without real confirmation', async () => {
        const { service, prisma } = makeHarness();
        prisma.auction.findUnique.mockResolvedValue(makeAuction({
            handoverProofPath: null,
            handoverProofUrl: null,
            handoverSubmittedAt: null,
            sellerFundsConfirmedAt: null,
            sellerFundsConfirmationRequired: false,
        }));
        await expect(service.assertHandoverSubmissionEligibility('auction-1', 'seller-1'))
            .rejects.toThrow(/confirm that you received/i);
    });

    it('records explicit seller attestation only after payment and before proof, with the acting staff identity', async () => {
        const { service, prisma } = makeHarness();
        prisma.auction.findUnique.mockResolvedValue(makeAuction({
            sellerFundsConfirmedAt: null,
            sellerFundsConfirmedById: null,
            handoverProofPath: null,
            handoverProofUrl: null,
            handoverSubmittedAt: null,
        }));
        await service.confirmSellerFundsReceived('auction-1', 'seller-1');
        expect(prisma.auction.updateMany).toHaveBeenCalledWith({
            where: expect.objectContaining({
                id: 'auction-1',
                winnerId: 'buyer-1',
                buyerFeePaid: true,
                buyerFeeTransactionId: 'txn-125',
                sellerFundsConfirmedAt: null,
                handoverSubmittedAt: null,
            }),
            data: {
                sellerFundsConfirmedAt: expect.any(Date),
                sellerFundsConfirmedById: 'seller-1',
            },
        });
    });

    it('prevents seller funds confirmation without a completed fee and after proof submission', async () => {
        const { service, prisma } = makeHarness();
        prisma.auction.findUnique.mockResolvedValueOnce(makeAuction({
            buyerFeePaid: false,
            sellerFundsConfirmedAt: null,
            handoverProofPath: null,
            handoverSubmittedAt: null,
        }));
        await expect(service.confirmSellerFundsReceived('auction-1', 'seller-1'))
            .rejects.toThrow(/buyer fee must be paid/i);
        prisma.auction.findUnique.mockResolvedValueOnce(makeAuction({ sellerFundsConfirmedAt: null }));
        await expect(service.confirmSellerFundsReceived('auction-1', 'seller-1'))
            .rejects.toThrow(/before handover proof/i);
        expect(prisma.auction.updateMany).not.toHaveBeenCalled();
    });

    it('makes duplicate seller confirmations idempotent and rejects concurrent state changes', async () => {
        const { service, prisma } = makeHarness();
        prisma.auction.findUnique.mockResolvedValue(makeAuction({
            handoverProofPath: null,
            handoverProofUrl: null,
            handoverSubmittedAt: null,
        }));
        await service.confirmSellerFundsReceived('auction-1', 'seller-1');
        expect(prisma.auction.updateMany).not.toHaveBeenCalled();
        prisma.auction.findUnique.mockResolvedValue(makeAuction({
            sellerFundsConfirmedAt: null,
            handoverSubmittedAt: null,
            handoverProofPath: null,
            handoverProofUrl: null,
        }));
        prisma.auction.updateMany.mockResolvedValue({ count: 0 });
        await expect(service.confirmSellerFundsReceived('auction-1', 'seller-1'))
            .rejects.toThrow(/auction state changed/i);
    });

    it('accepts an admin-granted £0 purchase waiver as a valid buyer-fee record', async () => {
        const { service, prisma } = makeHarness();
        prisma.transaction.findUnique.mockResolvedValue(makeFee({
            amount: 0,
            description: 'Admin-granted free auction purchase (grant-1)',
        }));

        await expect(service.assertHandoverBusinessRules('auction-1', {
            expectedSellerId: 'seller-1',
            requireProof: true,
            requireUnapproved: true,
        })).resolves.toEqual(expect.objectContaining({ id: 'auction-1' }));
    });

    it.each([
        ['buyer fee flag is false', { buyerFeePaid: false }, makeFee()],
        ['buyer fee transaction is missing', { buyerFeeTransactionId: null }, null],
        ['fee belongs to another winner', {}, makeFee({ userId: 'buyer-2' })],
        ['fee belongs to another listing', {}, makeFee({ listingId: 'listing-2' })],
        ['fee is not completed', {}, makeFee({ status: 'PENDING' })],
        ['fee is not the auction commission', {}, makeFee({ type: 'LISTING_FEE' })],
        ['fee amount is not £125', {}, makeFee({ amount: 100 })],
        ['fee record was deleted', {}, makeFee({ deletedAt: new Date() })],
    ])('rejects invalid £125 fee state: %s', async (_label, auctionOverrides, fee) => {
        const { service, prisma } = makeHarness();
        prisma.auction.findUnique.mockResolvedValue(makeAuction(auctionOverrides));
        prisma.transaction.findUnique.mockResolvedValue(fee);

        await expect(service.assertHandoverBusinessRules('auction-1', {
            requireProof: true,
        })).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects a missing/deleted winner and prevents seller self-winning', async () => {
        const { service, prisma } = makeHarness();

        prisma.auction.findUnique.mockResolvedValueOnce(makeAuction({ winner: null }));
        await expect(service.assertHandoverBusinessRules('auction-1'))
            .rejects.toThrow(/valid winner/i);

        prisma.auction.findUnique.mockResolvedValueOnce(makeAuction({
            winnerId: 'seller-1',
            winner: { id: 'seller-1', deletedAt: null },
        }));
        prisma.transaction.findUnique.mockResolvedValueOnce(makeFee({ userId: 'seller-1' }));
        await expect(service.assertHandoverBusinessRules('auction-1'))
            .rejects.toThrow(/cannot be the same account/i);
    });

    it('rejects the wrong seller identity', async () => {
        const { service } = makeHarness();

        await expect(service.assertHandoverBusinessRules('auction-1', {
            expectedSellerId: 'someone-else',
        })).rejects.toBeInstanceOf(ForbiddenException);
    });

    it('rejects buyer-refused and active/approved cancellation states', async () => {
        const { service, prisma } = makeHarness();

        prisma.auction.findUnique.mockResolvedValueOnce(makeAuction({
            buyerRefusedAt: new Date(),
        }));
        await expect(service.assertHandoverBusinessRules('auction-1'))
            .rejects.toThrow(/refused after inspection/i);

        prisma.auction.findUnique.mockResolvedValueOnce(makeAuction());
        prisma.saleCancellationRequest.findFirst.mockResolvedValueOnce({
            id: 'cancel-1',
            status: 'PENDING_ADMIN',
        });
        await expect(service.assertHandoverBusinessRules('auction-1'))
            .rejects.toThrow(/cancellation request in progress/i);

        prisma.auction.findUnique.mockResolvedValueOnce(makeAuction());
        prisma.saleCancellationRequest.findFirst.mockResolvedValueOnce({
            id: 'cancel-2',
            status: 'APPROVED',
        });
        await expect(service.assertHandoverBusinessRules('auction-1'))
            .rejects.toThrow(/has been cancelled/i);
    });

    it('requires a structurally valid submitted proof before approval or payout', async () => {
        const { service, prisma } = makeHarness();

        prisma.auction.findUnique.mockResolvedValueOnce(makeAuction({
            handoverProofPath: 'another-auction/proof.jpg',
            handoverProofUrl: null,
        }));
        await expect(service.assertHandoverBusinessRules('auction-1', {
            requireProof: true,
        })).rejects.toThrow(/valid handover proof/i);

        prisma.auction.findUnique.mockResolvedValueOnce(makeAuction({
            handoverSubmittedAt: null,
        }));
        await expect(service.assertHandoverBusinessRules('auction-1', {
            requireProof: true,
        })).rejects.toThrow(/valid handover proof/i);
    });

    it('blocks re-entry after approval/payout and requires a complete approval for payout paths', async () => {
        const { service, prisma } = makeHarness();

        prisma.auction.findUnique.mockResolvedValueOnce(makeAuction({
            sellerBonusReleased: true,
            sellerBonusReleasedAt: new Date(),
        }));
        await expect(service.assertHandoverBusinessRules('auction-1', {
            requireUnapproved: true,
        })).rejects.toThrow(/already been completed or entered payout/i);

        prisma.auction.findUnique.mockResolvedValueOnce(makeAuction({
            sellerBonusReleased: true,
            sellerBonusReleasedAt: null,
        }));
        await expect(service.assertHandoverBusinessRules('auction-1', {
            requireProof: true,
            requireApproved: true,
        })).rejects.toThrow(/not been validly approved/i);
    });

    it('allows dealer ADMIN staff to submit handover as the canonical dealership seller', async () => {
        const { service, prisma } = makeHarness();
        const preSubmission = makeAuction({
            handoverProofPath: null,
            handoverProofUrl: null,
            handoverSubmittedAt: null,
        });
        prisma.auction.findUnique.mockResolvedValue(preSubmission);
        prisma.dealerProfile.findUnique.mockResolvedValue(null);
        prisma.dealerStaff.findFirst.mockResolvedValue({
            role: 'ADMIN',
            dealerProfile: {
                id: 'dealer-1',
                userId: 'seller-1',
                isVerified: true,
            },
        });

        await expect(
            service.assertHandoverSubmissionEligibility('auction-1', 'admin-staff-1'),
        ).resolves.toEqual(expect.objectContaining({
            id: 'auction-1',
            listing: expect.objectContaining({ sellerId: 'seller-1' }),
        }));
    });

    it('blocks dealer FINANCE_MANAGER staff from handover submission', async () => {
        const { service, prisma } = makeHarness();
        const preSubmission = makeAuction({
            handoverProofPath: null,
            handoverProofUrl: null,
            handoverSubmittedAt: null,
        });
        prisma.auction.findUnique.mockResolvedValue(preSubmission);
        prisma.dealerProfile.findUnique.mockResolvedValue(null);
        prisma.dealerStaff.findFirst.mockResolvedValue({
            role: 'FINANCE_MANAGER',
            dealerProfile: {
                id: 'dealer-1',
                userId: 'seller-1',
                isVerified: true,
            },
        });

        await expect(
            service.assertHandoverSubmissionEligibility('auction-1', 'finance-staff-1'),
        ).rejects.toThrow(/does not allow auction changes/i);
    });

    it('hydrates private handover proof for dealership staff who can manage inventory', async () => {
        const { service, prisma, handoverDocuments } = makeHarness();
        prisma.dealerProfile.findUnique.mockResolvedValue(null);
        prisma.dealerStaff.findFirst.mockResolvedValue({
            role: 'SALES_AGENT',
            dealerProfile: {
                id: 'dealer-1',
                userId: 'seller-1',
                isVerified: true,
            },
        });
        prisma.auction.findMany.mockResolvedValue([
            makeAuction({
                handoverProofPath: 'auction-1/private-proof.jpg',
                handoverProofUrl: null,
            }),
        ]);
        prisma.auction.count.mockResolvedValue(1);

        const result = await service.findMyAuctions('sales-staff-1', 1, 20);

        expect(prisma.auction.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: {
                    deletedAt: null,
                    listing: { sellerId: 'seller-1' },
                },
            }),
        );
        expect(handoverDocuments.hydrateMany).toHaveBeenCalledTimes(1);
        expect(result.data[0]).toEqual(expect.objectContaining({
            handoverProofUrl: 'https://signed.example/handover',
            handoverProofIsPrivate: true,
        }));
    });

    it('lets finance staff view dealership auction state without exposing private handover proof', async () => {
        const { service, prisma, handoverDocuments } = makeHarness();
        prisma.dealerProfile.findUnique.mockResolvedValue(null);
        prisma.dealerStaff.findFirst.mockResolvedValue({
            role: 'FINANCE_MANAGER',
            dealerProfile: {
                id: 'dealer-1',
                userId: 'seller-1',
                isVerified: true,
            },
        });
        prisma.auction.findMany.mockResolvedValue([
            makeAuction({
                handoverProofPath: 'auction-1/private-proof.jpg',
                handoverProofUrl: null,
                handoverSubmittedAt: new Date('2026-09-27T12:00:00.000Z'),
                handoverRejectionReason: 'Document contains private review remarks',
                handoverRejectedAt: new Date('2026-09-27T14:00:00.000Z'),
            }),
        ]);
        prisma.auction.count.mockResolvedValue(1);

        const result = await service.findMyAuctions('finance-staff-1', 1, 20);

        expect(handoverDocuments.hydrateMany).not.toHaveBeenCalled();
        expect(result.data[0].handoverSubmittedAt).toEqual(
            new Date('2026-09-27T12:00:00.000Z'),
        );
        expect(result.data[0].handoverProofUrl).toBeNull();
        expect(result.data[0].handoverProofPath).toBeUndefined();
        expect(result.data[0].handoverProofIsPrivate).toBe(true);
        expect(result.data[0].handoverRejectionReason).toBeNull();
        expect(result.data[0].handoverRejectedAt).toBeNull();
    });

    it('redacts private and legacy handover evidence from the generic auction detail response', async () => {
        const { service, prisma, handoverDocuments } = makeHarness();
        prisma.auction.findUnique.mockResolvedValueOnce(makeAuction({
            handoverProofPath: 'auction-1/private-proof.jpg',
            handoverProofUrl: 'https://legacy.example/storage/v1/object/public/listings/handover/auction-1/proof.jpg',
            handoverRejectionReason: 'Private document rejection notes',
            handoverRejectedAt: new Date('2026-09-27T14:00:00.000Z'),
        }));

        const result = await service.findOne('auction-1');

        expect(result.handoverSubmittedAt).toBeTruthy();
        expect(result.handoverProofPath).toBeUndefined();
        expect(result.handoverProofUrl).toBeNull();
        expect(result.handoverProofIsPrivate).toBe(true);
        expect(result.handoverRejectionReason).toBeNull();
        expect(result.handoverRejectedAt).toBeNull();
        expect(handoverDocuments.hydrateProof).not.toHaveBeenCalled();
        expect(handoverDocuments.hydrateMany).not.toHaveBeenCalled();
    });

    it('redacts handover evidence from the live trade browse response', async () => {
        const { service, prisma } = makeHarness();
        prisma.auction.findMany.mockResolvedValue([
            makeAuction({
                status: 'ACTIVE',
                handoverProofPath: 'auction-1/private-proof.jpg',
                handoverProofUrl: 'https://legacy.example/storage/v1/object/public/listings/handover/auction-1/proof.jpg',
            }),
        ]);

        const result = await service.findAllActive();

        expect(result[0].handoverProofPath).toBeUndefined();
        expect(result[0].handoverProofUrl).toBeNull();
        expect(result[0].handoverProofIsPrivate).toBe(true);
    });

    it('redacts handover evidence from scheduled trade browsing instead of signing it', async () => {
        const { service, prisma, handoverDocuments } = makeHarness();
        prisma.auction.findMany.mockResolvedValue([
            makeAuction({
                status: 'SCHEDULED',
                handoverProofPath: 'auction-1/private-proof.jpg',
                handoverProofUrl: null,
            }),
        ]);
        prisma.auction.count.mockResolvedValue(1);

        const result = await service.findAllScheduled(1, 20);

        expect(result.total).toBe(1);
        expect(result.data[0].handoverProofPath).toBeUndefined();
        expect(result.data[0].handoverProofUrl).toBeNull();
        expect(result.data[0].handoverProofIsPrivate).toBe(true);
        expect(handoverDocuments.hydrateMany).not.toHaveBeenCalled();
    });

    it('revalidates submission and writes proof only after the complete fee/winner/seller gate passes', async () => {
        const { service, prisma, notificationsService } = makeHarness();
        const preSubmission = makeAuction({
            handoverProofPath: null,
            handoverProofUrl: null,
            handoverSubmittedAt: null,
        });
        prisma.auction.findUnique.mockResolvedValue(preSubmission);
        prisma.dealerProfile.findUnique.mockResolvedValue(null);
        prisma.dealerStaff.findFirst.mockResolvedValue(null);
        prisma.auction.update.mockResolvedValue({
            ...preSubmission,
            handoverProofPath: 'auction-1/new-proof.jpg',
            handoverSubmittedAt: new Date(),
        });

        await expect(service.submitHandoverProof(
            'auction-1',
            'seller-1',
            { proofPath: 'auction-1/new-proof.jpg' },
        )).resolves.toEqual(expect.objectContaining({
            handoverProofPath: 'auction-1/new-proof.jpg',
        }));

        expect(prisma.auction.update).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({
                id: 'auction-1',
                status: 'ENDED',
                winnerId: 'buyer-1',
                buyerFeePaid: true,
                buyerFeeTransactionId: 'txn-125',
                buyerRefusedAt: null,
                sellerBonusReleased: false,
                sellerFundsConfirmedAt: preSubmission.sellerFundsConfirmedAt,
                handoverSubmittedAt: null,
            }),
            data: expect.objectContaining({
                sellerFundsConfirmationRequired: true,
                handoverRejectedAt: null,
                handoverRejectionReason: null,
            }),
        }));
        expect(notificationsService.create).toHaveBeenCalledTimes(1);
    });
    it.each(['ADMIN', 'SALES_AGENT'] as const)(
        'records %s staff as the real actor for canonical-dealership funds confirmation',
        async (role) => {
            const { service, prisma } = makeHarness();
            prisma.auction.findUnique.mockResolvedValue(makeAuction({
                sellerFundsConfirmedAt: null,
                sellerFundsConfirmedById: null,
                handoverSubmittedAt: null,
                handoverProofPath: null,
                handoverProofUrl: null,
            }));
            prisma.dealerProfile.findUnique.mockResolvedValue(null);
            prisma.dealerStaff.findFirst.mockResolvedValue({
                role,
                dealerProfile: {
                    id: 'dealer-1', userId: 'seller-1', isVerified: true,
                },
            });
            await service.confirmSellerFundsReceived('auction-1', 'authorised-staff-1');
            expect(prisma.auction.updateMany).toHaveBeenCalledWith({
                where: expect.objectContaining({
                    id: 'auction-1',
                    buyerFeePaid: true,
                    buyerFeeTransactionId: 'txn-125',
                    sellerFundsConfirmedAt: null,
                    handoverSubmittedAt: null,
                }),
                data: {
                    sellerFundsConfirmedAt: expect.any(Date),
                    sellerFundsConfirmedById: 'authorised-staff-1',
                },
            });
        },
    );

    it('blocks read-only finance staff from confirming seller funds or uploading evidence', async () => {
        const { service, prisma } = makeHarness();
        prisma.dealerProfile.findUnique.mockResolvedValue(null);
        prisma.dealerStaff.findFirst.mockResolvedValue({
            role: 'FINANCE_MANAGER',
            dealerProfile: { id: 'dealer-1', userId: 'seller-1', isVerified: true },
        });
        await expect(service.confirmSellerFundsReceived('auction-1', 'finance-staff-1'))
            .rejects.toThrow(/does not allow auction changes/i);
        expect(prisma.auction.updateMany).not.toHaveBeenCalled();
    });

    it('blocks another dealership from confirming payment against this seller auction', async () => {
        const { service, prisma } = makeHarness();
        prisma.dealerProfile.findUnique.mockResolvedValue(null);
        prisma.dealerStaff.findFirst.mockResolvedValue({
            role: 'ADMIN',
            dealerProfile: { id: 'unrelated-dealer', userId: 'different-owner', isVerified: true },
        });
        await expect(service.confirmSellerFundsReceived('auction-1', 'unrelated-staff'))
            .rejects.toThrow(/do not own this auction/i);
        expect(prisma.auction.updateMany).not.toHaveBeenCalled();
    });

    it('accepts corrected private proof from authorised staff without changing the paid buyer fee', async () => {
        const { service, prisma } = makeHarness();
        const corrected = makeAuction({
            handoverProofPath: null, handoverProofUrl: null,
            handoverSubmittedAt: null,
            handoverRejectedAt: new Date('2026-10-01T14:00:00Z'),
            handoverRejectionReason: 'Signed handover form was unclear',
        });
        prisma.auction.findUnique.mockResolvedValue(corrected);
        prisma.dealerProfile.findUnique.mockResolvedValue(null);
        prisma.dealerStaff.findFirst.mockResolvedValue({
            role: 'SALES_AGENT',
            dealerProfile: { id: 'dealer-1', userId: 'seller-1', isVerified: true },
        });
        await service.submitHandoverProof(
            'auction-1', 'sales-agent-1', { proofPath: 'auction-1/new-private-proof.jpg' },
        );
        expect(prisma.auction.update).toHaveBeenCalledWith({
            where: expect.objectContaining({
                id: 'auction-1', buyerFeePaid: true,
                buyerFeeTransactionId: 'txn-125',
                sellerFundsConfirmedAt: corrected.sellerFundsConfirmedAt,
                handoverSubmittedAt: null,
            }),
            data: expect.objectContaining({
                handoverProofPath: 'auction-1/new-private-proof.jpg',
                handoverProofUrl: null,
                handoverRejectedAt: null,
                handoverRejectionReason: null,
            }),
        });
        const update = prisma.auction.update.mock.calls[0][0];
        expect(update.data).not.toHaveProperty('buyerFeePaid');
        expect(update.data).not.toHaveProperty('buyerFeeTransactionId');
    });

});
