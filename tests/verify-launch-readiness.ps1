$ErrorActionPreference = "Stop"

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

Write-Host "=== Corporate Office Store: Launch Readiness Static Verifier (R1-R6) ===" -ForegroundColor Cyan

# ---------------------------------------------------------------------------
# R1. Preserved Scope Constraints
# ---------------------------------------------------------------------------
Write-Host "`n--- R1. Preserved Scope Constraints ---" -ForegroundColor Yellow

$productCard = Read-RepoFile "src/components/storefront/ProductCard.tsx"
$hasPriceInJsx = $false
if ($productCard) {
    # product.priceCents is allowed in lineTotalCents calculation, NOT rendered in JSX or formatCurrency
    $hasPriceInJsx = ($productCard -match 'formatCurrency\s*\(') -or ($productCard -match '\{[^}]*\.priceCents[^}]*\}') -or ($productCard -match 'data-testid="product-price"')
}
Check "R1.1 ProductCard.tsx hides unit prices from storefront JSX" ($null -ne $productCard -and -not $hasPriceInJsx)

$utilsTs = Read-RepoFile "src/lib/utils.ts"
$catalogPage = Read-RepoFile "src/app/(admin)/admin/catalog/page.tsx"
$toFixedMatches = Select-String -Path "src/lib/utils.ts", "src/app/(admin)/admin/catalog/page.tsx", "src/components/storefront/ProductCard.tsx", "src/components/storefront/CartDrawer.tsx", "src/app/(storefront)/cart/page.tsx", "src/app/(storefront)/orders/page.tsx" -Pattern '\.toFixed\(\s*2\s*\)' -ErrorAction SilentlyContinue
Check "R1.2 No decimal .toFixed(2) price formatting in utils/storefront/catalog" ($null -eq $toFixedMatches -or $toFixedMatches.Count -eq 0) "$($toFixedMatches | ForEach-Object { "$($_.Filename):$($_.LineNumber)" } | Out-String)"
Check "R1.2 formatCurrency uses whole natural INR numbers (0 fraction digits)" ($null -ne $utilsTs -and $utilsTs -match 'currency:\s*"INR"' -and $utilsTs -match 'maximumFractionDigits:\s*0')

$srcNoSchema = Get-ChildItem -Path "src" -Recurse -File -Include *.ts,*.tsx | Where-Object { $_.FullName -notmatch 'src[\\/]lib[\\/]db[\\/]schema\.ts$' }
$budgetRefs = $srcNoSchema | Select-String -Pattern '(SEED_BUDGETS|BudgetMeter|budgetRepo|departmentBudgets|department_budgets)'
Check "R1.3 Departmental budgets remain removed outside schema.ts" ($null -eq $budgetRefs -or $budgetRefs.Count -eq 0) "$($budgetRefs | ForEach-Object { "$($_.Filename):$($_.LineNumber)" } | Out-String)"

$pkgRaw = Read-RepoFile "package.json"
$clerkRefs = Get-ChildItem -Path "src/middleware.ts", "src/app", "src/components" -Recurse -File -Include *.ts,*.tsx | Select-String -Pattern '(@clerk/nextjs|ClerkProvider|clerkMiddleware|useClerk)'
Check "R1.4 Clerk packages and runtime/UI/middleware references remain removed" (($pkgRaw -notmatch '@clerk/nextjs') -and ($null -eq $clerkRefs -or $clerkRefs.Count -eq 0))

$schemaTs = Read-RepoFile "src/lib/db/schema.ts"
Check "R1.5 autoApproveLimitCents and lowStockThreshold preserved in schema" ($null -ne $schemaTs -and $schemaTs -match 'autoApproveLimitCents' -and $schemaTs -match 'lowStockThreshold')

# ---------------------------------------------------------------------------
# R2. Git State, Build Blockers, CI/Migrations & Neon Pool
# ---------------------------------------------------------------------------
Write-Host "`n--- R2. Git State, Build Blockers, CI/Migrations & Neon Pool ---" -ForegroundColor Yellow

