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
export const BrowserWindow = { getAllWindows: () => [] };
export const shell = {},
  clipboard = {},
  dialog = {},
  nativeImage = {},
  Menu = {},
  safeStorage = {},
  session = {};
export class MessageChannelMain {}
export class Notification {}
