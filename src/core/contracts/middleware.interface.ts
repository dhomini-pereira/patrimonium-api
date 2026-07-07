export interface Middleware {
  register(): void | Promise<void>;
}