$mergeHeadExists = Test-Path ".git/MERGE_HEAD"
$conflictFiles = Get-ChildItem -Path "src", "drizzle", "tests", "package.json", ".eslintrc.json" -Recurse -File -Include *.ts,*.tsx,*.sql,*.json,*.ps1 |
    Where-Object { $_.Name -ne "verify-launch-readiness.ps1" } |
    Select-String -Pattern '^(<<<<<<<|=======|>>>>>>>)'
Check "R2.1 No paused git merge (.git/MERGE_HEAD absent) and zero conflict markers" (-not $mergeHeadExists -and ($null -eq $conflictFiles -or $conflictFiles.Count -eq 0))

$pkgValid = $false
if ($pkgRaw) {
    try {
        $pkgJson = $pkgRaw | ConvertFrom-Json
        $pkgValid = ($null -ne $pkgJson.devDependencies.tsx) -and ($null -ne $pkgJson.devDependencies.'@types/node') -and ($null -ne $pkgJson.devDependencies.'@types/ws') -and ($null -ne $pkgJson.devDependencies.typescript)
    } catch { $pkgValid = $false }
}
Check "R2.2 package.json is valid JSON with tsx, typescript, @types/node, @types/ws" $pkgValid

$eslintRaw = Read-RepoFile ".eslintrc.json"
$eslintValid = $false
if ($eslintRaw) {
    try {
        $eslintJson = $eslintRaw | ConvertFrom-Json
        $ext = @($eslintJson.extends)
        $eslintValid = ($ext -contains "next/core-web-vitals") -and ($ext -contains "next/typescript")
    } catch { $eslintValid = $false }
}
Check "R2.3 .eslintrc.json exists with next/core-web-vitals and next/typescript" $eslintValid

$migrationSql = Read-RepoFile "drizzle/migrations/0001_sync_schema.sql"
$journalRaw = Read-RepoFile "drizzle/migrations/meta/_journal.json"
$journalValid = $false
if ($journalRaw) {
    try {
        $journalJson = $journalRaw | ConvertFrom-Json
        $journalValid = @($journalJson.entries | Where-Object { $_.tag -eq "0001_sync_schema" }).Count -ge 1
    } catch { $journalValid = $false }
}
$sqlValid = ($null -ne $migrationSql) -and
    ($migrationSql -match 'password_hash') -and
    ($migrationSql -match 'session_version') -and
    ($migrationSql -match 'failed_login_attempts') -and
    ($migrationSql -match 'locked_until') -and
    ($migrationSql -match 'password_reset_tokens') -and
    ($migrationSql -match 'uploaded_images') -and
    ($migrationSql -match 'notification_email') -and
    ($migrationSql -match 'approval_alert_mode') -and
    ($migrationSql -match 'low_stock_alerts_enabled') -and
    ($migrationSql -match 'weekly_digest_enabled') -and
    ($migrationSql -match "SET DEFAULT 'INR'") -and
    ($migrationSql -match 'idempotency_key') -and
    ($migrationSql -match 'orders_user_idempotency_key_idx')
Check "R2.4 drizzle/migrations/0001_sync_schema.sql and _journal.json cover full schema drift + idempotency_key" ($journalValid -and $sqlValid)

Check "R2.5 schema.ts defines orders.idempotencyKey and orders_user_idempotency_key_idx" (
    $null -ne $schemaTs -and
    $schemaTs -match 'idempotencyKey:\s*varchar\("idempotency_key"' -and
    $schemaTs -match 'orders_user_idempotency_key_idx'
)

$dbIndex = Read-RepoFile "src/lib/db/index.ts"
Check "R2.6 db/index.ts imports ws, sets webSocketConstructor, and attaches pool error listener" (
    $null -ne $dbIndex -and
    $dbIndex -match 'import\s+ws\s+from\s+"ws"' -and
    $dbIndex -match 'neonConfig\.webSocketConstructor' -and
    $dbIndex -match 'pool\.on\("error"'
)

$uploadsRoute = Read-RepoFile "src/app/api/uploads/[filename]/route.ts"
Check "R2.7 uploads/[filename]/route.ts wraps Buffer in new Uint8Array(...)" (
    $null -ne $uploadsRoute -and
    $uploadsRoute -match 'new\s+NextResponse\(\s*new\s+Uint8Array\('
)

