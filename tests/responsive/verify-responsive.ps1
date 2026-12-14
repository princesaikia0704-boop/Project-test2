$ErrorActionPreference = "Stop"

$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
Push-Location $RepoRoot

try {
    $failures = 0

    function Check([string]$label, [bool]$condition, [string]$detail = "") {
        if ($condition) {
            Write-Host "[PASS] $label" -ForegroundColor Green
        } else {
            Write-Host "[FAIL] $label $(if ($detail) { "-> $detail" })" -ForegroundColor Red
            $script:failures++
        }
    }

    function Read-RepoFile([string]$relativePath) {
        if (-not (Test-Path -LiteralPath $relativePath)) {
            return $null
        }
        return Get-Content -LiteralPath $relativePath -Raw
    }

    Write-Host "=== Responsive UI, Integrity & Non-Regression Verification ===" -ForegroundColor Cyan

    # -------------------------------------------------------------------------
    # 1. Local Environment Guard (node_modules absent)
    # -------------------------------------------------------------------------
    Write-Host "`n--- 1. Environment Guard ---" -ForegroundColor Yellow
    Check "1.1 node_modules remains absent locally" (-not (Test-Path -LiteralPath "node_modules"))

    # -------------------------------------------------------------------------
    # 2. Syntax & Structural Integrity Across All 29 M1/M2/M3 Files
    # -------------------------------------------------------------------------
    Write-Host "`n--- 2. Syntax, Balanced Delimiters & Import Integrity (29 Files) ---" -ForegroundColor Yellow

    $targetFiles = @(
        # M1 (17 files)
        "src/app/globals.css",
        "src/app/layout.tsx",
        "src/app/error.tsx",
        "src/app/global-error.tsx",
        "src/app/(auth)/login/page.tsx",
        "src/app/(storefront)/layout.tsx",
        "src/app/(storefront)/loading.tsx",
        "src/app/(storefront)/page.tsx",
        "src/app/(storefront)/cart/page.tsx",
        "src/app/(storefront)/orders/loading.tsx",
        "src/app/(storefront)/orders/page.tsx",
        "src/components/storefront/StorefrontNavbar.tsx",
        "src/components/storefront/CartDrawer.tsx",
        "src/components/storefront/ProductCard.tsx",
        "src/components/shared/PersonaSwitcher.tsx",
        "src/components/ui/EmptyState.tsx",
        "src/components/ui/StatusBadge.tsx",
        # M2 (6 files)
        "src/app/(admin)/admin/layout.tsx",
        "src/app/(admin)/admin/loading.tsx",
        "src/app/(admin)/admin/page.tsx",
        "src/app/(admin)/admin/settings/page.tsx",
        "src/components/admin/DynamicRuleBuilder.tsx",
        "src/components/admin/CsvUploader.tsx",
        # M3 (6 files)
        "src/app/(admin)/admin/approvals/loading.tsx",
        "src/app/(admin)/admin/approvals/page.tsx",
        "src/app/(admin)/admin/catalog/loading.tsx",
        "src/app/(admin)/admin/catalog/page.tsx",
        "src/app/(admin)/admin/audit-logs/loading.tsx",
        "src/app/(admin)/admin/audit-logs/page.tsx"
    )

    $missingFiles = @($targetFiles | Where-Object { -not (Test-Path -LiteralPath $_) })
    Check "2.1 All 29 M1/M2/M3 target files exist" ($missingFiles.Count -eq 0) ($missingFiles -join ", ")

    $conflictHits = @()
    foreach ($f in $targetFiles) {
        if (Test-Path -LiteralPath $f) {
            $m = Select-String -LiteralPath $f -Pattern '^(<<<<<<<|=======|>>>>>>>)'
            if ($m) { $conflictHits += "$f`:$($m.LineNumber)" }
        }
    }
    Check "2.2 Zero git merge conflict markers in target files" ($conflictHits.Count -eq 0) ($conflictHits -join ", ")

    $lexerCode = @'
using System;
using System.Collections.Generic;

public static class ResponsiveSyntaxChecker {
    private static void SkipString(string text, ref int i, ref int line, char quote) {
        int n = text.Length;
        i++;
        while (i < n && text[i] != quote) {
            if (text[i] == '\\') { i += 2; continue; }
            if (text[i] == '\n') { break; }
            i++;
        }
        if (i < n && text[i] == quote) i++;
    }

    private static string SkipTemplate(string text, ref int i, ref int line) {
        int n = text.Length;
        i++; // skip opening backtick
        while (i < n) {
            char c = text[i];
            if (c == '\n') { line++; i++; continue; }
            if (c == '\\') { i += 2; continue; }
            if (c == '`') { i++; return "OK"; }
            if (c == '$' && i + 1 < n && text[i + 1] == '{') {
                i += 2;
                int depth = 1;
                while (i < n && depth > 0) {
                    char ec = text[i];
                    if (ec == '\n') { line++; i++; continue; }
                    if (ec == '/' && i + 1 < n && text[i + 1] == '/') {
                        while (i < n && text[i] != '\n') i++;
                        continue;
                    }
                    if (ec == '/' && i + 1 < n && text[i + 1] == '*') {
                        i += 2;
                        while (i + 1 < n && !(text[i] == '*' && text[i + 1] == '/')) {
                            if (text[i] == '\n') line++;
                            i++;
                        }
                        if (i + 1 >= n) return "Unclosed comment inside template near line " + line;
                        i += 2;
                        continue;
                    }
                    if (ec == '"' || ec == '\'') {
                        SkipString(text, ref i, ref line, ec);
                        continue;
                    }
                    if (ec == '`') {
                        string nested = SkipTemplate(text, ref i, ref line);
                        if (nested != "OK") return nested;
                        continue;
                    }
                    if (ec == '{') depth++;
                    else if (ec == '}') depth--;
                    i++;
                }
                if (depth != 0) return "Unclosed template expression near line " + line;
                continue;
            }
            i++;
        }
        return "Unclosed template literal near line " + line;
    }

    public static string CheckBalance(string text, bool isCss) {
        var stack = new Stack<char>();
        int line = 1;
        int i = 0;
        int n = text.Length;
        while (i < n) {
            char c = text[i];
            if (c == '\n') { line++; i++; continue; }

            if (!isCss && c == '/' && i + 1 < n && text[i + 1] == '/') {
                while (i < n && text[i] != '\n') i++;
                continue;
            }
            if (c == '/' && i + 1 < n && text[i + 1] == '*') {
                i += 2;
                while (i + 1 < n && !(text[i] == '*' && text[i + 1] == '/')) {
                    if (text[i] == '\n') line++;
                    i++;
                }
                if (i + 1 >= n) return "Unclosed block comment near line " + line;
                i += 2;
                continue;
            }
            if (c == '"') {
                SkipString(text, ref i, ref line, '"');
                continue;
            }
            if (c == '\'') {
                bool prevIsWord = (i > 0 && char.IsLetterOrDigit(text[i - 1]));
                if (!isCss && prevIsWord) {
                    i++;
                    continue;
                }
                SkipString(text, ref i, ref line, '\'');
                continue;
            }
            if (!isCss && c == '`') {
                string res = SkipTemplate(text, ref i, ref line);
                if (res != "OK") return res;
                continue;
            }
            if (!isCss && c == '/') {
                int p = i - 1;
                while (p >= 0 && char.IsWhiteSpace(text[p])) p--;
                bool canBeRegex = (p < 0) || ("(=,:;[!&|?{}\n".IndexOf(text[p]) >= 0);
                if (canBeRegex) {
                    int j = i + 1;
                    bool inClass = false;
                    bool closed = false;
                    while (j < n && text[j] != '\n') {
                        char rc = text[j];
                        if (rc == '\\') { j += 2; continue; }
                        if (rc == '[') inClass = true;
                        else if (rc == ']') inClass = false;
                        else if (rc == '/' && !inClass) { closed = true; j++; break; }
                        j++;
                    }
                    if (closed) {
                        i = j;
                        continue;
                    }
                }
            }

            if (c == '{' || c == '(' || c == '[') {
                stack.Push(c);
            } else if (c == '}' || c == ')' || c == ']') {
                if (stack.Count == 0) return "Unexpected '" + c + "' at line " + line;
                char top = stack.Pop();
                if ((c == '}' && top != '{') || (c == ')' && top != '(') || (c == ']' && top != '[')) {
                    return "Mismatched '" + top + "' and '" + c + "' at line " + line;
                }
            }
            i++;
        }
        if (stack.Count > 0) return "Unclosed '" + stack.Peek() + "' (remaining: " + stack.Count + ")";
        return "OK";
    }
}
'@
    if (-not ("ResponsiveSyntaxChecker" -as [type])) {
        Add-Type -TypeDefinition $lexerCode
    }

    $balanceErrors = @()
    $exportErrors = @()
    foreach ($f in $targetFiles) {
        $raw = Read-RepoFile $f
        if ($null -eq $raw) { continue }
        $isCss = $f.EndsWith(".css")
        $res = [ResponsiveSyntaxChecker]::CheckBalance($raw, $isCss)
        if ($res -ne "OK") {
            $balanceErrors += "$f ($res)"
        }
        if (-not $isCss -and $raw -notmatch '\bexport\s+(?:default|const|function|interface|type)\b') {
            $exportErrors += $f
        }
    }
    Check "2.3 Balanced braces, parentheses, and brackets across all 29 files" ($balanceErrors.Count -eq 0) ($balanceErrors -join "; ")
    Check "2.4 All 28 TS/TSX target files define module exports" ($exportErrors.Count -eq 0) ($exportErrors -join ", ")

    function Resolve-LocalImport([string]$fromFile, [string]$specifier) {
        $basePath = $null
        if ($specifier.StartsWith("@/")) {
            $basePath = Join-Path "src" $specifier.Substring(2)
        } elseif ($specifier.StartsWith("./") -or $specifier.StartsWith("../")) {
            $dir = Split-Path -Path $fromFile -Parent
            $basePath = Join-Path $dir $specifier
        } else {
            return $true
        }

        $candidates = @(
            $basePath,
            "$basePath.ts",
            "$basePath.tsx",
            "$basePath.css",
            "$basePath.json",
            (Join-Path $basePath "index.ts"),
            (Join-Path $basePath "index.tsx")
        )
        foreach ($cand in $candidates) {
            if (Test-Path -LiteralPath $cand -PathType Leaf) {
                return $true
            }
        }
        return $false
    }

    $unresolvedImports = @()
    foreach ($f in $targetFiles) {
        if ($f.EndsWith(".css")) { continue }
        $raw = Read-RepoFile $f
        if ($null -eq $raw) { continue }
        $importMatches = [regex]::Matches($raw, '(?m)^\s*(?:import|export)\s+(?:type\s+)?(?:[\s\S]*?\s+from\s+|)["'']([^"'']+)["'']')
        foreach ($im in $importMatches) {
            $spec = $im.Groups[1].Value
            if ($spec.StartsWith("@/") -or $spec.StartsWith("./") -or $spec.StartsWith("../")) {
                if (-not (Resolve-LocalImport $f $spec)) {
                    $unresolvedImports += "$f -> $spec"
                }
            }
        }
    }
    Check "2.5 All local @/ and relative imports resolve to existing files" ($unresolvedImports.Count -eq 0) ($unresolvedImports -join "; ")

    # -------------------------------------------------------------------------
    # 3. data-testid Integrity & Uniqueness (SPEC.md Section 2.2)
    # -------------------------------------------------------------------------
    Write-Host "`n--- 3. data-testid Integrity & Uniqueness ---" -ForegroundColor Yellow

    $requiredTestIdsByFile = [ordered]@{
        "src/components/storefront/StorefrontNavbar.tsx" = @(
            'data-testid="cart-trigger-btn"',
            'data-testid="cart-badge-count"',
            'data-testid="mobile-nav-toggle"',
            'data-testid="mobile-nav-menu"'
        )
        "src/components/storefront/CartDrawer.tsx" = @(
            'data-testid="checkout-submit-btn"'
        )
        "src/components/storefront/ProductCard.tsx" = @(
            'data-testid={`product-card-${product.id}`}',
            'data-testid="badge-out-of-stock"',
            'data-testid="badge-low-stock"',
            'data-testid="badge-in-stock"',
            'data-testid="product-quantity-display"',
            'data-testid="add-to-cart-btn"'
        )
        "src/components/shared/PersonaSwitcher.tsx" = @(
            'data-testid="account-switcher-trigger"',
            'data-testid={`switch-account-${acc.id}`}',
            'data-testid="add-account-link"'
        )
        "src/components/ui/StatusBadge.tsx" = @(
            '"status-chip-pending"',
            '"status-chip-approved"',
            '"status-chip-rejected"',
            '"status-chip-cancelled"',
            '"status-chip-fulfilled"',
            'status-chip-${normalizedKey',
            'data-testid={config.testId}'
        )
        "src/app/(storefront)/page.tsx" = @(
            'data-testid="catalog-search-input"',
            'data-testid="catalog-sort-select"'
        )
        "src/app/(storefront)/orders/page.tsx" = @(
            'data-testid="order-confirmation-banner"',
            'data-testid={`order-card-${order.id}`}',
            'data-testid="cancel-order-btn"',
            'data-testid="rejection-reason-banner"'
        )
        "src/app/(auth)/login/page.tsx" = @(
            'data-testid={testId}',
            'testId="signin-password-input"',
            'testId="register-password-input"',
            'testId="reset-password-input"'
        )
        "src/app/(admin)/admin/layout.tsx" = @(
            'data-testid="admin-sidebar"',
            'data-testid={`nav-${item.label.toLowerCase().replace(/\s/g, "-")}`}',
            '"Dashboard"',
            '"Catalog"',
            '"Approvals"',
            '"Settings"',
            '"Audit Logs"',
            'data-testid="pending-approvals-badge"',
            'data-testid="sidebar-toggle"'
        )
        "src/app/(admin)/admin/page.tsx" = @(
            'data-testid="kpi-refresh-btn"',
            'kpi-card-${',
            'data-testid={cardTestId}',
            'data-testid="quick-action-approvals"',
            'data-testid="quick-action-catalog"',
            'data-testid="quick-action-settings"'
        )
        "src/app/(admin)/admin/approvals/page.tsx" = @(
            'data-testid="approvals-refresh-btn"',
            'data-testid={`approval-card-${order.id}`}',
            'data-testid={`approve-btn-${order.id}`}',
            'data-testid={`reject-btn-${order.id}`}',
            'data-testid={`order-notes-${order.id}`}'
        )
        "src/app/(admin)/admin/audit-logs/page.tsx" = @(
            'data-testid="audit-refresh-btn"',
            'data-testid="filter-action"',
            'data-testid="filter-entity"',
            'data-testid="filter-date-from"',
            'data-testid="filter-date-to"',
            'data-testid={`audit-row-${log.id}`}',
            'data-testid="pagination-prev"',
            'data-testid="pagination-next"'
        )
        "src/app/(admin)/admin/catalog/page.tsx" = @(
            'data-testid="catalog-feedback"',
            'data-testid="tab-products"',
            'data-testid="tab-categories"',
            'data-testid="product-search-input"',
            'data-testid="product-category-filter"',
            'data-testid="add-product-btn"',
            'data-testid="products-table"',
            'data-testid={`product-row-${product.id}`}',
            'data-testid={`edit-product-${product.id}`}',
            'data-testid={`toggle-product-${product.id}`}',
            'data-testid={`stock-adjust-${product.id}`}',
            'data-testid={`delete-product-${product.id}`}',
            'data-testid="add-category-btn"',
            'data-testid="categories-table"',
            'data-testid={`category-row-${cat.id}`}',
            'data-testid={`edit-category-${cat.id}`}',
            'data-testid="product-modal"',
            'data-testid="modal-error"',
            'data-testid="product-name-input"',
            'data-testid="product-description-input"',
            'data-testid="product-price-input"',
            'data-testid="product-category-select"',
            'data-testid="product-stock-input"',
            'data-testid="product-low-stock-input"',
            'data-testid="product-sku-input"',
            'data-testid="product-active-checkbox"',
            'data-testid="product-image-input"',
            'data-testid="product-submit-btn"',
            'data-testid="stock-modal"',
            'data-testid="stock-value-input"',
            'data-testid="stock-reason-input"',
            'data-testid="stock-submit-btn"',
            'data-testid="category-modal"',
            'data-testid="category-name-input"',
            'data-testid="category-slug-input"',
            'data-testid="category-active-checkbox"',
            'data-testid="category-submit-btn"',
            'data-testid="delete-product-modal"',
            'data-testid="confirm-delete-product-btn"'
        )
        "src/app/(admin)/admin/settings/page.tsx" = @(
            'data-testid="settings-refresh-btn"',
            'data-testid="tab-appearance"',
            'data-testid="tab-rules"',
            'data-testid="tab-notifications"',
            'data-testid={`ui-theme-${preset.id}`}',
            'data-testid="theme-light-btn"',
            'data-testid="theme-dark-btn"',
            'data-testid="settings-readonly-banner"',
            'data-testid="notification-email-input"',
            'data-testid="save-notification-email-btn"',
            'data-testid="send-test-alert-btn"',
            'data-testid="low-stock-alerts-toggle"'
        )
        "src/components/admin/CsvUploader.tsx" = @(
            'data-testid="csv-uploader"',
            'data-testid="csv-uploader-v1-disabled"',
            'data-testid="csv-uploader-dropzone"',
            'data-testid="csv-uploader-input"',
            'data-testid="csv-uploader-error"',
            'data-testid="csv-uploader-progress"',
            'data-testid="csv-uploader-progress-bar"',
            'data-testid="csv-uploader-success"',
            'data-testid="csv-uploader-upload-btn"',
            'data-testid="csv-uploader-reset-btn"'
        )
        "src/components/admin/DynamicRuleBuilder.tsx" = @(
            'data-testid="dynamic-rule-builder"',
            'data-testid="rule-builder-approval-limit"',
            'data-testid="rule-builder-company-name"',
            'data-testid="rule-builder-logo-url"',
            'data-testid="logo-file-upload-input"',
            'data-testid="rule-builder-logo-preview"',
            'data-testid="rule-builder-reset-btn"',
            'data-testid="rule-builder-save-btn"'
        )
    }

    $missingTestIds = @()
    foreach ($file in $requiredTestIdsByFile.Keys) {
        $content = Read-RepoFile $file
        if ($null -eq $content) {
            $missingTestIds += "$file (FILE MISSING)"
            continue
        }
        foreach ($token in $requiredTestIdsByFile[$file]) {
            if (-not $content.Contains($token)) {
                $missingTestIds += "$file missing $token"
            }
        }
    }
    Check "3.1 All required Section 2.2 data-testid attributes are preserved in owning files" ($missingTestIds.Count -eq 0) ($missingTestIds -join "; ")

    # Allow ONLY documented mutually exclusive conditional duplicates
    $allowedConditionalMulti = @{
        "src/app/(admin)/admin/settings/page.tsx|settings-readonly-banner" = 2
        "src/app/(admin)/admin/catalog/page.tsx|modal-error" = 4
    }

    $dupTestIds = @()
    foreach ($f in $targetFiles) {
        if ($f.EndsWith(".css")) { continue }
        $raw = Read-RepoFile $f
        if ($null -eq $raw) { continue }
        $matches = [regex]::Matches($raw, 'data-testid=(?:"([^"]+)"|\{`([^`]+)`\})')
        $counts = @{}
        foreach ($m in $matches) {
            $val = if ($m.Groups[1].Value) { $m.Groups[1].Value } else { $m.Groups[2].Value }
            if (-not $counts.ContainsKey($val)) { $counts[$val] = 0 }
            $counts[$val]++
        }
        foreach ($k in $counts.Keys) {
            $count = $counts[$k]
            if ($count -gt 1) {
                $allowKey = "$f|$k"
                if ($allowedConditionalMulti.ContainsKey($allowKey) -and $count -le $allowedConditionalMulti[$allowKey]) {
                    continue
                }
                $dupTestIds += "$f`: $k ($count`x)"
            }
        }
    }
    Check "3.2 Zero unexpected duplicate data-testid literals across mobile/desktop branches" ($dupTestIds.Count -eq 0) ($dupTestIds -join "; ")

    $adminLayoutRaw = Read-RepoFile "src/app/(admin)/admin/layout.tsx"
    $badgeCount = if ($adminLayoutRaw) { ([regex]::Matches($adminLayoutRaw, 'data-testid="pending-approvals-badge"')).Count } else { 0 }
    Check "3.3 admin/layout.tsx keeps pending-approvals-badge unique (exactly 1 occurrence)" ($badgeCount -eq 1) "Found $badgeCount"

    # -------------------------------------------------------------------------
    # 4. Responsiveness Contract Checks
    # -------------------------------------------------------------------------
    Write-Host "`n--- 4. Responsiveness Contract Checks ---" -ForegroundColor Yellow

    # 4.1 admin/layout.tsx
    $adminLayoutOk = ($null -ne $adminLayoutRaw) -and
        ($adminLayoutRaw -match '\bfixed\b') -and
        ($adminLayoutRaw -match '\bmd:hidden\b') -and
        ($adminLayoutRaw.Contains('data-testid="admin-mobile-menu-toggle"')) -and
        ($adminLayoutRaw.Contains('data-testid="admin-mobile-menu-close"')) -and
        ($adminLayoutRaw -match 'invisible\s+md:visible') -and
        ($adminLayoutRaw -match 'collapsed\s*&&\s*!mobileOpen') -and
        ($adminLayoutRaw -match 'hidden\s+md:(?:flex|inline-flex)[^"]*sidebar-toggle|sidebar-toggle[^"]*hidden\s+md:(?:flex|inline-flex)|data-testid="sidebar-toggle"[\s\S]{0,160}hidden\s+md:(?:flex|inline-flex)')
    Check "4.1 admin/layout.tsx implements mobile drawer, focus exclusion, collapsed&&!mobileOpen & desktop-only sidebar-toggle" $adminLayoutOk

    # 4.2 admin/audit-logs/page.tsx
    $auditLogsRaw = Read-RepoFile "src/app/(admin)/admin/audit-logs/page.tsx"
    $unguarded6Col = ($null -ne $auditLogsRaw) -and ($auditLogsRaw -match '(?<![a-z]:)grid-cols-\[auto_1fr_1fr_1fr_1fr_1fr\]')
    $hasDateMinW0 = ($null -ne $auditLogsRaw) -and (
        ($auditLogsRaw -match 'filter-date-from[\s\S]{0,250}min-w-0') -and
        ($auditLogsRaw -match 'filter-date-to[\s\S]{0,250}min-w-0')
    )
    $hasAuditRawP16 = ($null -ne $auditLogsRaw) -and ($auditLogsRaw -match '(?<![a-z]:)p-16\b')
    Check "4.2 admin/audit-logs/page.tsx removes unguarded 6-col grid, adds lg:grid, break-all, date min-w-0, and responsive EmptyState padding" (
        ($null -ne $auditLogsRaw) -and
        (-not $unguarded6Col) -and
        ($auditLogsRaw -match '\blg:grid\b') -and
        ($auditLogsRaw -match '\bbreak-all\b') -and
        $hasDateMinW0 -and
        (-not $hasAuditRawP16)
    )

    # 4.3 admin/catalog/page.tsx
    $catalogRaw = Read-RepoFile "src/app/(admin)/admin/catalog/page.tsx"
    $hasProductsTable = ($null -ne $catalogRaw) -and ($catalogRaw -match '<table[^>]*data-testid="products-table"[^>]*>' -and $Matches[0] -match 'block\s+md:table')
    $hasCategoriesTable = ($null -ne $catalogRaw) -and ($catalogRaw -match '<table[^>]*data-testid="categories-table"[^>]*>' -and $Matches[0] -match 'block\s+md:table')
    $hasResponsiveTables = ($null -ne $catalogRaw) -and
        $hasProductsTable -and
        $hasCategoriesTable -and
        ($catalogRaw -match '\bmd:table-row\b') -and
        ($catalogRaw -match '\bmd:table-header-group\b') -and
        ($catalogRaw -match 'overflow-x-auto')
    $deleteModalSafe = $false
    if ($catalogRaw -match '<div[^>]*data-testid="delete-product-modal"[^>]*>') {
        $tag = $Matches[0]
        $deleteModalSafe = ($tag -notmatch '\boverflow-hidden\b') -and ($tag -match '\boverflow-y-auto\b') -and ($tag -match 'max-h-\[90vh\]')
    }
    $catalogDetails = @()
    if (-not $hasProductsTable) { $catalogDetails += "products-table missing block md:table" }
    if (-not $hasCategoriesTable) { $catalogDetails += "categories-table missing block md:table" }
    if ($catalogRaw -notmatch 'grid-cols-1\s+sm:grid-cols-2') { $catalogDetails += "missing grid-cols-1 sm:grid-cols-2" }
    if (-not $deleteModalSafe) { $catalogDetails += "delete-product-modal missing max-h-[90vh] overflow-y-auto or has overflow-hidden" }
    Check "4.3 admin/catalog/page.tsx makes products/categories tables responsive, uses grid-cols-1 sm:grid-cols-2 in modals, and allows delete-product-modal scroll" (
        $hasResponsiveTables -and
        ($catalogRaw -match 'grid-cols-1\s+sm:grid-cols-2') -and
        ($catalogRaw -match 'max-h-\[90vh\]\s+overflow-y-auto') -and
        $deleteModalSafe
    ) ($catalogDetails -join "; ")

    # 4.4 admin/approvals/page.tsx
    $approvalsRaw = Read-RepoFile "src/app/(admin)/admin/approvals/page.tsx"
    $approvalsTabWrap = ($null -ne $approvalsRaw) -and ($approvalsRaw -match '\{\/\*\s*Tabs\s*\*\/\}[\s\S]{0,200}flex-wrap')
    $approvalsMinW0 = ($null -ne $approvalsRaw) -and ($approvalsRaw -match 'flex-1\s+min-w-0')
    $approvalsEmptySafe = ($null -ne $approvalsRaw) -and ($approvalsRaw -match 'p-8\s+sm:p-16') -and ($approvalsRaw -notmatch '(?<![a-z]:)p-16\b')
    Check "4.4 admin/approvals/page.tsx wraps tab bar, sets min-w-0 on order info wrapper, and uses p-8 sm:p-16 on EmptyState" (
        $approvalsTabWrap -and $approvalsMinW0 -and $approvalsEmptySafe
    )

    # 4.5 (storefront)/cart/page.tsx
    $cartPageRaw = Read-RepoFile "src/app/(storefront)/cart/page.tsx"
    $cartNoMobileMinW80 = ($null -ne $cartPageRaw) -and ($cartPageRaw -notmatch '(?<![a-z]:)min-w-\[80px\]')
    Check "4.5 (storefront)/cart/page.tsx stacks cart rows (flex-col sm:flex-row) without unprefixed min-w-[80px]" (
        ($null -ne $cartPageRaw) -and
        ($cartPageRaw -match 'flex-col\s+sm:flex-row') -and
        $cartNoMobileMinW80
    )

    # 4.6 StorefrontNavbar.tsx & PersonaSwitcher.tsx
    $navbarRaw = Read-RepoFile "src/components/storefront/StorefrontNavbar.tsx"
    $personaRaw = Read-RepoFile "src/components/shared/PersonaSwitcher.tsx"
    Check "4.6 StorefrontNavbar.tsx has compact mobile header (hidden sm:block) and scrollable mobile menu (md:hidden + overflow-y-auto)" (
        ($null -ne $navbarRaw) -and
        ($navbarRaw -match '\bhidden\s+sm:block\b') -and
        ($navbarRaw -match '\bmd:hidden\b') -and
        ($navbarRaw -match 'overflow-y-auto')
    )
    Check "4.7 PersonaSwitcher.tsx has compact mobile trigger (hidden sm:block) and viewport-bounded dropdown (fixed inset-x-3 + max-h-)" (
        ($null -ne $personaRaw) -and
        ($personaRaw -match '\bhidden\s+sm:block\b') -and
        ($personaRaw -match 'fixed\s+inset-x-3') -and
        ($personaRaw -match 'max-h-')
    )

    # 4.8 globals.css & root layout / error / remaining M1/M2 checks
    $globalsCssRaw = Read-RepoFile "src/app/globals.css"
    $hasStickyBreakingOverflow = ($null -ne $globalsCssRaw) -and ($globalsCssRaw -match '(?:html|body)[^{]*\{[^}]*overflow-x\s*:\s*hidden')
    Check "4.8 globals.css never applies overflow-x: hidden to html or body (preserves position: sticky)" (
        ($null -ne $globalsCssRaw) -and (-not $hasStickyBreakingOverflow)
    )

    $rootLayoutRaw = Read-RepoFile "src/app/layout.tsx"
    Check "4.9 src/app/layout.tsx exports Viewport with width: device-width" (
        ($null -ne $rootLayoutRaw) -and
        ($rootLayoutRaw -match 'export\s+const\s+viewport') -and
        ($rootLayoutRaw -match 'device-width')
    )

    $errorRaw = Read-RepoFile "src/app/error.tsx"
    $globalErrorRaw = Read-RepoFile "src/app/global-error.tsx"
    Check "4.10 error.tsx & global-error.tsx handle narrow mobile text wrapping and button stacking" (
        ($null -ne $errorRaw) -and ($errorRaw -match 'break-words') -and ($errorRaw -match 'flex-col\s+sm:flex-row') -and
        ($null -ne $globalErrorRaw) -and ($globalErrorRaw -match 'overflow-wrap:\s*anywhere') -and ($globalErrorRaw -match 'box-sizing:\s*border-box')
    )

    $loginRaw = Read-RepoFile "src/app/(auth)/login/page.tsx"
    Check "4.11 (auth)/login/page.tsx wraps alert text (min-w-0 break-words) and stacks add-account banner" (
        ($null -ne $loginRaw) -and ($loginRaw -match 'min-w-0\s+break-words') -and ($loginRaw -match 'flex-col\s+sm:flex-row')
    )

    $storefrontPageRaw = Read-RepoFile "src/app/(storefront)/page.tsx"
    $storefrontLoadingRaw = Read-RepoFile "src/app/(storefront)/loading.tsx"
    Check "4.12 (storefront)/page.tsx & loading.tsx use responsive 1/2/3/4-col grid and non-fixed mobile sort container" (
        ($null -ne $storefrontPageRaw) -and
        ($storefrontPageRaw -match 'grid-cols-1\s+sm:grid-cols-2\s+lg:grid-cols-3\s+xl:grid-cols-4') -and
        ($storefrontPageRaw -notmatch '(?<![a-z]:)min-w-\[200px\]') -and
        ($null -ne $storefrontLoadingRaw) -and
        ($storefrontLoadingRaw -match 'grid-cols-1\s+sm:grid-cols-2\s+lg:grid-cols-3\s+xl:grid-cols-4')
    )

    $cartDrawerRaw = Read-RepoFile "src/components/storefront/CartDrawer.tsx"
    $statusBadgeRaw = Read-RepoFile "src/components/ui/StatusBadge.tsx"
    $ordersPageRaw = Read-RepoFile "src/app/(storefront)/orders/page.tsx"
    Check "4.13 CartDrawer, StatusBadge & orders/page.tsx satisfy mobile dialog/chip/wrapping contracts" (
        ($null -ne $cartDrawerRaw) -and ($cartDrawerRaw -match 'role="dialog"') -and ($cartDrawerRaw -match 'flex-col-reverse\s+sm:flex-row') -and
        ($null -ne $statusBadgeRaw) -and ($statusBadgeRaw -match 'whitespace-nowrap') -and
        ($null -ne $ordersPageRaw) -and ($ordersPageRaw -match 'min-w-0') -and ($ordersPageRaw -match 'break-words')
    )

    $adminPageRaw = Read-RepoFile "src/app/(admin)/admin/page.tsx"
    $adminLoadingRaw = Read-RepoFile "src/app/(admin)/admin/loading.tsx"
    $settingsRaw = Read-RepoFile "src/app/(admin)/admin/settings/page.tsx"
    $ruleBuilderRaw = Read-RepoFile "src/components/admin/DynamicRuleBuilder.tsx"

    $settingsThemeGridOk = ($null -ne $settingsRaw) -and
        ($settingsRaw -match 'grid-cols-1\s+lg:grid-cols-2[\s\S]{0,120}UI_THEME_PRESETS\.map') -and
        ($settingsRaw -notmatch 'grid-cols-1\s+md:grid-cols-2[\s\S]{0,120}UI_THEME_PRESETS\.map')
    $settingsSwatchWrapOk = ($null -ne $settingsRaw) -and
        ($settingsRaw -match 'data-testid=\{`ui-theme-\$\{preset\.id\}`\}[\s\S]{0,600}<div className="[^"]*\bflex-wrap\b[^"]*"[^>]*>')
    $settingsNotifRowOk = ($null -ne $settingsRaw) -and
        ($settingsRaw -match 'flex-col\s+lg:flex-row[^\r\n]*[\s\S]{0,160}flex-1\s+min-w-0[\s\S]{0,160}data-testid="notification-email-input"')
    $ruleBuilderLogoMinW0Ok = ($null -ne $ruleBuilderRaw) -and
        ($ruleBuilderRaw -match 'flex-1\s+min-w-0[\s\S]{0,120}data-testid="rule-builder-logo-url"')

    $m2Details = @()
    if (-not $settingsThemeGridOk) { $m2Details += "settings theme grid must use lg:grid-cols-2 (not md:grid-cols-2)" }
    if (-not $settingsSwatchWrapOk) { $m2Details += "settings theme swatch header row missing flex-wrap" }
    if (-not $settingsNotifRowOk) { $m2Details += "settings notification email row must use flex-col lg:flex-row and flex-1 min-w-0" }
    if (-not $ruleBuilderLogoMinW0Ok) { $m2Details += "DynamicRuleBuilder logo URL wrapper missing flex-1 min-w-0" }

    Check "4.14 Admin dashboard, loading skeleton, settings & DynamicRuleBuilder avoid md-crushing, wrap swatches, and guard flex-1 min-w-0" (
        ($null -ne $adminPageRaw) -and
        ($adminPageRaw -match 'lg:grid-cols-3') -and
        ($adminPageRaw -match 'lg:grid-cols-4') -and
        ($adminPageRaw -notmatch '\bmd:grid-cols-[34]\b') -and
        ($null -ne $adminLoadingRaw) -and ($adminLoadingRaw -notmatch '(?<![a-z]:)w-72\b') -and
        ($null -ne $settingsRaw) -and ($settingsRaw -match 'flex-col\s+sm:flex-row') -and
        ($null -ne $ruleBuilderRaw) -and ($ruleBuilderRaw -match 'flex-col\s+sm:flex-row') -and
        $settingsThemeGridOk -and
        $settingsSwatchWrapOk -and
        $settingsNotifRowOk -and
        $ruleBuilderLogoMinW0Ok
    ) ($m2Details -join "; ")

    # -------------------------------------------------------------------------
    # 5. Security, Privacy & RBAC Non-Regression Checks
    # -------------------------------------------------------------------------
    Write-Host "`n--- 5. Security, Privacy & RBAC Non-Regression ---" -ForegroundColor Yellow

    $employeeFiles = @(
        "src/app/(storefront)/page.tsx",
        "src/components/storefront/ProductCard.tsx",
        "src/components/storefront/CartDrawer.tsx",
        "src/app/(storefront)/cart/page.tsx",
        "src/app/(storefront)/orders/page.tsx"
    )

    $privacyViolations = @()
    foreach ($ef in $employeeFiles) {
        $raw = Read-RepoFile $ef
        if ($null -eq $raw) { continue }
        if ($raw -match 'priceCents') { $privacyViolations += "$ef (priceCents)" }
        if ($raw -match 'formatCurrency\s*\(') { $privacyViolations += "$ef (formatCurrency)" }
        if ($raw -match '\.toFixed\(\s*2\s*\)') { $privacyViolations += "$ef (.toFixed(2))" }
        if ($raw -match 'data-testid="product-price"') { $privacyViolations += "$ef (product-price testid)" }
        if ($raw -match '(\.totalCents\b|\{[^}]*(?<!&\s*\{\s*)totalCents(?!\?:)[^}]*\})') { $privacyViolations += "$ef (rendered totalCents)" }
        if ($raw -match '(BudgetMeter|SEED_BUDGETS|budgetRepo|departmentBudgets|department_budgets)') { $privacyViolations += "$ef (budget reference)" }
    }
    Check "5.1 Standard employee views expose zero prices, totals, .toFixed(2), or budget meters" ($privacyViolations.Count -eq 0) ($privacyViolations -join "; ")

    $utilsRaw = Read-RepoFile "src/lib/utils.ts"
    $noDecimalToFixed = ($null -ne $utilsRaw) -and
        ($utilsRaw -notmatch '\.toFixed\(\s*2\s*\)') -and
        ($utilsRaw -match 'currency:\s*"INR"') -and
        ($utilsRaw -match 'maximumFractionDigits:\s*0') -and
        ($null -ne $catalogRaw) -and
        ($catalogRaw -notmatch '\.toFixed\(\s*2\s*\)')
    Check "5.2 formatCurrency uses whole INR (0 fraction digits) and zero .toFixed(2) in utils/catalog" $noDecimalToFixed

    $pkgRaw = Read-RepoFile "package.json"
    $clerkHits = Get-ChildItem -Path "src" -Recurse -File -Include *.ts,*.tsx |
        Select-String -Pattern '(@clerk/nextjs|ClerkProvider|clerkMiddleware|useClerk)'
    Check "5.3 Zero Clerk references in src/ or package.json" (
        ($null -ne $pkgRaw) -and ($pkgRaw -notmatch '@clerk/nextjs') -and
        ($null -eq $clerkHits -or $clerkHits.Count -eq 0)
    )

    $budgetHits = Get-ChildItem -Path "src" -Recurse -File -Include *.ts,*.tsx |
        Where-Object { $_.FullName -notmatch 'src[\\/]lib[\\/]db[\\/]schema\.ts$' } |
        Select-String -Pattern '(SEED_BUDGETS|BudgetMeter|budgetRepo|departmentBudgets|department_budgets)'
    Check "5.4 Zero budget threshold/meter references outside schema.ts" ($null -eq $budgetHits -or $budgetHits.Count -eq 0)

    Check "5.5 RBAC & Auth invariants preserved (adminOnly nav gating, settings readOnly, PersonaSwitcher decoupling, login redirect sanitizer)" (
        ($null -ne $adminLayoutRaw) -and ($adminLayoutRaw -match 'userRole\s*===\s*"ADMIN"') -and ($adminLayoutRaw -match 'adminOnly') -and
        ($null -ne $settingsRaw) -and ($settingsRaw -match 'readOnly=\{userRole !== "ADMIN"\}') -and ($settingsRaw -notmatch 'value="daily"') -and ($settingsRaw -notmatch 'Weekly Department Spend Summary') -and
        ($null -ne $personaRaw) -and ($personaRaw -notmatch 'useCart') -and ($personaRaw -match 'auth-session-changed') -and
        ($null -ne $loginRaw) -and ($loginRaw -match 'sanitizeRedirectPath') -and ($loginRaw -match 'get\("redirect"\)') -and ($loginRaw -match 'get\("redirect_url"\)')
    )

    Write-Host ""
    if ($failures -gt 0) {
        Write-Host "FAILED: $failures responsive/integrity check(s) failed." -ForegroundColor Red
        exit 1
    } else {
        Write-Host "ALL RESPONSIVE, INTEGRITY & NON-REGRESSION CHECKS PASSED." -ForegroundColor Green
        exit 0
    }
} finally {
    Pop-Location
}
