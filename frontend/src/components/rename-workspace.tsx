"use client";

import { useState, type FormEvent } from "react";
import { Pencil } from "lucide-react";
import { ApiError, api, errorMessage } from "@/lib/api";
import type { Workspace } from "@/lib/contracts";
import { useWorkspace } from "./workspace-provider";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { ErrorNotice } from "./ui/states";

export function RenameWorkspace() {
  const { workspace, role, selectedId, renamed } = useWorkspace();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [expectedName, setExpectedName] = useState("");
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [error, setError] = useState("");
  if (!workspace || role !== "OWNER") return null;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || conflict || !name.trim()) return;
    setBusy(true);
    setError("");
    try {
      renamed(
        await api<Workspace>(`/api/backend/workspaces/${selectedId}`, {
          method: "PATCH",
          body: JSON.stringify({ name: name.trim(), expectedName }),
        }),
      );
      setOpen(false);
    } catch (failure) {
      setError(
        failure instanceof ApiError && failure.status === 409
          ? "Tên workspace đã được thay đổi. Tải tên hiện tại rồi kiểm tra trước khi lưu."
          : errorMessage(failure),
      );
      setConflict(failure instanceof ApiError && failure.status === 409);
    } finally {
      setBusy(false);
    }
  }

  async function reload() {
    setBusy(true);
    try {
      const current = await api<Workspace>(`/api/backend/workspaces/${selectedId}`);
      renamed(current);
      setName(current.name);
      setExpectedName(current.name);
      setConflict(false);
      setError("");
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        variant="ghost"
        className="workspace-rename"
        onClick={() => {
          setName(workspace.name);
          setExpectedName(workspace.name);
          setError("");
          setConflict(false);
          setOpen(true);
        }}
      >
        <Pencil size={14} />
        Đổi tên workspace
      </Button>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (!busy) setOpen(value);
        }}
        title="Đổi tên workspace"
        description="Tên mới được cập nhật cho workspace hiện tại. Liên kết GitHub, thành viên và lịch sử vẫn được giữ."
      >
        <form className="form-stack" onSubmit={save}>
          {error && <ErrorNotice message={error} />}
          <label>
            Tên workspace mới
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              required
              maxLength={120}
              disabled={busy || conflict}
            />
          </label>
          {conflict && (
            <Button variant="outline" disabled={busy} onClick={reload}>
              Tải tên hiện tại
            </Button>
          )}
          <div className="dialog-actions">
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              Hủy
            </Button>
            <Button type="submit" disabled={busy || conflict || !name.trim()}>
              {busy ? "Đang lưu…" : "Lưu tên workspace"}
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