$auditRepo = Read-RepoFile "src/repositories/audit.repo.ts"
$auditWhereBeforeOrder = $false
if ($auditRepo) {
    $auditWhereBeforeOrder = ($auditRepo -match '\.from\(schema\.auditLogs\)[\s\S]*?\.leftJoin\(schema\.users[\s\S]*?\.where\(whereClause\)[\s\S]*?\.orderBy\(') -and
        ($auditRepo -notmatch '\.orderBy\([^)]*\)\s*\.limit\([^)]*\)\s*\.offset\([^)]*\)\s*;\s*if\s*\(\s*whereClause\s*\)')
}
Check "R2.8 audit.repo.ts applies .where(whereClause) before .orderBy/.limit/.offset and joins users" (
    $null -ne $auditRepo -and
    $auditWhereBeforeOrder -and
    $auditRepo -match 'adminUserName' -and
    $auditRepo -match 'adminUserEmail'
)

# ---------------------------------------------------------------------------
# R3. Concurrency, AB-BA Deadlock Elimination & Atomic Counters
# ---------------------------------------------------------------------------
Write-Host "`n--- R3. Concurrency, Deadlock Prevention & Atomic Counters ---" -ForegroundColor Yellow

$apiHandler = Read-RepoFile "src/lib/http/api-handler.ts"
$idempInTryCatch = $false
$timeoutSafeLock = $false
if ($apiHandler) {
    $idempInTryCatch = ($apiHandler -match 'try\s*\{[\s\S]{0,400}acquireIdempotencyLock\(') -and
        ($apiHandler -match 'saveIdempotencyResponse\(') -and
        ($apiHandler -match 'releaseIdempotencyLock\(')
    # In catch block: must check timeout BEFORE releasing lock (or guard releaseIdempotencyLock with !hasTimedOut / !isTimeout)
    # and attach both .then and .catch on executionPromise when timed out
    $timeoutSafeLock = ($apiHandler -match 'executionPromise\s*\.then\(') -and
        ($apiHandler -match '\.catch\(') -and
        ($apiHandler -match 'hasTimedOut\s*\|\|') -and
        ($apiHandler -match 'REQUEST_TIMEOUT') -and
        ($apiHandler -notmatch 'catch\s*\([^)]*\)\s*\{\s*(?:if\s*\(timeoutTimer\)\s*clearTimeout\(timeoutTimer\);\s*)?if\s*\(\s*idempotencyKey\s*&&\s*lockAcquired\s*\)\s*\{\s*(?:await\s+)?(?:bestEffortReleaseIdempotency|releaseIdempotencyLock)\(')
}
Check "R3.1 api-handler.ts wraps idempotency Redis calls in try/catch" $idempInTryCatch
Check "R3.2 api-handler.ts preserves idempotency lock on timeout and settles executionPromise with .then/.catch" $timeoutSafeLock

$orderService = Read-RepoFile "src/services/order.service.ts"
$createLockOrderOk = $false
$rejectLockOrderOk = $false
$cancelLockOrderOk = $false
$outsideTx23505Ok = $false
if ($orderService) {
    if ($orderService -match 'export async function createOrderWithACID[\s\S]*?(?=export async function approveOrder)') {
        $createBody = $Matches[0]
        $idxBatch = $createBody.IndexOf("productRepo.batchFindByIds")
        $idxCreate = $createBody.IndexOf("orderRepo.createOrderRecord")
        $createLockOrderOk = ($idxBatch -gt 0) -and ($idxCreate -gt $idxBatch)
        $outsideTx23505Ok = ($createBody -match 'findByUserAndIdempotencyKey') -and ($orderService -match '23505') -and ($createBody -match 'catch\s*\(')
    }
    if ($orderService -match 'export async function rejectOrder[\s\S]*?(?=export async function cancelOrder)') {
        $rejectBody = $Matches[0]
        $idxBatch = $rejectBody.IndexOf("productRepo.batchFindByIds")
        $idxUpdate = $rejectBody.IndexOf("orderRepo.updatePendingStatusAtomically")
        $rejectLockOrderOk = ($idxBatch -gt 0) -and ($idxUpdate -gt $idxBatch)
    }
    if ($orderService -match 'export async function cancelOrder[\s\S]*$') {
        $cancelBody = $Matches[0]
        $idxBatch = $cancelBody.IndexOf("productRepo.batchFindByIds")
        $idxUpdate = $cancelBody.IndexOf("orderRepo.updatePendingStatusAtomically")
        $cancelLockOrderOk = ($idxBatch -gt 0) -and ($idxUpdate -gt $idxBatch)
    }
}
Check "R3.3 order.service.ts locks products BEFORE orders in createOrderWithACID, rejectOrder, and cancelOrder" ($createLockOrderOk -and $rejectLockOrderOk -and $cancelLockOrderOk)
Check "R3.4 order.service.ts handles idempotencyKey lookup & 23505 recovery outside txDb.transaction" $outsideTx23505Ok

