export type ServiceChatSide = 'customer' | 'provider';
/** A teammate reading cannot mark our outgoing business messages read by the other side. */
export function serviceReceiptReads(message: { senderId: string; serviceSide?: ServiceChatSide }, userId: string | undefined,
    viewerSide: ServiceChatSide | undefined, readerSide: ServiceChatSide) {
    return message.serviceSide ? message.serviceSide !== readerSide
        : !!viewerSide && viewerSide !== readerSide && message.senderId === userId;
}
