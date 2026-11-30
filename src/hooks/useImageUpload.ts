"use client";

import { useState, useCallback } from "react";
import { sanitizeSafeUrl } from "@/lib/security/url";

export interface UseImageUploadReturn {
  isUploading: boolean;
  uploadError: string | null;
  uploadImage: (file: File) => Promise<string | null>;
  clearError: () => void;
}

const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);
export const MAX_IMAGE_UPLOAD_BYTES = 4 * 1024 * 1024; // 4 MB (Vercel Serverless safe limit)

export function useImageUpload(): UseImageUploadReturn {
  const [isUploading, setIsUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const clearError = useCallback(() => {
    setUploadError(null);
  }, []);

  const uploadImage = useCallback(async (file: File): Promise<string | null> => {
    setUploadError(null);

    const normalizedType = file.type.trim().toLowerCase();
    if (!ALLOWED_UPLOAD_MIME_TYPES.has(normalizedType)) {
      setUploadError("Unsupported file format. Please upload PNG, JPEG, WebP, or GIF.");
      return null;
    }

    if (file.size <= 0 || file.size > MAX_IMAGE_UPLOAD_BYTES) {
      setUploadError("File size must be between 1 byte and 4 MB.");
      return null;
    }

    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.append("file", file);

      const res = await fetch("/api/admin/upload", {
        method: "POST",
        body: formData,
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 413) {
          setUploadError("Image is too large for upload (maximum 4 MB).");
        } else {
          setUploadError(
            typeof data.message === "string"
              ? data.message
              : typeof data.error === "string"
                ? data.error
                : "Failed to upload image."
          );
        }
        return null;
      }

      const safeUrl = sanitizeSafeUrl(data?.url, { allowRelative: true, allowDataImage: true });
      if (!safeUrl) {
        setUploadError("Upload succeeded but server returned an invalid image URL.");
        return null;
      }

      return safeUrl;
    } catch {
      setUploadError("Network error while uploading image. Please retry.");
      return null;
    } finally {
      setIsUploading(false);
    }
  }, []);

  return { isUploading, uploadError, uploadImage, clearError };
}
