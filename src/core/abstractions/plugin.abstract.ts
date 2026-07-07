import type { Plugin } from "../contracts/plugin.interface";

export abstract class AbstractPlugin implements Plugin {
  abstract register(): void | Promise<void>;
}
