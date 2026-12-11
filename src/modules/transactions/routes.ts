import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import type { TransactionSql } from "postgres";
import { sql } from "../../shared/database/client";
import { requireAuth } from "../../shared/auth/middleware";
import { nthRioBusinessDay } from "./businessDay";

function debtOccurrenceDate(
  year: number,
  monthNumber: number,
  dueDay: number,
): string {
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  const day = Math.min(dueDay, lastDay);
  return `${String(year).padStart(4, "0")}-${String(monthNumber).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

const moneySchema = z
  .string()
  .regex(/^\d+(?:\.\d{1,2})?$/, "Valor monetário inválido.");

const transactionSchema = z.object({
  kind: z.enum(["income", "expense"]),
  status: z.enum(["planned", "confirmed"]).default("confirmed"),
  description: z.string().trim().min(1).max(500),
  amount: moneySchema,
  occurredOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  categoryId: z.uuid().nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
});

const dateKeySchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const [year, month, day] = value.split("-").map(Number);
    if (year < 1900 || month < 1 || month > 12 || day < 1) return false;
    const date = new Date(Date.UTC(year, month - 1, day, 12));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() + 1 === month &&
      date.getUTCDate() === day
    );
  });

const monthSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
  .refine((value) => Number(value.slice(0, 4)) >= 1900);

const transactionUpdateSchema = z
  .object({
    kind: z.enum(["income", "expense"]).optional(),
    status: z.enum(["planned", "confirmed"]).optional(),
    description: z.string().trim().min(1).max(500).optional(),
    amount: moneySchema.optional(),
    occurredOn: dateKeySchema.optional(),
    categoryId: z.uuid().nullable().optional(),
    notes: z.string().max(2000).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0);

interface MonthlyEntry {
  id: string;
  debt_id: string | null;
  entry_type:
    | "transaction"
    | "card_purchase"
    | "card_installment"
    | "invoice_payment"
    | "subscription"
    | "recurrence"
    | "debt";
  kind: "income" | "expense";
  status: string;
  description: string;
  amount: string;
  occurred_on: string;
  category_name: string | null;
  card_name: string | null;
  installment_number: number | null;
  installments_count: number | null;
  installment_group_id: string | null;
  due_on: string | null;
  source_type: string;
  subscription_id: string | null;
  recurrence_id: string | null;
}

type DebtSchedule = {
  id: string;
  name: string;
  monthly_payment: string;
  due_day: number;
  created_on: string;
};

interface SubscriptionSchedule {
  id: string;
  name: string;
  amount: string;
  periodicity: "monthly" | "yearly" | "weekly";
  next_charge_on: string;
  category_name: string | null;
}

interface TransactionRecurrence {
  id: string;
  name: string;
  kind: "income" | "expense";
  amount: string;
  business_day_number: number;
  starts_on: string;
  category_id: string | null;
}

export async function transactionRoutes(app: FastifyInstance): Promise<void> {
  app.addHook("preHandler", requireAuth);

  app.get(
    "/api/v1/installment-plans/:sourceType/:sourceId",
    async (request, reply) => {
      const parsed = z
        .object({
          sourceType: z.enum(["card", "asset", "custom"]),
          sourceId: z.uuid(),
        })
        .safeParse(request.params);
      if (!parsed.success) {
        return reply.code(400).send({ error: { code: "VALIDATION_ERROR" } });
      }

      const { sourceType, sourceId } = parsed.data;
      const familyId = request.auth.familyId;
      const installments =
        sourceType === "card"
          ? await sql<
              {
                name: string;
                installment_number: number;
                installments_count: number;
                due_on: string;
                status: "paid" | "pending";
              }[]
            >`
          SELECT
            purchase.description AS name,
            ci.installment_number,
            purchase.installments_count,
            ci.due_date::text AS due_on,
            CASE WHEN ci.status = 'paid' THEN 'paid' ELSE 'pending' END AS status
          FROM card_installments ci
          JOIN card_purchases purchase ON purchase.id = ci.purchase_id
          WHERE purchase.id = ${sourceId}
            AND purchase.family_id = ${familyId}
            AND purchase.status <> 'cancelled'
            AND ci.status <> 'cancelled'
          ORDER BY ci.installment_number
        `
          : await sql<
              {
                name: string;
                installment_number: number;
                installments_count: number;
                due_on: string;
                status: "paid" | "pending";
              }[]
            >`
          SELECT
            COALESCE(asset.name, t.notes, t.description) AS name,
            t.installment_number,
            t.installments_count,
            t.occurred_on::text AS due_on,
            CASE WHEN t.status = 'confirmed' THEN 'paid' ELSE 'pending' END AS status
          FROM transactions t
          LEFT JOIN assets asset
            ON ${sourceType === "asset"}
            AND asset.id = t.source_id
            AND asset.family_id = t.family_id
          WHERE t.family_id = ${familyId}
            AND t.source_id = ${sourceId}
            AND t.source_type = ${sourceType === "asset" ? "asset_installment" : "installment_plan"}
            AND t.deleted_at IS NULL
            AND t.status IN ('planned', 'confirmed')
          ORDER BY t.installment_number
        `;

      if (!installments.length) {
        return reply.code(404).send({
          error: { code: "NOT_FOUND", message: "Parcelamento não encontrado." },
        });
      }
      return reply.send({
        data: {
          name: installments[0].name,
          installments: installments.map(
            ({ name: _name, ...installment }) => installment,
          ),
        },
      });
    },
  );

  app.post("/api/v1/installment-plans", async (request, reply) => {
    const parsed = z
      .object({
        name: z.string().trim().min(1).max(255),
        kind: z.enum(["income", "expense"]),
        amount: moneySchema,
        count: z.number().int().min(2).max(360),
        firstDueOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      })
      .safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: { code: "VALIDATION_ERROR" } });
    }

    const planId = randomUUID();
    await sql.begin(async (tx) => {
      for (let index = 0; index < parsed.data.count; index += 1) {
        await tx`
          INSERT INTO transactions (
            family_id, created_by, kind, status, source_type, source_id,
            installment_number, installments_count, description, amount,
            occurred_on, affects_balance, notes
          ) VALUES (
            ${request.auth.familyId}, ${request.auth.userId}, ${parsed.data.kind},
            'planned', 'installment_plan', ${planId}, ${index + 1}, ${parsed.data.count},
            ${`${parsed.data.name} · Parcela ${index + 1}/${parsed.data.count}`},
            ${parsed.data.amount},
            (${parsed.data.firstDueOn}::date + (${index} * INTERVAL '1 month'))::date,
            false, ${parsed.data.name}
          )
        `;
      }
    });
    return reply.code(201).send({
      data: { id: planId, name: parsed.data.name, count: parsed.data.count },
    });
  });

  app.get("/api/v1/transactions", async (request, reply) => {
    const query = z
      .object({ month: monthSchema.optional() })
      .safeParse(request.query);
    if (!query.success) {
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "Informe o mês no formato AAAA-MM.",
        },
      });
    }

    const familyId = request.auth.familyId;
    if (query.data.month) {
      const month = query.data.month;
      const [year, monthNumber] = month.split("-").map(Number);
      const monthStart = `${month}-01`;
      const monthEndYear = monthNumber === 12 ? year + 1 : year;
      const monthEndNumber = monthNumber === 12 ? 1 : monthNumber + 1;
      const monthEnd = `${String(monthEndYear).padStart(4, "0")}-${String(monthEndNumber).padStart(2, "0")}-01`;

      const [
        transactions,
        installments,
        subscriptions,
        recurrences,
        debts,
        debtPayments,
      ] = await Promise.all([
        sql<MonthlyEntry[]>`
          SELECT
            t.id::text AS id,
            CASE
              WHEN t.source_type = 'invoice_payment' THEN 'invoice_payment'
              WHEN t.source_type = 'card_purchase' OR t.card_purchase_id IS NOT NULL THEN 'card_purchase'
              ELSE 'transaction'
            END::text AS entry_type,
            t.kind,
            t.status,
            t.description,
            t.amount::text AS amount,
            t.occurred_on::text AS occurred_on,
            c.name AS category_name,
            card.name AS card_name,
            t.installment_number,
            t.installments_count,
            CASE
              WHEN t.installment_number IS NOT NULL THEN t.source_id::text
              ELSE NULL::text
            END AS installment_group_id,
            NULL::text AS due_on,
            t.source_type,
            t.subscription_id::text AS subscription_id,
            t.recurrence_id::text AS recurrence_id,
            t.debt_id::text AS debt_id
          FROM transactions t
          LEFT JOIN categories c ON c.id = t.category_id
          LEFT JOIN card_purchases purchase
            ON purchase.id = COALESCE(t.card_purchase_id, t.source_id)
          LEFT JOIN credit_cards card ON card.id = purchase.credit_card_id
          WHERE t.family_id = ${familyId}
            AND t.deleted_at IS NULL
            AND t.status IN ('confirmed', 'planned')
            AND t.occurred_on >= ${monthStart}::date
            AND t.occurred_on < ${monthEnd}::date
            AND NOT (
              (t.source_type = 'card_purchase' OR t.card_purchase_id IS NOT NULL)
              AND EXISTS (
                SELECT 1 FROM card_installments ci
                WHERE ci.purchase_id = COALESCE(t.card_purchase_id, t.source_id)
              )
            )
            AND NOT (
              t.source_type = 'invoice_payment'
              AND EXISTS (
                SELECT 1 FROM card_installments ci
                WHERE ci.invoice_id = t.invoice_id
              )
            )
        `,
        sql<MonthlyEntry[]>`
          SELECT
            ci.id::text AS id,
            'card_installment'::text AS entry_type,
            'expense'::text AS kind,
            NULL::text AS recurrence_id,
            NULL::text AS debt_id,
            CASE
              WHEN payment.paid_on IS NOT NULL OR ci.status = 'paid' THEN 'confirmed'
              WHEN ci.status = 'anticipated' THEN 'anticipated'
              ELSE 'planned'
            END::text AS status,
            purchase.description,
            ci.amount::text AS amount,
            COALESCE(
              payment.paid_on,
              (ci.anticipated_at AT TIME ZONE 'America/Sao_Paulo')::date,
              ci.due_date
            )::text AS occurred_on,
            category.name AS category_name,
            card.name AS card_name,
            ci.installment_number,
            purchase.installments_count,
            purchase.id::text AS installment_group_id,
            ci.due_date::text AS due_on,
            'card'::text AS source_type,
            NULL::text AS subscription_id,
            NULL::text AS recurrence_id,
            NULL::text AS debt_id
          FROM card_installments ci
          JOIN card_purchases purchase ON purchase.id = ci.purchase_id
          JOIN credit_cards card ON card.id = purchase.credit_card_id
          LEFT JOIN categories category ON category.id = purchase.category_id
          LEFT JOIN LATERAL (
            SELECT payment.paid_on
            FROM invoice_payments payment
            WHERE payment.invoice_id = ci.invoice_id AND payment.status = 'paid'
            ORDER BY payment.paid_on DESC, payment.created_at DESC
            LIMIT 1
          ) payment ON true
          WHERE purchase.family_id = ${familyId}
            AND purchase.status <> 'cancelled'
            AND ci.status <> 'cancelled'
            AND COALESCE(
              payment.paid_on,
              (ci.anticipated_at AT TIME ZONE 'America/Sao_Paulo')::date,
              ci.due_date
            ) >= ${monthStart}::date
            AND COALESCE(
              payment.paid_on,
              (ci.anticipated_at AT TIME ZONE 'America/Sao_Paulo')::date,
              ci.due_date
            ) < ${monthEnd}::date
        `,
        sql<SubscriptionSchedule[]>`
          SELECT
            s.id::text AS id,
            s.name,
            s.amount::text AS amount,
            s.periodicity,
            s.next_charge_on::text AS next_charge_on,
            category.name AS category_name
          FROM subscriptions s
          LEFT JOIN categories category ON category.id = s.category_id
          WHERE s.family_id = ${familyId}
            AND s.status = 'active'
            AND s.next_charge_on < ${monthEnd}::date
        `,
        sql<TransactionRecurrence[]>`
          SELECT
            recurrence.id::text AS id,
            recurrence.name,
            recurrence.kind,
            recurrence.amount::text AS amount,
            recurrence.business_day_number,
            recurrence.starts_on::text AS starts_on,
            recurrence.category_id::text AS category_id
          FROM transaction_recurrences recurrence
          WHERE recurrence.family_id = ${familyId}
            AND recurrence.status = 'active'
            AND recurrence.starts_on < ${monthEnd}::date
        `,
        sql<DebtSchedule[]>`
      SELECT
        d.id::text AS id,
        d.name,
        d.monthly_payment::text AS monthly_payment,
        d.due_day,
        (d.created_at AT TIME ZONE 'America/Sao_Paulo')::date::text AS created_on
      FROM debts d
      WHERE d.family_id = ${familyId}
        AND d.status = 'active'
        AND d.monthly_payment IS NOT NULL
        AND d.monthly_payment > 0
        AND d.due_day IS NOT NULL
        AND d.current_balance > 0
        AND (d.created_at AT TIME ZONE 'America/Sao_Paulo')::date < ${monthEnd}::date
    `,
        sql<MonthlyEntry[]>`
      SELECT
        dp.id::text AS id,
        'debt_payment'::text AS entry_type,
        'expense'::text AS kind,
        'confirmed'::text AS status,
        d.name AS description,
        dp.amount::text AS amount,
        dp.paid_on::text AS occurred_on,
        NULL::text AS category_name,
        NULL::text AS card_name,
        NULL::integer AS installment_number,
        NULL::integer AS installments_count,
        NULL::text AS installment_group_id,
        NULL::text AS due_on,
        'debt'::text AS source_type,
        NULL::text AS subscription_id,
        NULL::text AS recurrence_id,
        d.id::text AS debt_id
      FROM debt_payments dp
      JOIN debts d ON d.id = dp.debt_id
      WHERE d.family_id = ${familyId}
        AND dp.transaction_id IS NULL
        AND dp.paid_on >= ${monthStart}::date
        AND dp.paid_on < ${monthEnd}::date
    `,
      ]);

      const paidDebtIds = new Set([
        ...transactions
          .filter((entry) => entry.debt_id)
          .map((entry) => entry.debt_id as string),
        ...debtPayments.map((entry) => entry.debt_id as string),
      ]);

      const projectedDebts = debts.flatMap((debt): MonthlyEntry[] => {
        const occurredOn = debtOccurrenceDate(year, monthNumber, debt.due_day);
        if (occurredOn < debt.created_on || paidDebtIds.has(debt.id)) return [];
        return [
          {
            id: `${debt.id}:${occurredOn}`,
            entry_type: "debt",
            kind: "expense",
            status: "planned",
            description: debt.name,
            amount: debt.monthly_payment,
            occurred_on: occurredOn,
            category_name: null,
            card_name: null,
            installment_number: null,
            installments_count: null,
            installment_group_id: null,
            due_on: null,
            source_type: "debt",
            subscription_id: null,
            recurrence_id: null,
            debt_id: debt.id,
          },
        ];
      });

      const existingSubscriptionOccurrences = new Set(
        transactions
          .filter((entry) => entry.subscription_id)
          .map(
            (entry) =>
              `${entry.subscription_id}:${entry.occurred_on.slice(0, 10)}`,
          ),
      );
      const projectedSubscriptions = subscriptions.flatMap(
        (subscription): MonthlyEntry[] => {
          return subscriptionOccurrenceDates(subscription, month)
            .filter(
              (occurredOn) =>
                !existingSubscriptionOccurrences.has(
                  `${subscription.id}:${occurredOn}`,
                ),
            )
            .map((occurredOn) => ({
              id: `${subscription.id}:${occurredOn}`,
              entry_type: "subscription",
              kind: "expense",
              status: "planned",
              description: subscription.name,
              amount: subscription.amount,
              occurred_on: occurredOn,
              category_name: subscription.category_name,
              card_name: null,
              installment_number: null,
              installments_count: null,
              installment_group_id: null,
              due_on: null,
              source_type: "subscription",
              subscription_id: subscription.id,
              recurrence_id: null,
              debt_id: null,
            }));
        },
      );

      const existingRecurrenceOccurrences = new Set(
        transactions
          .filter((entry) => entry.recurrence_id)
          .map(
            (entry) =>
              `${entry.recurrence_id}:${entry.occurred_on.slice(0, 10)}`,
          ),
      );
      const projectedRecurrences = recurrences.flatMap(
        (recurrence): MonthlyEntry[] => {
          const occurredOn = nthRioBusinessDay(
            year,
            monthNumber,
            recurrence.business_day_number,
          );
          if (
            occurredOn < recurrence.starts_on ||
            existingRecurrenceOccurrences.has(`${recurrence.id}:${occurredOn}`)
          ) {
            return [];
          }
          return [
            {
              id: `${recurrence.id}:${occurredOn}`,
              entry_type: "recurrence",
              kind: recurrence.kind,
              status: "planned",
              description: recurrence.name,
              amount: recurrence.amount,
              occurred_on: occurredOn,
              category_name: null,
              card_name: null,
              installment_number: null,
              installments_count: null,
              installment_group_id: null,
              due_on: null,
              source_type: "recurrence",
              subscription_id: null,
              recurrence_id: recurrence.id,
              debt_id: null,
            },
          ];
        },
      );

      const data = [
        ...transactions,
        ...installments,
        ...debtPayments,
        ...projectedSubscriptions,
        ...projectedRecurrences,
        ...projectedDebts,
      ].sort((left, right) =>
        left.occurred_on.localeCompare(right.occurred_on),
      );
      return reply.send({ data });
    }

    const rows = await sql`
      SELECT t.*, c.name AS category_name
      FROM transactions t
      LEFT JOIN categories c ON c.id = t.category_id
      WHERE t.family_id = ${familyId} AND t.deleted_at IS NULL
      ORDER BY t.occurred_on DESC, t.created_at DESC
      LIMIT 500
    `;
    return reply.send({ data: rows });
  });

  app.post("/api/v1/transactions", async (request, reply) => {
    const parsed = transactionSchema.safeParse(request.body);
    if (!parsed.success)
      return reply.code(400).send({
        error: { code: "VALIDATION_ERROR", details: parsed.error.flatten() },
      });

    const data = parsed.data;
    const familyId = request.auth.familyId;
    const userId = request.auth.userId;
    const paidOn = data.status === "confirmed" ? data.occurredOn : null;

    const created = await sql.begin(async (tx) => {
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO transactions (
          family_id, created_by, category_id, kind, status, source_type,
          description, amount, occurred_on, affects_balance, paid_on, notes
        ) VALUES (
          ${familyId}, ${userId}, ${data.categoryId ?? null}, ${data.kind}, ${data.status},
          'manual', ${data.description}, ${data.amount}, ${data.occurredOn},
          ${data.status === "confirmed"}, ${paidOn}, ${data.notes ?? null}
        ) RETURNING *
      `;

      if (data.status === "confirmed") {
        await applyBalanceDelta(
          tx,
          familyId,
          userId,
          row.id,
          null,
          data.kind === "income" ? data.amount : `-${data.amount}`,
          data.description,
          data.occurredOn,
        );
      }
      return row;
    });
    return reply.code(201).send({ data: created });
  });

  app.patch("/api/v1/transactions/:id", async (request, reply) => {
    const params = z.object({ id: z.uuid() }).safeParse(request.params);
    const parsed = transactionUpdateSchema.safeParse(request.body);
    if (!params.success || !parsed.success) {
      return reply.code(400).send({ error: { code: "VALIDATION_ERROR" } });
    }

    const result = await sql.begin(async (tx) => {
      const [transaction] = await tx<
        {
          id: string;
          source_type: string;
          kind: "income" | "expense";
          status: string;
          amount: string;
          description: string;
          occurred_on: string;
          category_id: string | null;
          notes: string | null;
          affects_balance: boolean;
        }[]
      >`
        SELECT id, source_type, kind, status, amount::text, description,
               occurred_on::text, category_id, notes, affects_balance
        FROM transactions
        WHERE id = ${params.data.id} AND family_id = ${request.auth.familyId}
          AND deleted_at IS NULL
        FOR UPDATE
      `;
      if (!transaction) return "NOT_FOUND" as const;
      if (transaction.source_type !== "manual") return "NOT_EDITABLE" as const;

      const next = {
        kind: parsed.data.kind ?? transaction.kind,
        status: parsed.data.status ?? transaction.status,
        amount: parsed.data.amount ?? transaction.amount,
        description: parsed.data.description ?? transaction.description,
        occurredOn: parsed.data.occurredOn ?? transaction.occurred_on,
        categoryId:
          parsed.data.categoryId === undefined
            ? transaction.category_id
            : parsed.data.categoryId,
        notes:
          parsed.data.notes === undefined
            ? transaction.notes
            : parsed.data.notes,
      };

      if (transaction.status === "confirmed" && transaction.affects_balance) {
        await applyBalanceDelta(
          tx,
          request.auth.familyId,
          request.auth.userId,
          transaction.id,
          null,
          transaction.kind === "income"
            ? `-${transaction.amount}`
            : transaction.amount,
          `Estorno de edição: ${transaction.description}`,
          transaction.occurred_on,
        );
      }

      const [updated] = await tx`
        UPDATE transactions
        SET kind = ${next.kind},
            status = ${next.status},
            amount = ${next.amount},
            description = ${next.description},
            occurred_on = ${next.occurredOn},
            category_id = ${next.categoryId},
            notes = ${next.notes},
            paid_on = CASE WHEN ${next.status} = 'confirmed' THEN ${next.occurredOn}::date ELSE NULL END,
            affects_balance = (${next.status} = 'confirmed'),
            updated_at = NOW()
        WHERE id = ${transaction.id}
        RETURNING *
      `;

      if (next.status === "confirmed") {
        await applyBalanceDelta(
          tx,
          request.auth.familyId,
          request.auth.userId,
          transaction.id,
          null,
          next.kind === "income" ? next.amount : `-${next.amount}`,
          next.description,
          next.occurredOn,
        );
      }
      return updated;
    });

    if (result === "NOT_FOUND") {
      return reply.code(404).send({
        error: { code: "NOT_FOUND", message: "Lançamento não encontrado." },
      });
    }
    if (result === "NOT_EDITABLE") {
      return reply.code(409).send({
        error: {
          code: "NOT_EDITABLE",
          message:
            "Gerencie parcelas, recorrências e assinaturas no módulo de origem.",
        },
      });
    }
    return reply.send({ data: result });
  });

  app.post("/api/v1/transactions/:id/confirm", async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const familyId = request.auth.familyId;
    const userId = request.auth.userId;

    const updated = await sql
      .begin(async (tx) => {
        const [transaction] = await tx<
          {
            id: string;
            kind: "income" | "expense";
            status: string;
            amount: string;
            description: string;
            occurred_on: string;
          }[]
        >`
        SELECT id, kind, status, amount::text, description, occurred_on::text
        FROM transactions
        WHERE id = ${id} AND family_id = ${familyId} AND deleted_at IS NULL
        FOR UPDATE
      `;
        if (!transaction) throw new Error("NOT_FOUND");
        if (transaction.status === "confirmed") return transaction;
        if (transaction.status === "cancelled") throw new Error("CANCELLED");

        await tx`
        UPDATE transactions SET status = 'confirmed', paid_on = occurred_on, affects_balance = true, updated_at = NOW()
        WHERE id = ${id}
      `;
        await applyBalanceDelta(
          tx,
          familyId,
          userId,
          id,
          null,
          transaction.kind === "income"
            ? transaction.amount
            : `-${transaction.amount}`,
          transaction.description,
          transaction.occurred_on,
        );
        return transaction;
      })
      .catch((error: unknown) => {
        if (error instanceof Error && error.message === "NOT_FOUND")
          return null;
        if (error instanceof Error && error.message === "CANCELLED")
          throw error;
        throw error;
      });

    if (!updated)
      return reply.code(404).send({
        error: { code: "NOT_FOUND", message: "Transação não encontrada." },
      });
    return reply.send({ data: updated });
  });

  app.post(
    "/api/v1/transaction-recurrences/:id/confirm",
    async (request, reply) => {
      const params = z.object({ id: z.uuid() }).safeParse(request.params);
      const body = z
        .object({ occurredOn: dateKeySchema })
        .safeParse(request.body);
      if (!params.success || !body.success) {
        return reply.code(400).send({ error: { code: "VALIDATION_ERROR" } });
      }

      const familyId = request.auth.familyId;
      const userId = request.auth.userId;
      const [year, month] = body.data.occurredOn.split("-").map(Number);
      const confirmed = await sql
        .begin(async (tx) => {
          const [recurrence] = await tx<
            {
              id: string;
              category_id: string | null;
              name: string;
              kind: "income" | "expense";
              amount: string;
              business_day_number: number;
              starts_on: string;
            }[]
          >`
        SELECT id, category_id, name, kind, amount::text,
               business_day_number, starts_on::text
        FROM transaction_recurrences
        WHERE id = ${params.data.id} AND family_id = ${familyId}
        FOR UPDATE
      `;
          if (!recurrence) throw new Error("NOT_FOUND");
          if (
            body.data.occurredOn < recurrence.starts_on ||
            nthRioBusinessDay(year, month, recurrence.business_day_number) !==
              body.data.occurredOn
          ) {
            throw new Error("INVALID_OCCURRENCE");
          }

          const [existing] = await tx<{ id: string }[]>`
        SELECT id
        FROM transactions
        WHERE recurrence_id = ${recurrence.id}
          AND occurred_on = ${body.data.occurredOn}::date
          AND deleted_at IS NULL
        FOR UPDATE
      `;
          if (existing) return existing;

          const [transaction] = await tx<{ id: string }[]>`
        INSERT INTO transactions (
          family_id, created_by, category_id, kind, status, source_type,
          source_id, recurrence_id, description, amount, occurred_on,
          affects_balance, paid_on
        ) VALUES (
          ${familyId}, ${userId}, ${recurrence.category_id}, ${recurrence.kind},
          'confirmed', 'recurrence', ${recurrence.id}, ${recurrence.id},
          ${recurrence.name}, ${recurrence.amount}, ${body.data.occurredOn},
          true, ${body.data.occurredOn}
        )
        RETURNING id
      `;
          await applyBalanceDelta(
            tx,
            familyId,
            userId,
            transaction.id,
            null,
            recurrence.kind === "income"
              ? recurrence.amount
              : `-${recurrence.amount}`,
            recurrence.name,
            body.data.occurredOn,
          );
          return transaction;
        })
        .catch((error: unknown) => {
          if (error instanceof Error && error.message === "NOT_FOUND")
            return null;
          if (error instanceof Error && error.message === "INVALID_OCCURRENCE")
            return false;
          throw error;
        });

      if (confirmed === false) {
        return reply.code(400).send({
          error: {
            code: "VALIDATION_ERROR",
            message: "A data não corresponde a um dia útil previsto.",
          },
        });
      }
      if (!confirmed) {
        return reply.code(404).send({
          error: { code: "NOT_FOUND", message: "Recorrência não encontrada." },
        });
      }
      return reply.send({ data: confirmed });
    },
  );

  app.delete("/api/v1/transactions/:id", async (request, reply) => {
    const { id } = z.object({ id: z.uuid() }).parse(request.params);
    const familyId = request.auth.familyId;
    const userId = request.auth.userId;

    const deleted = await sql.begin(async (tx) => {
      const [transaction] = await tx<
        {
          id: string;
          source_type: string;
          kind: "income" | "expense";
          status: string;
          amount: string;
          description: string;
          occurred_on: string;
        }[]
      >`
        SELECT id, source_type, kind, status, amount::text, description, occurred_on::text
        FROM transactions
        WHERE id = ${id} AND family_id = ${familyId} AND deleted_at IS NULL
        FOR UPDATE
      `;
      if (!transaction) return null;
      if (transaction.source_type !== "manual") return "NOT_EDITABLE" as const;

      await tx`
        UPDATE transactions
        SET deleted_at = NOW(), status = 'cancelled', updated_at = NOW()
        WHERE id = ${id}
      `;
      if (transaction.status === "confirmed") {
        await applyBalanceDelta(
          tx,
          familyId,
          userId,
          id,
          null,
          transaction.kind === "income"
            ? `-${transaction.amount}`
            : transaction.amount,
          `Estorno: ${transaction.description}`,
          transaction.occurred_on,
        );
      }
      return transaction;
    });
    if (deleted === "NOT_EDITABLE") {
      return reply.code(409).send({
        error: {
          code: "NOT_EDITABLE",
          message:
            "Gerencie parcelas, recorrências e assinaturas no módulo de origem.",
        },
      });
    }
    if (!deleted)
      return reply.code(404).send({
        error: { code: "NOT_FOUND", message: "Transação não encontrada." },
      });
    return reply.code(204).send();
  });
}

