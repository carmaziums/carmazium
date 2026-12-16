import { ForbiddenException } from '@nestjs/common';
import { dealerWorkspaceRequests } from '../dealers/dealer-workspace-context';

/** The authenticated socket supplies identity; the hint supplies selection only. */
export function chatWorkspace(value: unknown): string | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value === 'string' && (value === 'personal' || /^dealer:[a-zA-Z0-9_-]{1,128}$/.test(value))) return value;
    throw new ForbiddenException('Choose a valid chat workspace.');
}
export function inChatWorkspace<T>(socket: { data: { userId?: string; workspace?: unknown } }, action: () => T): T {
    const userId = socket.data.userId;
    if (!userId) throw new ForbiddenException('Chat authentication required.');
    const workspace = chatWorkspace(socket.data.workspace);
    // Always create a fresh scope: REST broadcasts must not inherit the sender's selection.
    return dealerWorkspaceRequests.run({ user: { id: userId },
        headers: workspace ? { 'x-carmazium-workspace': workspace } : {} }, action);
}
