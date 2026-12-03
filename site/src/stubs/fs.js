// Browser stub for node's "fs" — only ever referenced by anchor's
// NodeWallet.local(), which a browser app never calls.
export function readFileSync() {
  throw new Error("fs is not available in the browser");
}
export default { readFileSync };