function subscriptionOccurrenceDates(
  subscription: SubscriptionSchedule,
  month: string,
): string[] {
  const [year, monthNumber] = month.split("-").map(Number);
  const [anchorYear, anchorMonth, anchorDay] = subscription.next_charge_on
    .slice(0, 10)
    .split("-")
    .map(Number);
  const monthStart = Date.UTC(year, monthNumber - 1, 1);
  const monthEnd = Date.UTC(year, monthNumber, 1);
  const anchor = Date.UTC(anchorYear, anchorMonth - 1, anchorDay);

  if (subscription.periodicity === "weekly") {
    if (anchor >= monthEnd) return [];
    const daysUntilMonth = Math.max(0, (monthStart - anchor) / 86_400_000);
    const weeksUntilMonth = Math.ceil(daysUntilMonth / 7);
    const occurrences: string[] = [];
    for (
      let occurrence = anchor + weeksUntilMonth * 7 * 86_400_000;
      occurrence < monthEnd;
      occurrence += 7 * 86_400_000
    ) {
      occurrences.push(new Date(occurrence).toISOString().slice(0, 10));
    }
    return occurrences;
  }

  if (subscription.periodicity === "monthly") {
    if (anchor >= monthEnd) return [];
    const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    const occurrence = Date.UTC(
      year,
      monthNumber - 1,
      Math.min(anchorDay, lastDay),
    );
    return occurrence >= anchor
      ? [new Date(occurrence).toISOString().slice(0, 10)]
      : [];
  }

  if (subscription.periodicity === "yearly") {
    if (monthNumber !== anchorMonth || year < anchorYear) return [];
    const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
    const occurrence = Date.UTC(
      year,
      monthNumber - 1,
      Math.min(anchorDay, lastDay),
    );
    return occurrence >= anchor
      ? [new Date(occurrence).toISOString().slice(0, 10)]
      : [];
  }

  throw new Error(
    `Periodicidade de assinatura não suportada: ${subscription.periodicity}`,
  );
}

