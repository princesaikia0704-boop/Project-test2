"use client";

import { useStoreConfig } from "./useStoreConfig";

export interface BrandingData {
  companyName: string;
  logoUrl: string;
}

export function useBranding(): BrandingData {
  const { companyName, logoUrl } = useStoreConfig();
  return { companyName, logoUrl };
}
