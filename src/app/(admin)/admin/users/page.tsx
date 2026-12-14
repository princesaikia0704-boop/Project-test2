"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  Users,
  RefreshCw,
  Search,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Building2,
} from "lucide-react";

interface AdminUserRow {
  id: string;
  name: string;
  email: string;
  role: "EMPLOYEE" | "MANAGER" | "ADMIN";
  departmentId: string | null;
  departmentName: string | null;
  createdAt: string;
}

interface DepartmentOption {
  id: string;
  name: string;
  code: string;
}

function getRoleBadgeStyle(role: AdminUserRow["role"]): string {
  switch (role) {
    case "ADMIN":
      return "bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800";
    case "MANAGER":
      return "bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800";
    default:
      return "bg-ui-subtle text-ui-body border-ui-border";
  }
}

export default function AdminUsersPage() {
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [departments, setDepartments] = useState<DepartmentOption[]>([]);
  const [draftDepartments, setDraftDepartments] = useState<Record<string, string>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [savingUserId, setSavingUserId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [unassignedOnly, setUnassignedOnly] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const fetchUsers = useCallback(async () => {
    try {
      setIsLoading(true);
      const res = await fetch("/api/admin/users");
      if (res.ok) {
        const data: {
          users?: AdminUserRow[];
          departments?: DepartmentOption[];
        } = await res.json();
        const loadedUsers = Array.isArray(data.users) ? data.users : [];
        const loadedDepts = Array.isArray(data.departments) ? data.departments : [];
        setUsers(loadedUsers);
        setDepartments(loadedDepts);

        const initialDrafts: Record<string, string> = {};
        for (const u of loadedUsers) {
          initialDrafts[u.id] = u.departmentId ?? "";
        }
        setDraftDepartments(initialDrafts);
        setErrorMessage(null);
      } else if (res.status === 403) {
        setErrorMessage(
          "Access Restricted: User directory management requires Administrator permissions."
        );
        setUsers([]);
      } else {
        setErrorMessage("Failed to load user directory. Please try again.");
      }
    } catch (err) {
      console.error("Failed to fetch admin users", err);
      setErrorMessage("Network error occurred while loading users.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  const unassignedCount = useMemo(
    () => users.filter((u) => !u.departmentId).length,
    [users]
  );

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (unassignedOnly && u.departmentId) return false;
      if (!q) return true;
      return (
        u.name.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        (u.departmentName && u.departmentName.toLowerCase().includes(q))
      );
    });
  }, [users, unassignedOnly, searchQuery]);

  const handleDraftChange = (userId: string, nextDeptId: string) => {
    setDraftDepartments((prev) => ({
      ...prev,
      [userId]: nextDeptId,
    }));
    setStatusMessage(null);
  };

  const handleSaveDepartment = async (user: AdminUserRow) => {
    const draftVal = draftDepartments[user.id] ?? "";
    const targetDeptId = draftVal === "" ? null : draftVal;

    if (targetDeptId === (user.departmentId ?? null)) {
      return;
    }

    try {
      setSavingUserId(user.id);
      setErrorMessage(null);
      setStatusMessage(null);

      const res = await fetch("/api/admin/users", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: user.id,
          departmentId: targetDeptId,
        }),
      });

      const payload: {
        message?: string;
        user?: AdminUserRow;
      } = await res.json().catch(() => ({}));

      if (!res.ok) {
        setErrorMessage(payload.message || "Failed to update user department.");
        return;
      }

      const updatedUser = payload.user;
      if (updatedUser) {
        setUsers((prev) =>
          prev.map((row) => (row.id === updatedUser.id ? updatedUser : row))
        );
        setDraftDepartments((prev) => ({
          ...prev,
          [updatedUser.id]: updatedUser.departmentId ?? "",
        }));
        setStatusMessage(
          updatedUser.departmentName
            ? `Assigned ${updatedUser.name} to ${updatedUser.departmentName}.`
            : `Cleared department assignment for ${updatedUser.name}.`
        );
      } else {
        await fetchUsers();
      }
    } catch (err) {
      console.error("Failed to update user department", err);
      setErrorMessage("Network error while updating user department.");
    } finally {
      setSavingUserId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-ui-ink tracking-tight flex items-center gap-2">
            <Users className="w-6 h-6 text-blue-600 dark:text-blue-400 shrink-0" />
            <span>Users &amp; Departments</span>
          </h1>
          <p className="text-sm text-ui-muted mt-0.5">
            Assign departments to newly registered employees and manage organizational routing
          </p>
        </div>

        <div className="flex items-center gap-2">
          {unassignedCount > 0 && (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800">
              <AlertTriangle className="w-3.5 h-3.5" />
              {unassignedCount} Unassigned
            </span>
          )}

          <button
            type="button"
            onClick={fetchUsers}
            disabled={isLoading}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-ui-border bg-ui-card hover:bg-ui-subtle text-xs font-semibold text-ui-body transition shadow-xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin" : ""}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-ui-card border border-ui-border rounded-xl p-4 shadow-sm flex flex-col sm:flex-row gap-3 sm:items-center justify-between">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-ui-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by user name, email, or department..."
            aria-label="Search users"
            className="w-full pl-9 pr-3 py-2 text-xs bg-ui-subtle border border-ui-border rounded-lg text-ui-ink placeholder:text-ui-muted focus:outline-none focus:ring-2 focus:ring-ui-accent focus:bg-ui-card"
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setUnassignedOnly((prev) => !prev)}
            className={`px-3 py-2 rounded-lg text-xs font-bold border transition ${
              unassignedOnly
                ? "bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-700"
                : "bg-ui-subtle text-ui-body border-ui-border hover:bg-ui-card"
            }`}
          >
            {unassignedOnly ? "Showing Unassigned Only" : "Show Unassigned Only"}
          </button>
        </div>
      </div>

      {/* Feedback Banners */}
      {errorMessage && (
        <div className="p-4 ui-badge-danger rounded-xl text-xs font-medium flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {statusMessage && (
        <div className="p-4 bg-emerald-50 text-emerald-800 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800 rounded-xl text-xs font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{statusMessage}</span>
        </div>
      )}

      {/* User Directory */}
      <div className="bg-ui-card border border-ui-border rounded-xl shadow-sm overflow-hidden">
        {isLoading ? (
          <div className="p-6 space-y-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-12 bg-ui-subtle animate-pulse rounded-lg" />
            ))}
          </div>
        ) : filteredUsers.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Building2 className="w-8 h-8 text-ui-muted mx-auto opacity-60" />
            <p className="text-sm font-bold text-ui-ink">No matching users found</p>
            <p className="text-xs text-ui-muted">
              Try clearing your search query or switching filters.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-ui-border bg-ui-subtle text-[11px] font-bold uppercase tracking-wider text-ui-muted">
                    <th className="py-3 px-4">User</th>
                    <th className="py-3 px-4">Role</th>
                    <th className="py-3 px-4">Current Status</th>
                    <th className="py-3 px-4">Assign Department</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ui-divider text-xs">
                  {filteredUsers.map((user) => {
                    const draftDeptId = draftDepartments[user.id] ?? "";
                    const isDirty = (draftDeptId || null) !== (user.departmentId ?? null);
                    const isSaving = savingUserId === user.id;

                    return (
                      <tr key={user.id} className="hover:bg-ui-subtle/60 transition-colors">
                        <td className="py-3 px-4">
                          <div className="font-bold text-ui-ink">{user.name}</div>
                          <div className="text-[11px] text-ui-muted">{user.email}</div>
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase ${getRoleBadgeStyle(
                              user.role
                            )}`}
                          >
                            {user.role}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          {user.departmentName ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800">
                              <Building2 className="w-3 h-3" />
                              {user.departmentName}
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800">
                              <AlertTriangle className="w-3 h-3" />
                              Unassigned
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-2 max-w-sm">
                            <select
                              aria-label={`Department for ${user.name}`}
                              value={draftDeptId}
                              onChange={(e) => handleDraftChange(user.id, e.target.value)}
                              disabled={isSaving}
                              className="flex-1 min-w-[180px] px-2.5 py-1.5 rounded-lg border border-ui-border bg-ui-card text-xs text-ui-ink focus:outline-none focus:ring-2 focus:ring-ui-accent"
                            >
                              <option value="">Unassigned (No Department)</option>
                              {departments.map((dept) => (
                                <option key={dept.id} value={dept.id}>
                                  {dept.name} ({dept.code})
                                </option>
                              ))}
                            </select>

                            <button
                              type="button"
                              onClick={() => handleSaveDepartment(user)}
                              disabled={!isDirty || isSaving}
                              className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition shrink-0 ${
                                !isDirty || isSaving
                                  ? "bg-ui-subtle text-ui-muted border border-ui-border cursor-not-allowed"
                                  : "bg-ui-accent hover:bg-ui-accent-hover text-ui-accent-ink shadow-xs"
                              }`}
                            >
                              {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                              <span>{isSaving ? "Saving..." : "Save"}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-ui-divider">
              {filteredUsers.map((user) => {
                const draftDeptId = draftDepartments[user.id] ?? "";
                const isDirty = (draftDeptId || null) !== (user.departmentId ?? null);
                const isSaving = savingUserId === user.id;

                return (
                  <div key={user.id} className="p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-ui-ink truncate">{user.name}</p>
                        <p className="text-xs text-ui-muted truncate">{user.email}</p>
                      </div>
                      <span
                        className={`inline-flex px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase shrink-0 ${getRoleBadgeStyle(
                          user.role
                        )}`}
                      >
                        {user.role}
                      </span>
                    </div>

                    <div>
                      {user.departmentName ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800">
                          <Building2 className="w-3 h-3" />
                          {user.departmentName}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-50 text-amber-800 border border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800">
                          <AlertTriangle className="w-3 h-3" />
                          Unassigned
                        </span>
                      )}
                    </div>

                    <div className="flex flex-col sm:flex-row gap-2">
                      <select
                        aria-label={`Mobile department for ${user.name}`}
                        value={draftDeptId}
                        onChange={(e) => handleDraftChange(user.id, e.target.value)}
                        disabled={isSaving}
                        className="w-full px-2.5 py-2 rounded-lg border border-ui-border bg-ui-card text-xs text-ui-ink focus:outline-none focus:ring-2 focus:ring-ui-accent"
                      >
                        <option value="">Unassigned (No Department)</option>
                        {departments.map((dept) => (
                          <option key={dept.id} value={dept.id}>
                            {dept.name} ({dept.code})
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        onClick={() => handleSaveDepartment(user)}
                        disabled={!isDirty || isSaving}
                        className={`w-full sm:w-auto px-4 py-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition ${
                          !isDirty || isSaving
                            ? "bg-ui-subtle text-ui-muted border border-ui-border cursor-not-allowed"
                            : "bg-ui-accent hover:bg-ui-accent-hover text-ui-accent-ink shadow-xs"
                        }`}
                      >
                        {isSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>{isSaving ? "Saving..." : "Save Assignment"}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