$orderRepo = Read-RepoFile "src/repositories/order.repo.ts"
$no4DigitOrderNum = ($null -ne $orderRepo) -and ($orderRepo -notmatch '1000\s*\+\s*Math\.random\(\)\s*\*\s*9000')
$hasSafeOrderNum = ($null -ne $orderRepo) -and ($orderRepo -match 'randomBytes|randomUUID') -and ($orderRepo -match '23505') -and ($orderRepo -match '\.transaction\(') -and ($orderRepo -match 'findByUserAndIdempotencyKey')
Check "R3.5 order.repo.ts uses collision-safe 6+ char orderNumber, savepoint 23505 retry, and findByUserAndIdempotencyKey" ($no4DigitOrderNum -and $hasSafeOrderNum)

$loginRoute = Read-RepoFile "src/app/api/auth/login/route.ts"
Check "R3.6 login/route.ts increments failedLoginAttempts atomically in SQL" (
    $null -ne $loginRoute -and
    $loginRoute -match '\$\{schema\.users\.failedLoginAttempts\}\s*\+\s*1' -and
    $loginRoute -match 'CASE WHEN'
)

$inventoryService = Read-RepoFile "src/services/inventory.service.ts"
Check "R3.7 inventory.service.ts computes oldStock from updatedProduct.stockQuantity - input.delta" (
    $null -ne $inventoryService -and
    $inventoryService -match 'updatedProduct\.stockQuantity\s*-\s*input\.delta'
)

$productSchema = Read-RepoFile "src/lib/validators/product.schema.ts"
$productsRoute = Read-RepoFile "src/app/api/admin/products/route.ts"
Check "R3.8 product.schema.ts & admin/products/route.ts support atomic stockDelta and 400 mapping" (
    $null -ne $productSchema -and
    $productSchema -match 'stockDelta' -and
    $null -ne $productsRoute -and
    $productsRoute -match 'stockDelta' -and
    $productsRoute -match 'INSUFFICIENT_STOCK' -and
    $productsRoute -match '400'
)

# ---------------------------------------------------------------------------
# R4. Live PostgreSQL Queries & Approvals Portal
# ---------------------------------------------------------------------------
Write-Host "`n--- R4. Live PostgreSQL Joins & Dynamic Audit Log Users ---" -ForegroundColor Yellow

$orderRepoHasJoins = $false
if ($orderRepo) {
    $hasLiveJoins = ($orderRepo -match 'leftJoin\(schema\.users') -and
        ($orderRepo -match 'leftJoin\(schema\.departments') -and
        ($orderRepo -match 'listPendingApprovals') -and
        ($orderRepo -match 'listDepartmentOrders')
    $hasBatchItems = ($orderRepo -match 'inArray\(schema\.orderItems\.orderId') -and ($orderRepo -match 'productName')
    $orderRepoHasJoins = $hasLiveJoins -and $hasBatchItems
}
Check "R4.1 order.repo.ts joins users, departments, and batch-loads orderItems+products in listPendingApprovals & listDepartmentOrders" $orderRepoHasJoins

$auditLogsRoute = Read-RepoFile "src/app/api/admin/audit-logs/route.ts"
Check "R4.2 admin/audit-logs/route.ts removes USERS_MAP and uses dynamic adminUserName" (
    $null -ne $auditLogsRoute -and
    ($auditLogsRoute -notmatch 'USERS_MAP') -and
    ($auditLogsRoute -match 'log\.adminUserName')
)

