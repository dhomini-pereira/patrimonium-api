import { container, type DependencyContainer, inject, injectable } from "tsyringe";
import type { DatabaseConnection } from "..";

export interface TransactionManager {
    run<T>(callback: (container: DependencyContainer) => Promise<T>): Promise<T>;
}

@injectable()
export class DrizzleTransactionManager implements TransactionManager {
  constructor(
    @inject("Database")
    private readonly database: DatabaseConnection,
  ) {}

  async run<T>(
    callback: (container: DependencyContainer) => Promise<T>,
  ): Promise<T> {
    return this.database.db.transaction(async (tx) => {
      const child = container.createChildContainer();

      child.registerInstance("Database", {
        ...this.database,
        db: tx,
      });

      return callback(child);
    });
  }
}
