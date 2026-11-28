import type { Json } from "@/types/supabase.generated";

export const MANUAL_REVIEWED_CLIENTS_SETTING_KEY = "studio.manual-reviewed-clients";

export type ManualReviewedClientsState = {
  customerIds: string[];
  orderIds: string[];
  updatedAt: string | null;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function normalizeIdList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const unique = new Set<string>();
  for (const item of value) {
    if (typeof item === "string") {
      const trimmed = item.trim();
      if (trimmed.length > 0) {
        unique.add(trimmed);
      }
    }
  }
  return Array.from(unique);
}

export function parseManualReviewedClients(
  value: Json | null | undefined,
): ManualReviewedClientsState {
  if (!isRecord(value)) {
    return { customerIds: [], orderIds: [], updatedAt: null };
  }

  return {
    customerIds: normalizeIdList(value.customerIds),
    orderIds: normalizeIdList(value.orderIds),
    updatedAt:
      typeof value.updatedAt === "string" && value.updatedAt.trim().length > 0
        ? value.updatedAt.trim()
        : null,
  };
}

export function applyManualReviewedToggle(
  current: ManualReviewedClientsState,
  params: {
    customerId?: string | null;
    nowIso?: string;
    orderId?: string | null;
    reviewed: boolean;
  },
): ManualReviewedClientsState {
  const customerIds = new Set(current.customerIds);
  const orderIds = new Set(current.orderIds);

  const normalizedCustomerId = params.customerId?.trim() || null;
  const normalizedOrderId = params.orderId?.trim() || null;

  if (params.reviewed) {
    if (normalizedCustomerId) {
      customerIds.add(normalizedCustomerId);
    }
    if (normalizedOrderId) {
      orderIds.add(normalizedOrderId);
    }
  } else {
    if (normalizedCustomerId) {
      customerIds.delete(normalizedCustomerId);
    }
    if (normalizedOrderId) {
      orderIds.delete(normalizedOrderId);
    }
  }

  return {
    customerIds: Array.from(customerIds),
    orderIds: Array.from(orderIds),
    updatedAt: params.nowIso ?? new Date().toISOString(),
  };
}

export function toManualReviewedSettingJson(state: ManualReviewedClientsState): Json {
  return {
    customerIds: state.customerIds,
    orderIds: state.orderIds,
    updatedAt: state.updatedAt,
  };
}
