// esbuild inject shim: web3.js / anchor expect a global Buffer in browsers.
import { Buffer } from "buffer";
export { Buffer };
export const process = { env: {} };
