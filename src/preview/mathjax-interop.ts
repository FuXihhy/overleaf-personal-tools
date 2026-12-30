import PhysicsMethodsImport from 'mathjax-full/js/input/tex/physics/PhysicsMethods.js';
import TexErrorImport from 'mathjax-full/js/input/tex/TexError.js';

// MathJax 3 exports these as CommonJS exports.default. Vitest unwraps them,
// whereas the browser bundle can expose the CommonJS namespace instead.
function unwrap<T>(value: T): T {
  return (value as { default?: T }).default ?? value;
}

export const PhysicsMethods = unwrap(PhysicsMethodsImport);
export const TexError = unwrap(TexErrorImport);
export type TexError = InstanceType<typeof TexError>;
