import { AsyncLocalStorage } from 'node:async_hooks';

type WorkspaceRequest = {
    headers?: Record<string, string | string[] | undefined>;
    user?: { id?: string };
};

// The request object is populated by the existing authentication guard. A
// workspace hint never supplies identity, role, ownership or permissions.
export const dealerWorkspaceRequests = new AsyncLocalStorage<WorkspaceRequest>();

export function dealerWorkspaceMiddleware(
    request: WorkspaceRequest,
    _response: unknown,
    next: () => void,
) {
    dealerWorkspaceRequests.run(request, next);
}

export function requestedDealerWorkspace(userId: string): string | undefined {
    const request = dealerWorkspaceRequests.getStore();
    // Background tasks and lookups for another person retain canonical scope.
    if (!request?.user?.id || request.user.id !== userId) return undefined;
    const value = request.headers?.['x-carmazium-workspace'];
    return Array.isArray(value) ? 'invalid' : value;
}
