import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { orderRepo } from "@/repositories/order.repo";
import { createOrderWithACID } from "@/services/order.service";
import { txDb, DbTransaction } from "@/lib/db";

function makeDrizzleQueryError(opts: {
  constraint: string;
  detail: string;
  causeMessage: string;
}): Error {
  const cause = Object.assign(new Error(opts.causeMessage), {
    code: "23505",
    constraint: opts.constraint,
    detail: opts.detail,
  });

  // Matches Drizzle ORM 0.36 DrizzleQueryError shape: outer message contains full INSERT SQL
  // (including column "idempotency_key"), while .cause carries the Neon/PG error fields.
  const drizzleErr = new Error(
    'Failed query: insert into "orders" ("id", "order_number", "user_id", "department_id", "total_cents", "status", "approved_by_user_id", "rejection_reason", "notes", "idempotency_key") values (default, $1, $2, $3, $4, $5, $6, $7, $8, $9)'
  ) as Error & { cause: typeof cause };
  drizzleErr.cause = cause;
  return drizzleErr;
}

describe("Drizzle 0.36 Error Classification Regressions", () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.stubEnv("NODE_ENV", "test");
    process.env.ENABLE_MOCK_SERVICES = "true";
    process.env.MOCK_DATABASE = "false";
  });

  afterEach(() => {
    vi.restoreAllMocks();
    process.env = { ...originalEnv };
    vi.unstubAllEnvs();
  });

  it("retries orderNumber collision even when outer DrizzleQueryError SQL text contains idempotency_key", async () => {
    let insertAttempts = 0;
    const insertedOrder = {
      id: "60000000-0000-0000-0000-000000000099",
      orderNumber: "ORD-20261209-ABCDEF",
      userId: "30000000-0000-0000-0000-000000000001",
      departmentId: "10000000-0000-0000-0000-000000000001",
      totalCents: 7000,
      status: "APPROVED",
      approvedByUserId: null,
      rejectionReason: null,
      notes: null,
      idempotencyKey: "idem-retry-check-1",
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const fakeTx = {
      transaction: vi.fn(async (cb: (sp: unknown) => Promise<unknown>) => {
        const sp = {
          insert: () => ({
            values: () => ({
              returning: async () => {
                insertAttempts++;
                if (insertAttempts === 1) {
                  throw makeDrizzleQueryError({
                    constraint: "orders_order_number_idx",
                    detail: "Key (order_number)=(ORD-20261209-COLLID) already exists.",
                    causeMessage:
                      'duplicate key value violates unique constraint "orders_order_number_idx"',
                  });
                }
                return [insertedOrder];
              },
            }),
          }),
        };
        return await cb(sp);
      }),
      insert: vi.fn(() => ({
        values: (rows: unknown[]) => ({
          returning: async () => rows,
        }),
      })),
    };

    const result = await orderRepo.createOrderRecord(
      {
        userId: insertedOrder.userId,
        departmentId: insertedOrder.departmentId,
        totalCents: insertedOrder.totalCents,
        status: "APPROVED",
        notes: null,
        idempotencyKey: insertedOrder.idempotencyKey,
        approvedByUserId: null,
        rejectionReason: null,
      },
      [
        {
          productId: "50000000-0000-0000-0000-000000000006",
          quantity: 1,
          unitPriceCents: 7000,
          totalPriceCents: 7000,
        },
      ],
      fakeTx as unknown as DbTransaction
    );

    expect(insertAttempts).toBe(2);
    expect(result.order.id).toBe(insertedOrder.id);
  });

  it("does not misclassify an orders_order_number_idx DrizzleQueryError as an idempotency violation", async () => {
    const findIdempSpy = vi
      .spyOn(orderRepo, "findByUserAndIdempotencyKey")
      .mockResolvedValue(null);

    vi.spyOn(txDb, "transaction").mockRejectedValue(
      makeDrizzleQueryError({
        constraint: "orders_order_number_idx",
        detail: "Key (order_number)=(ORD-20261209-COLLID) already exists.",
        causeMessage:
          'duplicate key value violates unique constraint "orders_order_number_idx"',
      })
    );

    await expect(
      createOrderWithACID({
        userId: "30000000-0000-0000-0000-000000000001",
        departmentId: "10000000-0000-0000-0000-000000000001",
        items: [{ productId: "50000000-0000-0000-0000-000000000006", quantity: 1 }],
        idempotencyKey: "idem-not-colliding",
      })
    ).rejects.toThrow(/Failed query:/);

    // Initial pre-tx check calls findByUserAndIdempotencyKey once; catch block must NOT call it a second time
    expect(findIdempSpy).toHaveBeenCalledTimes(1);
  });

  it("recovers existing order when DrizzleQueryError wraps orders_user_idempotency_key_idx", async () => {
    const existingOrder = {
      id: "60000000-0000-0000-0000-000000000077",
      orderNumber: "ORD-20261209-EXIST1",
      userId: "30000000-0000-0000-0000-000000000001",
      departmentId: "10000000-0000-0000-0000-000000000001",
      totalCents: 7000,
      status: "APPROVED" as const,
      approvedByUserId: null,
      rejectionReason: null,
      notes: null,
      idempotencyKey: "idem-duplicate-key",
      createdAt: new Date(),
      updatedAt: new Date(),
      itemsCount: 1,
    };

    const findIdempSpy = vi
      .spyOn(orderRepo, "findByUserAndIdempotencyKey")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(existingOrder);

    vi.spyOn(txDb, "transaction").mockRejectedValue(
      makeDrizzleQueryError({
        constraint: "orders_user_idempotency_key_idx",
        detail:
          'Key (user_id, idempotency_key)=(30000000-0000-0000-0000-000000000001, idem-duplicate-key) already exists.',
        causeMessage:
          'duplicate key value violates unique constraint "orders_user_idempotency_key_idx"',
      })
    );

    const result = await createOrderWithACID({
      userId: existingOrder.userId,
      departmentId: existingOrder.departmentId,
      items: [{ productId: "50000000-0000-0000-0000-000000000006", quantity: 1 }],
      idempotencyKey: "idem-duplicate-key",
    });

    expect(findIdempSpy).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      orderId: existingOrder.id,
      status: "APPROVED",
      totalCents: 7000,
      itemsCount: 1,
    });
  });
});
