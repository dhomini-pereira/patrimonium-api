import type { Middleware } from "../contracts/middleware.interface";

export abstract class AbstractMiddleware implements Middleware {
  abstract register(): void | Promise<void>;
}
