// PDF.js 6 calls Uint8Array.prototype.toHex (ES2026). Node 24, which CI runs the worker tests on, lacks it; older
// workerd builds may too. Define it only where it is missing, with the standard's lowercase output.
declare global {
  interface Uint8Array {
    toHex?: () => string;
  }
}

if (typeof Uint8Array.prototype.toHex !== 'function')
  Object.defineProperty(Uint8Array.prototype, 'toHex', {
    configurable: true,
    writable: true,
    value(this: Uint8Array) {
      let out = '';
      for (const byte of this) out += byte.toString(16).padStart(2, '0');
      return out;
    },
  });

export {};
