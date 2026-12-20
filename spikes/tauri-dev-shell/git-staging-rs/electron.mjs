// Capture genuine ipcMain registrations without creating a desktop window.
export const handlers = new Map();
export const ipcMain = {
  handle: (name, handler) => handlers.set(name, handler),
  on() {},
  removeHandler() {},
  removeAllListeners() {},
};
export const app = {
  isPackaged: false,
  getName: () => 'test',
  getPath: () => process.cwd(),
  getVersion: () => '0',
};
export const shell = {},
  clipboard = {},
  dialog = {},
  nativeImage = {},
  Menu = {},
  safeStorage = {},
  session = {};
export class MessageChannelMain {}
export class Notification {}
export const events = [];
let listener;
export function on(event, callback) {
  if (event !== 'diff:changed' || listener)
    throw Error('Unexpected subscription');
  listener = callback;
  return () => {
    listener = undefined;
  };
}
const webContents = {
  isDestroyed: () => false,
  send(event, payload) {
    events.push([event, payload]);
    listener(payload);
  },
};
export const BrowserWindow = { getAllWindows: () => [{ webContents }] };
