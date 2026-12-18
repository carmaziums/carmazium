import { create } from 'zustand';
import { availableNativeWorkspaces, defaultNativeWorkspace, nativeWorkspaceHeader,
  type NativeWorkspace, type WorkspaceProfile } from '../lib/nativeWorkspace';

interface WorkspaceState {
  userId: string | null;
  profileRole: string | null;
  choices: NativeWorkspace[];
  selected: NativeWorkspace | null;
  /** Changes on account, workplace, or membership changes. Pending work belongs to one generation. */
  generation: number;
  reconcileProfile: (profile: WorkspaceProfile) => void;
  selectWorkspace: (id: string) => boolean;
  reset: () => void;
}

// Deliberately session-local. A sign-out cannot leave another account's business selected.
export const useWorkspaceStore = create<WorkspaceState>((set, get) => ({
  userId: null, profileRole: null, choices: [], selected: null, generation: 0,
  reconcileProfile: profile => {
    const state = get();
    const choices = availableNativeWorkspaces(profile);
    const profileRole = profile.role.toUpperCase();
    const selected = (state.userId === profile.id
      ? choices.find(choice => choice.id === state.selected?.id) : undefined)
      ?? defaultNativeWorkspace(profile, choices);
    if (state.userId === profile.id && state.profileRole === profileRole
      && state.selected?.id === selected?.id && JSON.stringify(state.choices) === JSON.stringify(choices)) return;
    set({ userId: profile.id, profileRole, choices, selected, generation: state.generation + 1 });
  },
  selectWorkspace: id => {
    const state = get();
    const selected = state.choices.find(choice => choice.id === id);
    if (!state.userId || !selected) return false;
    if (state.selected?.id !== selected.id) set({ selected, generation: state.generation + 1 });
    return true;
  },
  reset: () => {
    const state = get();
    if (!state.userId && !state.selected && !state.choices.length) return;
    set({ userId: null, profileRole: null, choices: [], selected: null, generation: state.generation + 1 });
  },
}));

export type WorkspaceSnapshot = ReturnType<typeof captureWorkspace>;
export function captureWorkspace() {
  const state = useWorkspaceStore.getState();
  return { userId: state.userId, id: state.selected?.id ?? null, generation: state.generation,
    header: nativeWorkspaceHeader(state.selected) };
}

export function workspaceIsCurrent(snapshot: { userId: string | null; generation: number }): boolean {
  const state = useWorkspaceStore.getState();
  return state.userId === snapshot.userId && state.generation === snapshot.generation;
}

export const workspaceChangedError = () => new Error('WORKSPACE_CHANGED: Your workspace changed. Check the previous workspace before trying that action again.');
