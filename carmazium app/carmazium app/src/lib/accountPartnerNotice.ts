export type AccountNoticeStatus = {version:string;sha256:string;text:string;partnerPrivacyUrl:string;carmaziumPrivacyUrl:string;accepted:boolean;withdrawn:boolean};
export type AccountTermsStatus = {version:string;sha256:string;text:string;summary:string;accepted:boolean;earliestEffectiveAt:string;accountNotice?:AccountNoticeStatus|null};
export const needsAccountNotice = (status:AccountTermsStatus) => !!status.accountNotice && !status.accountNotice.accepted && !status.accountNotice.withdrawn;
export const accountNoticePayload = (status:AccountTermsStatus) => needsAccountNotice(status) ? {version:status.accountNotice!.version,sha256:status.accountNotice!.sha256,acknowledged:true} : undefined;
