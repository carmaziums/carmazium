import { Body, Controller, Get, Post, UseGuards, ForbiddenException, Header } from '@nestjs/common';
import { SessionAuthGuard } from '../auth/guards/session-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { TermsService } from './terms.service';
@Controller('legal/terms')
export class TermsController {
 constructor(private readonly terms: TermsService) {}
 @Get() document() { return {success:true,data:this.terms.document()}; }
 @Get('status') @UseGuards(SessionAuthGuard) @Header('Cache-Control', 'private, no-store')
 async status(@CurrentUser() user: any) {return {success:true,data:await this.terms.status(user.id)};}
 @Post('accept') @UseGuards(SessionAuthGuard)
 async accept(@CurrentUser() user: any,@Body() body: any) {return {success:true,data:await this.terms.accept(user.id,body)};}
 @Post('partner-notice/withdraw') @UseGuards(SessionAuthGuard)
 async withdraw(@CurrentUser() user:any) {return {success:true,data:await this.terms.withdrawAccountNotice(user.id)};}
 @Get('notifications') @UseGuards(SessionAuthGuard)
 async preview(@CurrentUser() user:any) {if(user.role!=='ADMIN') throw new ForbiddenException();return {success:true,data:await this.terms.notificationPreview()};}
 @Post('notifications') @UseGuards(SessionAuthGuard)
 async notify(@CurrentUser() user:any) {if(user.role!=='ADMIN') throw new ForbiddenException();return {success:true,data:await this.terms.notifyBatch()};}
}
