import { useSyncExternalStore } from 'react';
import { getWorkspaceSnapshot, subscribeWorkspace } from './tradeWorkspaceAdapter';
export const useNativeWorkspace = () => useSyncExternalStore(subscribeWorkspace, getWorkspaceSnapshot, getWorkspaceSnapshot);
