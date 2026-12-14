"use client";

/**
 * Corporate Office Store - CSV Inventory Upload Component
 * Drag-and-drop zone with file picker for bulk importing products via CSV.
 * Handles pre-signed URL generation, direct R2 upload, and background job trigger.
 */

import React, { useState, useRef, useCallback } from "react";
import {
  Upload,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  X,
  Loader2,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { useCsvUpload } from "@/hooks/useCsvUpload";

// ── Props ────────────────────────────────────────────────────────────────────
export interface CsvUploaderProps {
  onUploadComplete: () => void;
  enabled?: boolean;
}

// ── Constants ────────────────────────────────────────────────────────────────
const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10MB
const ACCEPTED_FILE_TYPES = ".csv";
const ACCEPTED_MIME_TYPES = [
  "text/csv",
  "application/csv",
  "application/vnd.ms-excel",
  "text/plain",
];

// ── Component ────────────────────────────────────────────────────────────────
export const CsvUploader: React.FC<CsvUploaderProps> = ({
  onUploadComplete,
  enabled = true,
}) => {
  const isDisabled = !enabled;
  const {
    status,
    progress,
    errorMessage,
    setStatus,
    setProgress,
    setErrorMessage,
    uploadCsv,
    reset,
  } = useCsvUpload({ onSuccess: onUploadComplete });
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ── File Validation ──────────────────────────────────────────────────────
  const validateFile = useCallback((file: File): string | null => {
    if (!file.name.toLowerCase().endsWith(".csv")) {
      return "Invalid file type. Please upload a .csv file.";
    }
    if (!ACCEPTED_MIME_TYPES.includes(file.type) && file.type !== "") {
      // Allow empty type (some browsers don't set it for CSV)
      return "Invalid file type. Please upload a valid CSV file.";
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
      const sizeMB = (file.size / (1024 * 1024)).toFixed(1);
      return `File too large (${sizeMB}MB). Maximum allowed size is 10MB.`;
    }
    if (file.size === 0) {
      return "File is empty. Please upload a CSV with data.";
    }
    return null;
  }, []);

  // ── File Selection Handler ───────────────────────────────────────────────
  const handleFileSelect = useCallback(
    (file: File) => {
      if (isDisabled) return;
      setErrorMessage("");
      setStatus("validating");
      setProgress(0);

      const error = validateFile(file);
      if (error) {
        setErrorMessage(error);
        setStatus("error");
        setSelectedFile(null);
        return;
      }

      setSelectedFile(file);
      setStatus("idle");
    },
    [isDisabled, validateFile, setErrorMessage, setStatus, setProgress]
  );

  // ── Drag & Drop Handlers ─────────────────────────────────────────────────
  const handleDragOver = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (isDisabled) return;
      setIsDragOver(true);
    },
    [isDisabled]
  );

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDragOver(false);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      e.stopPropagation();
      setIsDragOver(false);
      if (isDisabled) return;

      const files = e.dataTransfer.files;
      if (files.length > 0) {
        handleFileSelect(files[0]);
      }
    },
    [isDisabled, handleFileSelect]
  );

  const handleInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      if (isDisabled) return;
      const files = e.target.files;
      if (files && files.length > 0) {
        handleFileSelect(files[0]);
      }
    },
    [isDisabled, handleFileSelect]
  );

  // ── Upload Flow ──────────────────────────────────────────────────────────
  const handleUpload = async () => {
    if (isDisabled || !selectedFile) return;
    await uploadCsv(selectedFile);
  };

  // ── Reset Handler ────────────────────────────────────────────────────────
  const handleReset = () => {
    reset();
    setSelectedFile(null);
    setIsDragOver(false);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  // ── Render ───────────────────────────────────────────────────────────────
  return (
    <div data-testid="csv-uploader" className="w-full space-y-4">
      {isDisabled && (
        <div
          data-testid="csv-uploader-v1-disabled"
          className="flex items-start gap-3 px-4 py-3 rounded-lg border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200"
        >
          <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold">CSV Bulk Import Unavailable in v1</p>
            <p className="text-xs opacity-90 mt-0.5">
              Bulk CSV catalog imports are disabled in this release. Please create or edit products individually in Catalog Management.
            </p>
          </div>
        </div>
      )}

      {/* Drag & Drop Zone */}
      {(status === "idle" || status === "validating" || status === "error") && (
        <div
          data-testid="csv-uploader-dropzone"
          aria-disabled={isDisabled}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => {
            if (!isDisabled) fileInputRef.current?.click();
          }}
          className={cn(
            "relative flex flex-col items-center justify-center gap-3 px-4 sm:px-6 py-8 sm:py-10 border-2 border-dashed rounded-xl transition-all duration-200",
            isDisabled
              ? "border-slate-200 dark:border-slate-800 bg-slate-100/60 dark:bg-slate-900/40 opacity-60 cursor-not-allowed"
              : isDragOver
                ? "cursor-pointer border-blue-400 dark:border-blue-500 bg-blue-50/50 dark:bg-blue-950/30"
                : selectedFile
                  ? "cursor-pointer border-emerald-300 dark:border-emerald-700 bg-emerald-50/30 dark:bg-emerald-950/30"
                  : "cursor-pointer border-slate-300 dark:border-slate-700 bg-slate-50/50 dark:bg-slate-800/50 hover:border-slate-400 dark:hover:border-slate-600 hover:bg-slate-100/50 dark:hover:bg-slate-800"
          )}
        >
          {selectedFile ? (
            <>
              <FileSpreadsheet className="w-10 h-10 text-emerald-500 dark:text-emerald-400" />
              <div className="text-center min-w-0 max-w-full">
                <p className="text-sm font-semibold text-slate-900 dark:text-white break-all">{selectedFile.name}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {(selectedFile.size / 1024).toFixed(1)} KB • Ready to upload
                </p>
              </div>
            </>
          ) : (
            <>
              <Upload
                className={cn(
                  "w-10 h-10 transition-colors",
                  isDragOver && !isDisabled ? "text-blue-500 dark:text-blue-400" : "text-slate-400 dark:text-slate-500"
                )}
              />
              <div className="text-center">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-200">
                  {isDisabled ? (
                    "CSV upload disabled in v1"
                  ) : (
                    <>
                      <span className="text-blue-600 dark:text-blue-400 font-semibold">Click to browse</span> or drag and
                      drop
                    </>
                  )}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">CSV files only, up to 10MB</p>
              </div>
            </>
          )}

          <input
            ref={fileInputRef}
            data-testid="csv-uploader-input"
            type="file"
            accept={ACCEPTED_FILE_TYPES}
            disabled={isDisabled}
            onChange={handleInputChange}
            className="hidden"
            aria-label="Upload CSV file"
          />
        </div>
      )}

      {/* Error Message */}
      {status === "error" && errorMessage && (
        <div
          data-testid="csv-uploader-error"
          className="flex items-start gap-3 px-4 py-3 bg-red-50 dark:bg-rose-950/60 border border-red-200 dark:border-rose-800 rounded-lg"
        >
          <AlertCircle className="w-5 h-5 text-red-500 dark:text-rose-400 shrink-0 mt-0.5" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-medium text-red-800 dark:text-rose-200 break-words">{errorMessage}</p>
          </div>
          <button
            onClick={handleReset}
            className="p-1 rounded text-red-400 hover:text-red-600 dark:text-rose-400 dark:hover:text-rose-200 transition-colors"
            aria-label="Dismiss error"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Progress Bar */}
      {(status === "uploading" || status === "processing") && (
        <div data-testid="csv-uploader-progress" className="space-y-3">
          <div className="flex items-center gap-3">
            <Loader2 className="w-5 h-5 text-blue-500 dark:text-blue-400 animate-spin" />
            <span className="text-sm font-medium text-slate-700 dark:text-slate-200">
              {status === "uploading" ? "Uploading file..." : "Processing import..."}
            </span>
          </div>
          <div className="w-full bg-slate-200 dark:bg-slate-800 rounded-full h-2 overflow-hidden">
            <div
              data-testid="csv-uploader-progress-bar"
              className="h-full bg-blue-500 rounded-full transition-all duration-500 ease-out"
              style={{ width: `${progress}%` }}
            />
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 text-right">{progress}%</p>
        </div>
      )}

      {/* Success State */}
      {status === "success" && (
        <div
          data-testid="csv-uploader-success"
          className="flex items-center gap-3 px-4 py-3 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 rounded-lg"
        >
          <CheckCircle2 className="w-5 h-5 text-emerald-500 dark:text-emerald-400" />
          <div className="flex-1">
            <p className="text-sm font-semibold text-emerald-800 dark:text-emerald-200">Upload Complete</p>
            <p className="text-xs text-emerald-600 dark:text-emerald-300">
              Your CSV has been submitted for background processing. Products will be imported
              shortly.
            </p>
          </div>
        </div>
      )}

      {/* Action Buttons */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-3">
        {selectedFile && !isDisabled && (status === "idle" || status === "error") && (
          <button
            data-testid="csv-uploader-upload-btn"
            type="button"
            disabled={isDisabled}
            onClick={handleUpload}
            className="flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-ui-accent-ink bg-ui-accent hover:bg-ui-accent-hover active:scale-95 transition-all shadow-sm disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Upload className="w-4 h-4" />
            Upload & Import
          </button>
        )}

        {(selectedFile || status === "success" || status === "error") && (
          <button
            data-testid="csv-uploader-reset-btn"
            type="button"
            onClick={handleReset}
            className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium text-ui-body bg-ui-card border border-ui-border hover:bg-ui-subtle transition-colors"
          >
            {status === "success" ? "Upload Another" : "Clear"}
          </button>
        )}
      </div>
    </div>
  );
};
