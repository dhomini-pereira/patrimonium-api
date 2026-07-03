import { and, asc, count, desc, eq, isNotNull, isNull, lte, or, sql } from "drizzle-orm";
import { inject, injectable } from "tsyringe";
import type { DatabaseConnection } from "@/infra/database";
import { TransactionModel } from "@/infra/database/models/transaction.model";
import { like } from "drizzle-orm";

export type DateMonthYear = `${number | string}/${number | string}`;

@injectable()
export class TransactionRepository {
  constructor(
    @inject("Database") private database: DatabaseConnection,
  ) { }

  async findAllByUserAndMonth(userId: string, month: DateMonthYear) {
    return this
      .database.db
      .select()
      .from(TransactionModel)
      .where(
        and(
          eq(TransactionModel.userId, userId),
          eq(sql`TO_CHAR(${TransactionModel.date}, 'MM/YYYY')`, month)
        )
      )
      .orderBy(
        desc(TransactionModel.date),
        desc(TransactionModel.createdAt)
      );
  }

  async findMonthTotalByUser(userId: string, page: number) {
    const newPage = page > 0 ? page - 1 : page;

    const referenceMonth = this.database.db.$with("reference_month").as(
      this.database.db
        .select({
          monthDate: sql<Date>`
            COALESCE(
              date_trunc('month', MAX(${TransactionModel.date})),
              date_trunc('month', CURRENT_DATE)
            )
          `,
        })
        .from(TransactionModel)
        .where(eq(TransactionModel.userId, userId))
    );

    const months = this.database.db.$with("months").as(
      this.database.db
        .select({
          monthDate: sql<Date>`
            ${referenceMonth.monthDate}
            - ((${newPage} * 10) + gs.n) * interval '1 month'
          `,
        })
        .from(referenceMonth)
        .crossJoin(
          sql`generate_series(0, 9) as gs(n)`
        )
    );
    return this.database.db
      .with(referenceMonth, months)
      .select({
        month: sql<string>`TO_CHAR(${months.monthDate}, 'MM/YYYY')`,
        totalAmount: sql<number>`
          COALESCE(
            SUM(
              CASE
                WHEN ${TransactionModel.type} = 'income' THEN ${TransactionModel.amount}
                WHEN ${TransactionModel.type} = 'expense' THEN -${TransactionModel.amount}
                ELSE 0
              END
            ),
            0
          )
        `,
        totalTransactions: count(TransactionModel.id),
      })
      .from(months)
      .leftJoin(
        TransactionModel,
        sql`
          ${TransactionModel.userId} = ${userId}
          AND date_trunc('month', ${TransactionModel.date}) = ${months.monthDate}
        `
      )
      .groupBy(months.monthDate)
      .orderBy(desc(months.monthDate));
  }

  async findById(id: string, userId: string) {
    const [transaction] = await this
      .database.db
      .select()
      .from(TransactionModel)
      .where(
        and(
          eq(TransactionModel.id, id),
          eq(TransactionModel.userId, userId)
        )
      );

    return transaction ?? null;
  }

  async create(
    userId: string,
    data: Omit<typeof TransactionModel.$inferInsert, 'userId'>,
  ) {
    const [transaction] = await this
      .database.db
      .insert(TransactionModel)
      .values({ ...data, userId })
      .returning();

    return transaction;
  }

  async update(id: string, userId: string, data: Partial<typeof TransactionModel.$inferInsert>) {
    const [transaction] = await this
      .database.db
      .update(TransactionModel)
      .set(data)
      .where(
        and(
          eq(TransactionModel.id, id),
          eq(TransactionModel.userId, userId)
        )
      )
      .returning();

    return transaction ?? null;
  }

  async delete(id: string, userId: string) {
    const [transaction] = await this
      .database.db
      .delete(TransactionModel)
      .where(
        and(
          eq(TransactionModel.id, id),
          eq(TransactionModel.userId, userId),
        )
      )
      .returning();

    return transaction ?? null;
  }

  async findDueRecurring(today: string) {
    return this
      .database.db
      .select()
      .from(TransactionModel)
      .where(
        and(
          eq(TransactionModel.recurring, true),
          isNotNull(TransactionModel.nextDueDate),
          lte(TransactionModel.nextDueDate, today),
          and(
            or(
              isNull(TransactionModel.recurrencePaused),
              eq(TransactionModel.recurrencePaused, false),
            ),
          )
        )
      );
  }

  async findByGroupId(
    parentId: string,
    userId: string,
  ) {
    return this
      .database.db
      .select()
      .from(TransactionModel)
      .where(
        and(
          eq(TransactionModel.recurrenceGroupId, parentId),
          eq(TransactionModel.userId, userId)
        )
      )
      .orderBy(
        asc(TransactionModel.date)
      );
  }

  async updateNextDueDate(id: string, nextDueDate: string) {
    await this
      .database.db
      .update(TransactionModel)
      .set({
        nextDueDate,
      })
      .where(
        eq(TransactionModel.id, id)
      );
  }

  async deleteCreditCardInvoiceTransaction({ accountId, creditCardId, description, userId }: { userId: string, creditCardId: string, description: string, accountId: string | null }) {
    await this
      .database.db
      .delete(TransactionModel)
      .where(
        and(
          eq(TransactionModel.userId, userId),
          eq(TransactionModel.creditCardId, creditCardId),
          like(TransactionModel.description, description),
          eq(TransactionModel.type, 'expense'),
          accountId ? eq(TransactionModel.accountId, accountId) : undefined
        )
      );
  }
}
