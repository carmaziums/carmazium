import { useSyncExternalStore } from 'react';
import { getWorkspaceSnapshot, subscribeWorkspace } from './nativeWorkspace';
export const useNativeWorkspace = () => useSyncExternalStore(subscribeWorkspace, getWorkspaceSnapshot, getWorkspaceSnapshot);