# ---------------------------------------------------------------------------
# R5. Storefront Auth, Redirects, Cart Isolation & Mobile Nav
# ---------------------------------------------------------------------------
Write-Host "`n--- R5. Storefront Auth, Redirects, Checkout, Cart & Mobile Nav ---" -ForegroundColor Yellow

$middlewareTs = Read-RepoFile "src/middleware.ts"
$rootProtected = $false
if ($middlewareTs) {
    $rootNotInPublic = ($middlewareTs -notmatch 'pathname\s*===\s*"/"\s*\|\|') -and ($middlewareTs -notmatch '\|\|\s*pathname\s*===\s*"/"')
    $setsRedirectParam = $middlewareTs -match 'searchParams\.set\(\s*"redirect"'
    $rootProtected = $rootNotInPublic -and $setsRedirectParam
}
Check "R5.1 middleware.ts protects / and sets ?redirect= parameter on /login redirect" $rootProtected

$loginPage = Read-RepoFile "src/app/(auth)/login/page.tsx"
Check "R5.2 login/page.tsx reads redirect and redirect_url via sanitizeRedirectPath" (
    $null -ne $loginPage -and
    $loginPage -match 'get\("redirect"\)' -and
    $loginPage -match 'get\("redirect_url"\)' -and
    $loginPage -match 'sanitizeRedirectPath'
)

$useCheckout = Read-RepoFile "src/hooks/useCheckout.ts"
Check "R5.3 useCheckout.ts reads data.orderId, supports notes, and uses stable idempotencyKeyRef" (
    $null -ne $useCheckout -and
    $useCheckout -match 'data\.orderId' -and
    $useCheckout -match 'idempotencyKeyRef' -and
    $useCheckout -match 'inFlightRef'
)

$cartDrawer = Read-RepoFile "src/components/storefront/CartDrawer.tsx"
$cartPage = Read-RepoFile "src/app/(storefront)/cart/page.tsx"
Check "R5.4 CartDrawer redirects with placedOrder/success and cart/page.tsx uses useCheckout" (
    $null -ne $cartDrawer -and $cartDrawer -match 'placedOrder' -and
    $null -ne $cartPage -and $cartPage -match 'useCheckout'
)

$ordersPage = Read-RepoFile "src/app/(storefront)/orders/page.tsx"
Check "R5.5 orders/page.tsx wraps useSearchParams in Suspense and renders confirmation banner" (
    $null -ne $ordersPage -and
    $ordersPage -match 'Suspense' -and
    $ordersPage -match 'useSearchParams' -and
    $ordersPage -match 'order-confirmation-banner'
)

$cartContext = Read-RepoFile "src/lib/cart-context.tsx"
$personaSwitcher = Read-RepoFile "src/components/shared/PersonaSwitcher.tsx"
Check "R5.6 PersonaSwitcher decouples via auth-session-changed event without calling useCart" (
    $null -ne $personaSwitcher -and
    ($personaSwitcher -notmatch 'useCart') -and
    ($personaSwitcher -match 'auth-session-changed')
)
Check "R5.7 CartProvider scopes localStorage key per userId, validates JSON, and clears on user change" (
    $null -ne $cartContext -and
    $cartContext -match 'office_store_cart_' -and
    ($cartContext -match 'office_store_cart_\$\{' -or $cartContext -match '\$\{CART_KEY_PREFIX\}\$\{userId\}') -and
    $cartContext -match 'auth-session-changed' -and
    $cartContext -match 'Array\.isArray' -and
    ($cartContext -match 'setItems\(\[\]\)' -or $cartContext -match 'items:\s*\[\]')
)

$navbar = Read-RepoFile "src/components/storefront/StorefrontNavbar.tsx"
Check "R5.8 StorefrontNavbar provides mobile (< 768px) navigation links for Catalog, Cart, and Orders" (
    $null -ne $navbar -and
    $navbar -match 'md:hidden' -and
    ($navbar -match 'href="/cart"' -or ($navbar -match '"/cart"' -and $navbar -match 'href=\{link\.href\}')) -and
    ($navbar -match 'href="/orders"' -or ($navbar -match '"/orders"' -and $navbar -match 'href=\{link\.href\}'))
)

