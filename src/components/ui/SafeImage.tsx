"use client";

import React from "react";
import Image, { ImageProps } from "next/image";

/**
 * Checks whether Next.js Image Optimization (`/_next/image`) supports optimizing this URL
 * according to `next.config.ts` `images.remotePatterns`. Any dynamic `/api/uploads/` route,
 * `data:` URI, or custom external HTTPS image URL uses `unoptimized` so it never throws.
 */
function shouldBypassOptimizer(src: string): boolean {
  if (src.startsWith("/api/uploads/") || src.startsWith("data:") || src.startsWith("blob:")) {
    return true;
  }
  if (src.startsWith("/")) {
    return false;
  }
  try {
    const parsed = new URL(src);
    const host = parsed.hostname.toLowerCase();
    return !(
      host === "img.clerk.com" ||
      host === "images.unsplash.com" ||
      host.endsWith(".r2.cloudflarestorage.com") ||
      (host.startsWith("pub-") && host.endsWith(".r2.dev"))
    );
  } catch {
    return true;
  }
}

export function SafeImage({ src, unoptimized, ...props }: ImageProps) {
  const bypass =
    unoptimized !== undefined
      ? unoptimized
      : typeof src === "string"
        ? shouldBypassOptimizer(src)
        : false;

  return <Image src={src} unoptimized={bypass} {...props} />;
}
