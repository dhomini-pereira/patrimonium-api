export interface Plugin {
  register(): void | Promise<void>;
}
