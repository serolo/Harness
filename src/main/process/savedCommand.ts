// Match the program passed to the saved-action shell. Only alias checks
// trim outer whitespace. Never trim the command sent to the shell.
export function savedShellCommand(command: string) {
  return process.platform === 'win32'
    ? command
    : command.replace(/\r\n?/g, '\n');
}
export function savedCommandKey(command: string) {
  return savedShellCommand(command).trim();
}
