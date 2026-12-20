import { runReadModelProof } from './transport';

const root = document.querySelector<HTMLElement>('#root');
if (!root) throw new Error('read-model spike root is missing');

root.textContent = 'Copied-profile read-model proof is ready.';
const button = document.createElement('button');
button.type = 'button';
button.textContent = 'Run bounded proof';
button.addEventListener('click', async () => {
  button.disabled = true;
  root.dataset.state = 'running';
  try {
    await runReadModelProof();
    root.dataset.state = 'passed';
    root.firstChild!.textContent = 'Read-model proof passed.';
  } catch {
    root.dataset.state = 'failed';
    root.firstChild!.textContent = 'Read-model proof failed.';
  } finally {
    button.disabled = false;
  }
});
root.append(button);

// The packaged smoke launches the bundle without a human operator. The backend
// writes privacy-safe markers and exits only when the complete bounded proof passes.
void button.click();
