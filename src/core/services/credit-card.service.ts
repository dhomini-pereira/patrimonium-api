import { inject, injectable } from "tsyringe";
import type { CreditCardModel } from "@/infra/database/models/credit-card.model";
import type { CreditCardInvoiceModel } from "@/infra/database/models/credit-card-invoice.model";
import type { TransactionManager } from "@/infra/database/transaction";
import { BadRequestError } from "../errors/bad-request.error";
import { NotFoundError } from "../errors/not-found.error";
import type { AccountRepository } from "../repositories/account.repo";
import type { CreditCardRepository } from "../repositories/credit-card.repo";
import type { TransactionRepository } from "../repositories/transaction.repo";

@injectable()
export class CreditCardService {
  constructor(
    @inject("CreditCardRepository") private creditCardRepository: CreditCardRepository,
    @inject("TransactionManager") private transactionManager: TransactionManager,
  ) { }

  private toDTO(c: typeof CreditCardModel.$inferSelect, usedAmount = 0) {
    const limit = Number(c.cardLimit);
    return {
      id: c.id,
      name: c.name,
      limit,
      closingDay: c.closingDay,
      dueDay: c.dueDay,
      bestPurchaseDay:
        c.bestPurchaseDay ?? (c.closingDay >= 31 ? 1 : c.closingDay + 1),
      color: c.color,
      usedAmount,
      availableLimit: limit - usedAmount,
    };
  }

  private toInvoiceDTO(inv: typeof CreditCardInvoiceModel.$inferSelect) {
    return {
      id: inv.id,
      creditCardId: inv.creditCardId,
      referenceMonth: inv.referenceMonth,
      total: Number(inv.total),
      paid: inv.paid,
      paidAt: inv.paidAt ? new Date(inv.paidAt).toISOString() : null,
      paidWithAccountId: inv.paidWithAccountId,
      paidAmount: Number(inv.paidAmount ?? 0),
    };
  }

  async getAll(userId: string) {
    const cards = await this.creditCardRepository.findAllByUser(userId);
    const result = [];

    for (const card of cards) {
      const used = await this.creditCardRepository.getUsedAmount(card.id);
      result.push(this.toDTO(card, used));
    }

    return result;
  }

  async create(userId: string, data: typeof CreditCardModel.$inferInsert) {
    const card = await this.creditCardRepository.create(userId, data);
    return this.toDTO(card, 0);
  }

  async update(id: string, userId: string, data: Partial<typeof CreditCardModel.$inferInsert>) {
    const card = await this.creditCardRepository.update(id, userId, data);

    if (!card) {
      throw new NotFoundError({
        reason: "Cartão não encontrado.",
        cause: "Cartão não encontrado.",
      });
    }

    const used = await this.creditCardRepository.getUsedAmount(id);

    return this.toDTO(card, used);
  }

  async delete(id: string, userId: string) {
    const card = await this.creditCardRepository.delete(id, userId);
    if (!card) {
      throw new NotFoundError({
        reason: "Cartão não encontrado.",
        cause: "Cartão não encontrado."
      });
    }
  }

  async getInvoices(cardId: string, userId: string) {
    const invoices = await this.creditCardRepository.findInvoicesByCard({
      cardId,
      userId
    });

    return invoices.map(this.toInvoiceDTO)
  }

  async payInvoice(invoiceId: string, userId: string, accountId: string) {
    const paid = await this.transactionManager.run(async (ctx) => {
      const creditCardRepository = ctx.resolve<CreditCardRepository>("CreditCardRepository");
      const accountRepository = ctx.resolve<AccountRepository>("AccountRepository");
      const transactionRepository = ctx.resolve<TransactionRepository>("TransactionRepository");

      const invoice = await creditCardRepository.getInvoiceWithCard(invoiceId, userId);

      if (!invoice) {
        throw new NotFoundError({
          reason: "Fatura não encontrada.",
          cause: invoiceId,
        });
      }

      const total = Number(invoice.total);

      if (invoice.paid && invoice.paidWithAccountId) {
        const oldPaidAmount = Number(invoice.paidAmount ?? total);

        await Promise.all([
          accountRepository.updateBalance(invoice.paidWithAccountId, oldPaidAmount),
          transactionRepository.deleteCreditCardInvoiceTransaction({
            accountId: invoice.paidWithAccountId,
            creditCardId: invoice.creditCardId,
            description: `Fatura ${invoice.referenceMonth}`,
            userId
          })
        ]);
      }

      await accountRepository.updateBalance(accountId, -total);

      const paid = await creditCardRepository.payInvoice({
        accountId,
        invoiceId,
        paidAmount: total,
        userId
      });

      const cardName = invoice.cardName ?? 'Cartão';
      const txDate = new Date().toISOString().slice(0, 10);
      await transactionRepository.create(userId, {
        accountId,
        categoryId: null,
        creditCardId: invoice.creditCardId,
        description: `Fatura ${cardName} (${invoice.referenceMonth});`,
        amount: total.toFixed(2),
        type: "expense",
        date: txDate,
        recurring: false,
        recurrence: null,
        nextDueDate: null,
        recurrenceCount: null,
        recurrenceCurrent: 0,
        recurrenceGroupId: null,
        installments: null,
        installmentCurrent: null,
        familyMemberId: null,
      });

      return paid;
    });

    return this.toInvoiceDTO(paid);
  }

  async unpayInvoice(invoiceId: string, userId: string) {
    const invoice = await this.transactionManager.run(async (ctx) => {
      const creditCardRepository = ctx.resolve<CreditCardRepository>("CreditCardRepository");
      const accountRepository = ctx.resolve<AccountRepository>("AccountRepository");
      const transactionRepository = ctx.resolve<TransactionRepository>("TransactionRepository");

      const invoice = await creditCardRepository.findInvoiceById(invoiceId, userId);

      if (!invoice) {
        throw new NotFoundError({
          reason: "Fatura não encontrada.",
          cause: invoiceId
        });
      }

      if (!invoice.paid) {
        throw new BadRequestError({
          reason: "Fatura não está paga.",
          cause: invoiceId
        });
      }

      const paidAmount = Number(invoice.paidAmount ?? invoice.total);

      if (invoice.paidWithAccountId) {
        await accountRepository.updateBalance(invoice.paidWithAccountId, paidAmount);
      }

      await transactionRepository.deleteCreditCardInvoiceTransaction({
        accountId: invoice.paidWithAccountId,
        creditCardId: invoice.creditCardId,
        description: `Fatura ${invoice.referenceMonth}`,
        userId: userId,
      });

      const unpaid = await this.creditCardRepository.unpayInvoice({
        invoiceId: invoiceId,
        userId: userId,
      });

      return unpaid;
    });

    return this.toInvoiceDTO(invoice);
  }

  static getInvoiceMonth(transactionDate: string, closingDay: number) {
    const d = new Date(`${transactionDate}T00:00:00Z`);

    const day = d.getUTCDate();
    let month = d.getUTCMonth();
    let year = d.getUTCFullYear();

    if (day > closingDay) {
      month += 1;
      if (month === 12) {
        month = 0;
        year += 1;
      }
    }

    return `${year}-${String(month + 1).padStart(2, '0')}`;
  }
}
