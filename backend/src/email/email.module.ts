import { Module } from '@nestjs/common';
import { EmailService } from './email.service';
import { EmailDeliveryService } from './email-delivery.service';
import { GmailBounceMonitorService } from './gmail-bounce-monitor.service';
import { TrustpilotInvitationsService } from './trustpilot-invitations.service';

@Module({
    providers: [EmailService, EmailDeliveryService, GmailBounceMonitorService, TrustpilotInvitationsService],
    exports: [EmailService, EmailDeliveryService],
})
export class EmailModule {}
