export const bound = <
  T extends object,
  A extends unknown[],
  R,
>(
  _target: T,
  propertyKey: string | symbol,
  descriptor: TypedPropertyDescriptor<(...args: A) => R>,
): PropertyDescriptor => {
  const originalMethod = descriptor.value;

  if (!originalMethod) {
    throw new Error(`@bound can only be applied to methods.`);
  }

  return {
    configurable: true,
    get(this: T): (...args: A) => R {
      const boundMethod = originalMethod.bind(this);

      Object.defineProperty(this, propertyKey, {
        value: boundMethod,
        configurable: true,
        writable: true,
      });

      return boundMethod;
    },
  };
}
