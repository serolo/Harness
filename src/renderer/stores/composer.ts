// Renderer-side composer store (Zustand) — a tiny pending-prompt seam. Cross-workspace
// flows key prompts by workspace; plan handoff targets the exact newly-created chat
// context. The chat <Composer> consumes each seed exactly once so it never re-fires on
// a re-render or after the user switches away and back.
//
// Deliberately NOT persisted and NOT sent to main — it is a transient, client-only
// hand-off between renderer features. Mirrors the small `Record` stores in
// `stores/chat.ts` / `stores/diff.ts`.

import { create } from 'zustand';
import type { HarnessId } from '@shared/harness';

export interface PendingModelTrial {
  harness: HarnessId;
  model: string;
  contextId: string;
}

export interface ComposerState {
  /** One-time prompt to seed the composer with, keyed by workspace id. */
  pendingPromptByWorkspace: Record<string, string>;
  /** One-time prompt to seed a specific persisted chat context. */
  pendingPromptByContext: Record<string, string>;
  /** One-time coach model trial, scoped to an exact workspace. */
  pendingModelTrialByWorkspace: Record<string, PendingModelTrial>;
  /** Currently mounted chat context per workspace, used to capture exact action ownership. */
  activeContextByWorkspace: Record<string, string>;

  /** Stash a one-time prompt for a workspace (overwrites any un-consumed value). */
  setPendingPrompt: (workspaceId: string, text: string) => void;
  /** Stash a one-time prompt for an exact chat context. */
  setPendingPromptForContext: (contextId: string, text: string) => void;
  /**
   * Return AND clear the pending prompt for a workspace — consumed once. Returns
   * `undefined` when nothing is pending (so a second read is a no-op).
   */
  takePendingPrompt: (workspaceId: string) => string | undefined;
  /** Return and clear the pending prompt for an exact chat context. */
  takePendingPromptForContext: (contextId: string) => string | undefined;
  setPendingModelTrial: (workspaceId: string, trial: PendingModelTrial) => void;
  takePendingModelTrial: (workspaceId: string) => PendingModelTrial | undefined;
  setActiveContext: (
    workspaceId: string,
    contextId: string | undefined,
  ) => void;
}

export const useComposerStore = create<ComposerState>((set, get) => ({
  pendingPromptByWorkspace: {},
  pendingPromptByContext: {},
  pendingModelTrialByWorkspace: {},
  activeContextByWorkspace: {},

  setPendingPrompt: (workspaceId, text) =>
    set((state) => ({
      pendingPromptByWorkspace: {
        ...state.pendingPromptByWorkspace,
        [workspaceId]: text,
      },
    })),

  setPendingPromptForContext: (contextId, text) =>
    set((state) => ({
      pendingPromptByContext: {
        ...state.pendingPromptByContext,
        [contextId]: text,
      },
    })),

  takePendingPrompt: (workspaceId) => {
    const text = get().pendingPromptByWorkspace[workspaceId];
    if (text === undefined) return undefined;
    // Clear it as part of the read so it is consumed exactly once.
    set((state) => {
      const next = { ...state.pendingPromptByWorkspace };
      delete next[workspaceId];
      return { pendingPromptByWorkspace: next };
    });
    return text;
  },

  takePendingPromptForContext: (contextId) => {
    const text = get().pendingPromptByContext[contextId];
    if (text === undefined) return undefined;
    set((state) => {
      const next = { ...state.pendingPromptByContext };
      delete next[contextId];
      return { pendingPromptByContext: next };
    });
    return text;
  },

  setPendingModelTrial: (workspaceId, trial) =>
    set((state) => ({
      pendingModelTrialByWorkspace: {
        ...state.pendingModelTrialByWorkspace,
        [workspaceId]: trial,
      },
    })),

  takePendingModelTrial: (workspaceId) => {
    const trial = get().pendingModelTrialByWorkspace[workspaceId];
    if (trial === undefined) return undefined;
    set((state) => {
      const next = { ...state.pendingModelTrialByWorkspace };
      delete next[workspaceId];
      return { pendingModelTrialByWorkspace: next };
    });
    return trial;
  },

  setActiveContext: (workspaceId, contextId) =>
    set((state) => {
      const next = { ...state.activeContextByWorkspace };
      if (contextId === undefined) delete next[workspaceId];
      else next[workspaceId] = contextId;
      return { activeContextByWorkspace: next };
    }),
}));