# ---------------------------------------------------------------------------
# R6. Admin Catalog, Approvals Notes, Role Navigation & v1 Cleanup
# ---------------------------------------------------------------------------
Write-Host "`n--- R6. Admin Portal, UUID Validation & v1 Cleanup ---" -ForegroundColor Yellow

Check "R6.1 admin/catalog/page.tsx renders modalError inside modals, string stock delta, SKU/lowStock/isActive inputs, null SKU normalization, and CsvUploader" (
    $null -ne $catalogPage -and
    $catalogPage -match 'modalError' -and
    $catalogPage -match 'stockInputText' -and
    $catalogPage -match 'product-sku-input' -and
    $catalogPage -match 'product-low-stock-input' -and
    $catalogPage -match 'product-active-checkbox' -and
    $catalogPage -match '\.trim\(\)\s*\|\|\s*null' -and
    ($catalogPage -match '<CsvUploader')
)

$uuidFiles = @(
    "src/app/api/admin/products/route.ts",
    "src/app/api/admin/products/[productId]/stock/route.ts",
    "src/app/api/admin/categories/route.ts",
    "src/app/api/orders/[orderId]/approve/route.ts",
    "src/app/api/orders/[orderId]/cancel/route.ts",
    "src/app/api/admin/orders/route.ts",
    "src/app/api/admin/users/route.ts"
)
$missingUuidGuards = @()
foreach ($f in $uuidFiles) {
    $content = Read-RepoFile $f
    if (-not $content -or ($content -notmatch 'isUuid') -or ($content -notmatch '22P02|23503|23505')) {
        $missingUuidGuards += $f
    }
}
Check "R6.2 All UUID route/query/body endpoints validate UUIDs and handle PG constraint codes (22P02/23503/23505) as 400" ($missingUuidGuards.Count -eq 0) "$($missingUuidGuards -join ', ')"

$approvalsPage = Read-RepoFile "src/app/(admin)/admin/approvals/page.tsx"
Check "R6.3 admin/approvals/page.tsx displays order.notes in expanded details" (
    $null -ne $approvalsPage -and
    $approvalsPage -match 'order\.notes'
)

$adminLayout = Read-RepoFile "src/app/(admin)/admin/layout.tsx"
$adminUsersPage = Read-RepoFile "src/app/(admin)/admin/users/page.tsx"
Check "R6.4 admin/layout.tsx scopes sidebar links (including /admin/users) by userRole and renders Admin Users page" (
    $null -ne $adminLayout -and
    $adminLayout -match 'userRole' -and
    $adminLayout -match 'ADMIN' -and
    $adminLayout -match '/admin/users' -and
    $null -ne $adminUsersPage
)

$csvUploader = Read-RepoFile "src/components/admin/CsvUploader.tsx"
$ruleBuilder = Read-RepoFile "src/components/admin/DynamicRuleBuilder.tsx"
$settingsPage = Read-RepoFile "src/app/(admin)/admin/settings/page.tsx"
$digestHidden = $false
if ($settingsPage) {
    # Ensure Daily Digest option is hidden/removed and weeklyDigest toggle is hidden/removed from UI
    $digestHidden = ($settingsPage -notmatch 'value="daily"') -and ($settingsPage -notmatch 'Weekly Department Spend Summary')
}
Check "R6.5 CsvUploader disabled for v1, DynamicRuleBuilder supports readOnly, and settings/page.tsx hides unbacked digest options & locks Admin-only controls" (
    $null -ne $csvUploader -and ($csvUploader -match 'disabled' -or $csvUploader -match 'unavailable in v1') -and
    $null -ne $ruleBuilder -and $ruleBuilder -match 'readOnly' -and
    $null -ne $settingsPage -and $digestHidden -and ($settingsPage -match 'readOnly=\{userRole !== "ADMIN"\}')
)

Write-Host ""
if ($failures -gt 0) {
    Write-Host "FAILED: $failures launch readiness check(s) failed." -ForegroundColor Red
    exit 1
} else {
    Write-Host "ALL LAUNCH READINESS STATIC CHECKS PASSED." -ForegroundColor Green
    exit 0
}
