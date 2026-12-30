/** One ephemeral browser per visible workspace chat. */
export interface BrowserScope {
  workspaceId: string;
  contextId: string;
  panelId: string;
}
export interface BrowserBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface BrowserState {
  url: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  error?: string;
  shared: boolean;
  steps: string[];
  sharingPaused?: boolean;
}
export type BrowserControl =
  | { action: 'bounds'; bounds: BrowserBounds | null }
  | { action: 'navigate'; url: string }
  | { action: 'back' | 'forward' | 'reload' | 'stop' | 'clear' }
  | { action: 'share'; enabled: boolean; expectedUrl: string };
export type BrowserRequest = BrowserScope &
  (
    | BrowserControl
    | { action: 'open' }
    | { action: 'close' }
    | { action: 'ready'; requestId: string }
    | { action: 'propose'; title: string; note: string; steps: string[] }
  );
export type BrowserAction =
  | { action: 'inspect' }
  | { action: 'navigate'; url: string }
  | { action: 'click'; selector: string }
  | { action: 'fill'; selector: string; value: string }
  | { action: 'check'; text: string };
