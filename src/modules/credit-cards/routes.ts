import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { TransactionSql } from 'postgres';
import { sql } from '../../shared/database/client';
import { requireAuth } from '../../shared/auth/middleware';
import { moneyToCents } from '../../shared/http/decimal';

const moneySchema = z.string().regex(/^\d+(?:\.\d{1,2})?$/);

export async function creditCardRoutes(app: FastifyInstance): Promise<void> {
  app.addHook('preHandler', requireAuth);

  app.get('/api/v1/credit-cards', async (request, reply) => {
    const familyId = request.auth.familyId;
    const cards = await sql`
      SELECT c.*,
             COALESCE((
               SELECT SUM(i.total_amount - i.paid_amount)
               FROM card_invoices i
               WHERE i.credit_card_id = c.id AND i.status <> 'paid'
             ), 0)::text AS used_amount
      FROM credit_cards c
      WHERE c.family_id = ${familyId} AND c.deleted_at IS NULL
      ORDER BY c.name
    `;
    return reply.send({ data: cards });
  });

  app.post('/api/v1/credit-cards', async (request, reply) => {
    const schema = z.object({
      name: z.string().trim().min(1).max(100),
      creditLimit: moneySchema,
      closingDay: z.number().int().min(1).max(31),
      dueDay: z.number().int().min(1).max(31),
      bestPurchaseDay: z.number().int().min(1).max(31).optional(),
      lastFourDigits: z.string().regex(/^\d{4}$/).optional(),
      color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).optional(),
    });
    const parsed = schema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR', details: parsed.error.flatten() } });

    const data = parsed.data;
    const [card] = await sql`
      INSERT INTO credit_cards (
        family_id, name, last_four_digits, credit_limit, closing_day, due_day, best_purchase_day, color
      ) VALUES (
        ${request.auth.familyId}, ${data.name}, ${data.lastFourDigits ?? null},
        ${data.creditLimit}, ${data.closingDay}, ${data.dueDay},
        ${data.bestPurchaseDay ?? null}, ${data.color ?? null}
      ) RETURNING *
    `;
    return reply.code(201).send({ data: card });
  });

  app.post('/api/v1/credit-cards/:id/purchases', async (request, reply) => {
    const params = z.object({ id: z.uuid() }).safeParse(request.params);
    const schema = z.object({
      description: z.string().trim().min(1).max(500),
      amount: moneySchema,
      purchaseDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      installments: z.number().int().min(1).max(48).default(1),
      categoryId: z.uuid().optional(),
    });
    const parsed = schema.safeParse(request.body);
    if (!params.success || !parsed.success) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR' } });

    const familyId = request.auth.familyId;
    const userId = request.auth.userId;
    const data = parsed.data;

    const purchase = await sql.begin(async (tx) => {
      const [card] = await tx<{ id: string; closing_day: number; due_day: number }[]>`
        SELECT id, closing_day, due_day FROM credit_cards
        WHERE id = ${params.data.id} AND family_id = ${familyId} AND deleted_at IS NULL
        FOR UPDATE
      `;
      if (!card) throw new Error('CARD_NOT_FOUND');

      const [purchaseRow] = await tx<{ id: string }[]>`
        INSERT INTO card_purchases (
          family_id, credit_card_id, created_by, category_id, description,
          total_amount, purchase_date, installments_count
        ) VALUES (
          ${familyId}, ${card.id}, ${userId}, ${data.categoryId ?? null},
          ${data.description}, ${data.amount}, ${data.purchaseDate}, ${data.installments}
        ) RETURNING id
      `;

      await tx`
        INSERT INTO transactions (
          family_id, created_by, category_id, kind, status, source_type, source_id,
          description, amount, occurred_on, affects_balance, card_purchase_id
        ) VALUES (
          ${familyId}, ${userId}, ${data.categoryId ?? null}, 'expense', 'confirmed',
          'card_purchase', ${purchaseRow.id}, ${data.description}, ${data.amount},
          ${data.purchaseDate}, false, ${purchaseRow.id}
        )
      `;

      const totalCents = moneyToCents(data.amount);
      const baseCents = Math.floor(totalCents / data.installments);
      const remainder = totalCents - baseCents * data.installments;

      for (let index = 1; index <= data.installments; index += 1) {
        const cents = baseCents + (index <= remainder ? 1 : 0);
        const amount = `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, '0')}`;
        const dueDate = calculateDueDate(card, data.purchaseDate, index - 1);
        const month = dueDate.slice(0, 7);

        const [invoice] = await tx<{ id: string }[]>`
          INSERT INTO card_invoices (
            family_id, credit_card_id, reference_month, status, closing_date, due_date, total_amount
          ) VALUES (
            ${familyId}, ${card.id}, ${month}, 'open',
            ${dueDate}, ${dueDate}, ${amount}
          )
          ON CONFLICT (credit_card_id, reference_month)
          DO UPDATE SET total_amount = card_invoices.total_amount + EXCLUDED.total_amount
          RETURNING id
        `;
        await tx`
          INSERT INTO card_installments (purchase_id, invoice_id, installment_number, amount, due_date)
          VALUES (${purchaseRow.id}, ${invoice.id}, ${index}, ${amount}, ${dueDate})
        `;
      }
      return purchaseRow;
    }).catch((error: unknown) => {
      if (error instanceof Error && error.message === 'CARD_NOT_FOUND') return null;
      throw error;
    });

    if (!purchase) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Cartão não encontrado.' } });
    return reply.code(201).send({ data: purchase });
  });

  app.get('/api/v1/credit-cards/:id/invoices', async (request, reply) => {
    const params = z.object({ id: z.uuid() }).safeParse(request.params);
    if (!params.success) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR' } });
    const invoices = await sql`
      SELECT * FROM card_invoices
      WHERE credit_card_id = ${params.data.id} AND family_id = ${request.auth.familyId}
      ORDER BY reference_month DESC
    `;
    return reply.send({ data: invoices });
  });

  app.post('/api/v1/invoices/:id/pay', async (request, reply) => {
    const params = z.object({ id: z.uuid() }).safeParse(request.params);
    const body = z.object({ paidOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).safeParse(request.body);
    if (!params.success || !body.success) return reply.code(400).send({ error: { code: 'VALIDATION_ERROR' } });

    const familyId = request.auth.familyId;
    const userId = request.auth.userId;
    const paidOn = body.data.paidOn ?? new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Sao_Paulo',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const paid = await sql.begin(async (tx) => {
      const [invoice] = await tx<{ id: string; total_amount: string; paid_amount: string; status: string }[]>`
        SELECT id, total_amount::text, paid_amount::text, status
        FROM card_invoices
        WHERE id = ${params.data.id} AND family_id = ${familyId}
        FOR UPDATE
      `;
      if (!invoice) throw new Error('NOT_FOUND');
      if (invoice.status === 'paid') throw new Error('ALREADY_PAID');

      const [amountRow] = await tx<{ remaining: string }[]>`
        SELECT (total_amount - paid_amount)::text AS remaining
        FROM card_invoices
        WHERE id = ${invoice.id}
      `;
      const amount = amountRow.remaining;

      const [payment] = await tx<{ id: string }[]>`
        INSERT INTO invoice_payments (family_id, invoice_id, paid_by, amount, paid_on)
        VALUES (${familyId}, ${invoice.id}, ${userId}, ${amount}, ${paidOn})
        RETURNING id
      `;
      await tx`
        UPDATE card_invoices
        SET status = 'paid', paid_amount = total_amount
        WHERE id = ${invoice.id}
      `;
      await tx`
        UPDATE card_installments SET status = 'paid', paid_at = NOW()
        WHERE invoice_id = ${invoice.id}
      `;
      await tx`
        INSERT INTO transactions (
          family_id, created_by, kind, status, source_type, source_id,
          description, amount, occurred_on, affects_balance, paid_on, invoice_id
        ) VALUES (
          ${familyId}, ${userId}, 'expense', 'confirmed', 'invoice_payment',
          ${payment.id}, 'Pagamento de fatura', ${amount}, ${paidOn}, true, ${paidOn}, ${invoice.id}
        )
      `;
      await applyInvoiceBalanceDelta(tx, familyId, userId, payment.id, amount, paidOn);
      return payment;
    }).catch((error: unknown) => {
      if (error instanceof Error && error.message === 'NOT_FOUND') return null;
      if (error instanceof Error && error.message === 'ALREADY_PAID') throw error;
      throw error;
    });

    if (!paid) return reply.code(404).send({ error: { code: 'NOT_FOUND', message: 'Fatura não encontrada.' } });
    return reply.send({ data: paid });
  });
}

