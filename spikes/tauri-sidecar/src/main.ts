import { invoke } from '@tauri-apps/api/core';

interface SupervisorSnapshot {
  phase: string;
  generation: number;
  restartCount: number;
  pendingCount: number;
}

const proof = document.querySelector<HTMLElement>('#proof');

void invoke<SupervisorSnapshot>('sidecar_start')
  .then(() => invoke<Record<string, unknown>>('sidecar_run_proof'))
  .then(() => {
    if (proof) proof.textContent = 'Packaged sidecar proof passed.';
  })
  .catch(() => {
    if (proof) proof.textContent = 'Supervisor status unavailable.';
  });
