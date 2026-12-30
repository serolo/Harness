export const gitSandbox = `(version 1)
(allow default)
(deny network-outbound (remote ip "*:*"))
(deny network-bind (local ip "*:*"))
(deny file-read* (subpath "/opt/homebrew") (subpath "/usr/local/bin") (subpath "/usr/local/Cellar"))
(deny process-exec (subpath "/"))
(allow process-exec
  (literal "/usr/bin/git") (literal "/usr/bin/xcrun")
  (literal "/Library/Developer/CommandLineTools/usr/bin/git")
  (literal "/Applications/Xcode.app/Contents/Developer/usr/bin/git"))`;