function calculateDueDate(card: { due_day: number }, purchaseDate: string, offset: number): string {
  const date = new Date(`${purchaseDate}T12:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  date.setUTCDate(card.due_day);
  return date.toISOString().slice(0, 10);
}

async function applyInvoiceBalanceDelta(
  tx: TransactionSql,
  familyId: string,
  userId: string,
  paymentId: string,
  amount: string,
  paidOn: string,
): Promise<void> {
  const [entry] = await tx<{ balance_after: string }[]>`
    SELECT (confirmed_balance - ${amount}::numeric)::text AS balance_after
    FROM balance_state
    WHERE family_id = ${familyId}
    FOR UPDATE
  `;
  await tx`
    UPDATE balance_state
    SET confirmed_balance = ${entry.balance_after}, version = version + 1, updated_at = NOW()
    WHERE family_id = ${familyId}
  `;
  await tx`
    INSERT INTO balance_ledger (
      family_id, invoice_payment_id, kind, amount_delta, balance_after,
      description, occurred_at, created_by
    ) VALUES (
      ${familyId}, ${paymentId}, 'invoice_payment', ${`-${amount}`},
      ${entry.balance_after}, 'Pagamento de fatura',
      (${paidOn}::date)::timestamp AT TIME ZONE 'America/Sao_Paulo', ${userId}
    )
  `;
}
