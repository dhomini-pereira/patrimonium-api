import type { Router } from "../contracts/router.interface";

export abstract class AbstractRouter implements Router {
  abstract register(): void | Promise<void>;
}
