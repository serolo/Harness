import { invoke } from '@tauri-apps/api/core';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';

type ProofResult = {
  readonly status: 'passed';
  readonly scenario: string;
  readonly architecture: 'arm64' | 'x64';
};

const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('promotion proof root is missing');

const button = document.createElement('button');
button.type = 'button';
button.textContent = 'Run bounded proof';
button.addEventListener('click', async () => {
  button.disabled = true;
  root.dataset.state = 'running';
  try {
    const result = await invoke<ProofResult>('promotion_run_proof', {
      scenario: 'all',
    });
    root.dataset.state = result.status;
    root.firstChild!.textContent = 'Promotion-readiness proof passed.';
  } catch {
    root.dataset.state = 'failed';
    root.firstChild!.textContent = 'Promotion-readiness proof failed.';
  } finally {
    button.disabled = false;
  }
});
root.append(button);
window.addEventListener(
  'harness-benchmark-terminal',
  () => {
    const container = document.createElement('div');
    container.style.height = '360px';
    root.append(container);
    const terminal = new Terminal({ cols: 80, rows: 24, disableStdin: true });
    terminal.open(container);
    if (
      terminal.element?.isConnected &&
      container.getBoundingClientRect().height
    ) {
      void invoke('promotion_status', { terminalMounted: true }).catch(() => {
        root.dataset.state = 'failed';
      });
    }
  },
  { once: true },
);
// Use the existing typed control round trip after the document can render the proof UI.
void invoke('promotion_status').catch(() => {
  root.dataset.state = 'failed';
});