async function applyBalanceDelta(
  tx: TransactionSql,
  familyId: string,
  userId: string,
  transactionId: string,
  invoicePaymentId: string | null,
  amountDelta: string,
  description: string,
  occurredOn: string,
): Promise<void> {
  const [balance] = await tx<{ confirmed_balance: string; version: number }[]>`
    SELECT confirmed_balance::text, version
    FROM balance_state
    WHERE family_id = ${familyId}
    FOR UPDATE
  `;
  if (!balance) throw new Error("BALANCE_NOT_FOUND");

  const [entry] = await tx<{ balance_after: string }[]>`
    SELECT (confirmed_balance + (${amountDelta}::numeric))::text AS balance_after
    FROM balance_state
    WHERE family_id = ${familyId}
  `;

  await tx`
    UPDATE balance_state
    SET confirmed_balance = ${entry.balance_after}, version = version + 1, updated_at = NOW()
    WHERE family_id = ${familyId}
  `;
  await tx`
    INSERT INTO balance_ledger (
      family_id, transaction_id, invoice_payment_id, kind, amount_delta,
      balance_after, description, occurred_at, created_by
    ) VALUES (
      ${familyId}, ${transactionId}, ${invoicePaymentId},
      ${amountDelta.startsWith("-") ? "expense_confirmed" : "income_confirmed"},
      ${amountDelta}, ${entry.balance_after}, ${description},
      (${occurredOn}::date)::timestamp AT TIME ZONE 'America/Sao_Paulo',
      ${userId}
    )
  `;
}
