/**
 * A `.wasm` import is a compiled module.
 *
 * Wrangler turns these into `WebAssembly.Module` at build time (see the
 * `CompiledWasm` rule in wrangler.jsonc); TypeScript needs telling, because
 * nothing in the file itself says so.
 */
declare module "*.wasm" {
  const compiled: WebAssembly.Module;
  export default compiled;
}
