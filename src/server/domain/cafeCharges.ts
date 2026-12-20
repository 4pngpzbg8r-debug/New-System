export type CafeOrderType = "dine_in" | "takeaway";

export interface CafeChargeConfig {
  serviceEnabled: boolean;
  servicePercent: number;
  vatEnabled: boolean;
  vatPercent: number;
}

export function resolveEffectiveCafeChargeConfig(
  config: CafeChargeConfig,
  orderType: CafeOrderType = "dine_in",
): CafeChargeConfig {
  if (orderType === "takeaway") {
    return {
      ...config,
      serviceEnabled: false,
      servicePercent: 0,
    };
  }
  return config;
}

export function calculateCafeCharges(
  subtotalMinor: number,
  discountMinor: number,
  config: CafeChargeConfig,
  orderType: CafeOrderType = "dine_in",
) {
  if (
    !Number.isSafeInteger(subtotalMinor) ||
    subtotalMinor < 0 ||
    !Number.isSafeInteger(discountMinor) ||
    discountMinor < 0 ||
    discountMinor > subtotalMinor
  ) {
    throw new RangeError(
      "Café subtotal and discount must be valid non-negative minor-unit amounts.",
    );
  }
  const effectiveConfig = resolveEffectiveCafeChargeConfig(config, orderType);
  for (const percent of [effectiveConfig.servicePercent, effectiveConfig.vatPercent]) {
    if (!Number.isFinite(percent) || percent < 0 || percent > 100) {
      throw new RangeError("Café charge percentages must be between 0 and 100.");
    }
  }

  const taxableMinor = subtotalMinor - discountMinor;
  const serviceMinor = effectiveConfig.serviceEnabled
    ? Math.round((taxableMinor * effectiveConfig.servicePercent) / 100)
    : 0;
  const vatMinor = effectiveConfig.vatEnabled
    ? Math.round((taxableMinor * effectiveConfig.vatPercent) / 100)
    : 0;
  const totalMinor = taxableMinor + serviceMinor + vatMinor;
  if (!Number.isSafeInteger(totalMinor))
    throw new RangeError("Café invoice total exceeds the supported money range.");

  return { taxableMinor, serviceMinor, vatMinor, totalMinor };
}
