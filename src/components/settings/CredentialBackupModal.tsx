"use client";

import { useMemo, useRef, useState } from "react";
import { Dialog } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { SegmentGroup } from "@/components/ui/segment-group";
import { useConfigStore } from "@/store/useConfigStore";
import { toast } from "@/store/useFeedbackStore";
import {
  buildCredentialsBackupFilename,
  buildCredentialsPayloadFromConfig,
  countCredentialSlots,
  decryptCredentials,
  encryptCredentials,
  mergeCredentialsIntoConfig,
  parseCredentialBackupJson,
  serializeCredentialsBackup,
  type CredentialImportMode,
  type CredentialPayload,
} from "@/services/credentialBackup";
import type { CredentialsBackupEnvelope } from "@/types/backup";
import { Download, Eye, EyeOff, KeyRound, ShieldAlert, Upload, X } from "lucide-react";

interface CredentialBackupModalProps {
  isOpen: boolean;
  onClose: () => void;
}

type Mode = "export" | "import";

interface ImportPreview {
  envelope: CredentialsBackupEnvelope;
  payload: CredentialPayload;
  slotCount: number;
  fileName: string;
}

function downloadJsonFile(content: string, fileName: string) {
  const blob = new Blob([content], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const labelStyle: React.CSSProperties = {
  fontWeight: 600,
  color: "var(--text-main)",
  fontSize: "0.8rem",
};

const hintStyle: React.CSSProperties = {
  color: "var(--text-muted)",
  lineHeight: 1.5,
  fontSize: "0.76rem",
};

export function CredentialBackupModal({ isOpen, onClose }: CredentialBackupModalProps) {
  const [mode, setMode] = useState<Mode>("export");

  // Export state
  const [exportPassword, setExportPassword] = useState("");
  const [exportConfirm, setExportConfirm] = useState("");
  const [showExportPassword, setShowExportPassword] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);

  // Import state
  const [importPassword, setImportPassword] = useState("");
  const [showImportPassword, setShowImportPassword] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importMode, setImportMode] = useState<CredentialImportMode>("merge");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [pendingEnvelope, setPendingEnvelope] = useState<CredentialsBackupEnvelope | null>(null);
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  // Slot count preview reads the live store once when the dialog renders.
  const liveSlotCount = useMemo(() => {
    const aiConfig = useConfigStore.getState().aiConfig;
    return countCredentialSlots(buildCredentialsPayloadFromConfig(aiConfig));
    // Recomputed each open; intentionally not subscribed to store churn.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const passwordsMatch = exportPassword.length > 0 && exportPassword === exportConfirm;
  const canExport = passwordsMatch && !exportBusy && liveSlotCount > 0;

  const resetSensitiveState = () => {
    setExportPassword("");
    setExportConfirm("");
    setShowExportPassword(false);
    setImportPassword("");
    setShowImportPassword(false);
    setPreview(null);
    setPendingEnvelope(null);
    setImportFileName(null);
  };

  const handleClose = () => {
    resetSensitiveState();
    onClose();
  };

  const clearPreview = () => {
    setPreview(null);
  };

  const handleExport = async () => {
    if (liveSlotCount === 0) {
      toast.warning("当前没有可备份的 API 密钥");
      return;
    }
    if (!exportPassword) {
      toast.warning("请输入备份密码");
      return;
    }
    if (exportPassword !== exportConfirm) {
      toast.warning("两次输入的密码不一致");
      return;
    }
    setExportBusy(true);
    try {
      const payload = buildCredentialsPayloadFromConfig(useConfigStore.getState().aiConfig);
      const envelope = await encryptCredentials(payload, exportPassword);
      downloadJsonFile(serializeCredentialsBackup(envelope), buildCredentialsBackupFilename());
      toast.success(`已导出加密凭据备份：${envelope.meta.slotCount} 个密钥槽位`);
      handleClose();
    } catch (err: any) {
      toast.error(err?.message || "导出凭据备份失败");
    } finally {
      setExportBusy(false);
    }
  };

  const handleImportFile = async (file: File | undefined) => {
    if (!file) return;
    setImportFileName(file.name);
    setPreview(null);
    setPendingEnvelope(null);
    setImportBusy(true);
    try {
      const text = await file.text();
      const envelope = parseCredentialBackupJson(text);
      setPendingEnvelope(envelope);
      if (!importPassword) {
        toast.info("文件格式正确，请输入解密密码后点击「解密预览」");
        return;
      }
      const payload = await decryptCredentials(envelope, importPassword);
      setPreview({ envelope, payload, slotCount: countCredentialSlots(payload), fileName: file.name });
    } catch (err: any) {
      toast.error(err?.message || "导入凭据备份失败");
    } finally {
      setImportBusy(false);
    }
  };

  const handleDecrypt = async () => {
    if (!pendingEnvelope) {
      if (!importFileName) toast.warning("请先选择凭据备份文件");
      else importInputRef.current?.click();
      return;
    }
    if (!importPassword) {
      toast.warning("请输入解密密码");
      return;
    }
    setImportBusy(true);
    try {
      const payload = await decryptCredentials(pendingEnvelope, importPassword);
      setPreview({
        envelope: pendingEnvelope,
        payload,
        slotCount: countCredentialSlots(payload),
        fileName: importFileName ?? "snapripper-credentials",
      });
    } catch (err: any) {
      toast.error(err?.message || "解密凭据备份失败");
    } finally {
      setImportBusy(false);
    }
  };

  const handleImport = async () => {
    if (!preview) {
      toast.warning("请先成功解密凭据备份文件");
      return;
    }
    setImportBusy(true);
    try {
      const current = useConfigStore.getState().aiConfig;
      const merged = mergeCredentialsIntoConfig(
        { apiKey: current.apiKey, apiKeys: current.apiKeys },
        preview.payload,
        importMode
      );
      useConfigStore.setState({
        aiConfig: {
          ...current,
          apiKey: merged.apiKey,
          apiKeys: merged.apiKeys,
        },
      });
      toast.success(
        importMode === "merge"
          ? `已合并导入 ${preview.slotCount} 个密钥槽位（仅补充文件中的槽位，未切换当前供应商）`
          : `已替换导入 ${preview.slotCount} 个密钥槽位（未切换当前供应商）`
      );
      handleClose();
    } catch (err: any) {
      toast.error(err?.message || "导入凭据失败");
    } finally {
      setImportBusy(false);
    }
  };

  return (
    <Dialog.Root
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) handleClose();
      }}
    >
      <Dialog.Backdrop style={{ zIndex: 130 }} />
      <Dialog.Positioner style={{ zIndex: 140 }}>
        <Dialog.Content
          style={{
            width: "min(620px, 94vw)",
            maxHeight: "86vh",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
          }}
        >
          <header
            style={{
              padding: "0.85rem 1.15rem",
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              borderBottom: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
              <KeyRound size={16} style={{ color: "var(--accent)" }} />
              <Dialog.Title style={{ fontSize: "0.95rem", fontWeight: 600, margin: 0 }}>
                加密凭据备份
              </Dialog.Title>
            </div>
            <Dialog.CloseTrigger asChild>
              <Button
                variant="ghost"
                size="xs"
                pill
                aria-label="关闭凭据备份"
                onClick={handleClose}
                style={{ width: 28, height: 28, padding: 0, color: "var(--text-muted)" }}
              >
                <X size={15} />
              </Button>
            </Dialog.CloseTrigger>
          </header>

          <div
            style={{
              padding: "1rem 1.15rem",
              overflowY: "auto",
              display: "flex",
              flexDirection: "column",
              gap: "0.8rem",
              fontSize: "0.8rem",
            }}
          >
            <SegmentGroup<Mode>
              value={mode}
              onChange={(value) => setMode(value)}
              options={[
                { value: "export", label: (<><Download size={13} /> 导出凭据</>) },
                { value: "import", label: (<><Upload size={13} /> 导入凭据</>) },
              ]}
              size="sm"
              fullWidth
              ariaLabel="凭据备份模式"
              disabled={exportBusy || importBusy}
            />

            {mode === "export" ? (
              <>
                <Dialog.Description
                  style={{
                    margin: 0,
                    padding: "0.55rem 0.75rem",
                    borderRadius: "0.6rem",
                    backgroundColor: "var(--bg-subtle)",
                    border: "1px solid var(--border-subtle)",
                    color: "var(--text-muted)",
                    lineHeight: 1.55,
                  }}
                >
                  把当前全部 API 密钥打包为一个加密文件（AES-GCM + PBKDF2-SHA256）。明文密钥只会以加密文件形式离开本机。
                </Dialog.Description>

                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
                  <span style={labelStyle}>当前密钥槽位</span>
                  <Badge variant="outline" size="sm" style={{ fontSize: "0.68rem" }}>
                    {liveSlotCount} 个
                  </Badge>
                </div>
                {liveSlotCount === 0 && (
                  <div style={hintStyle}>当前没有可备份的 API 密钥，请先在 AI 设置中填写密钥。</div>
                )}

                <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                  <label style={labelStyle} htmlFor="credential-export-password">备份密码</label>
                  <div style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
                    <Input
                      id="credential-export-password"
                      type={showExportPassword ? "text" : "password"}
                      value={exportPassword}
                      onChange={(e) => setExportPassword(e.target.value)}
                      placeholder="输入备份密码（越长越安全）"
                      autoComplete="new-password"
                      disabled={exportBusy}
                      style={{ flex: 1 }}
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      pill
                      onClick={() => setShowExportPassword((v) => !v)}
                      aria-label={showExportPassword ? "隐藏密码" : "显示密码"}
                      style={{ width: 32, height: 32, padding: 0, color: "var(--text-muted)", flexShrink: 0 }}
                    >
                      {showExportPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </Button>
                  </div>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                  <label style={labelStyle} htmlFor="credential-export-confirm">再次输入密码</label>
                  <Input
                    id="credential-export-confirm"
                    type={showExportPassword ? "text" : "password"}
                    value={exportConfirm}
                    onChange={(e) => setExportConfirm(e.target.value)}
                    placeholder="再次输入备份密码确认"
                    autoComplete="new-password"
                    disabled={exportBusy}
                  />
                  {exportConfirm.length > 0 && exportPassword.length > 0 && exportPassword !== exportConfirm && (
                    <span style={{ ...hintStyle, color: "var(--error, var(--text-muted))" }}>两次输入的密码不一致</span>
                  )}
                </div>

                <div
                  role="note"
                  style={{
                    display: "flex",
                    alignItems: "flex-start",
                    gap: "0.5rem",
                    padding: "0.6rem 0.75rem",
                    borderRadius: "0.6rem",
                    border: "1px solid var(--border-subtle)",
                    backgroundColor: "var(--bg-subtle)",
                    color: "var(--text-muted)",
                    lineHeight: 1.5,
                  }}
                >
                  <ShieldAlert size={14} style={{ color: "var(--warning, var(--accent))", flexShrink: 0, marginTop: 1 }} />
                  <div>
                    <strong style={{ color: "var(--text-main)" }}>忘记密码无法恢复。</strong>{" "}
                    密码只用于本机派生加密密钥，不会上传或保存。请使用密码管理器保管，并妥善备份导出的加密文件。
                  </div>
                </div>
              </>
            ) : (
              <>
                <Dialog.Description
                  style={{
                    margin: 0,
                    padding: "0.55rem 0.75rem",
                    borderRadius: "0.6rem",
                    backgroundColor: "var(--bg-subtle)",
                    border: "1px solid var(--border-subtle)",
                    color: "var(--text-muted)",
                    lineHeight: 1.55,
                  }}
                >
                  选择之前导出的加密凭据文件并输入密码，解密后预览密钥槽位数量，再决定合并或替换。导入凭据不会切换当前激活的供应商。
                </Dialog.Description>

                <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                  <label style={labelStyle} htmlFor="credential-import-password">解密密码</label>
                  <div style={{ display: "flex", gap: "0.4rem", alignItems: "center" }}>
                    <Input
                      id="credential-import-password"
                      type={showImportPassword ? "text" : "password"}
                      value={importPassword}
                      onChange={(e) => {
                        setImportPassword(e.target.value);
                        if (preview) clearPreview();
                      }}
                      placeholder="输入导出时使用的密码"
                      autoComplete="current-password"
                      disabled={importBusy}
                      style={{ flex: 1 }}
                    />
                    <Button
                      variant="ghost"
                      size="sm"
                      pill
                      onClick={() => setShowImportPassword((v) => !v)}
                      aria-label={showImportPassword ? "隐藏密码" : "显示密码"}
                      style={{ width: 32, height: 32, padding: 0, color: "var(--text-muted)", flexShrink: 0 }}
                    >
                      {showImportPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </Button>
                  </div>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "0.35rem" }}>
                  <span style={labelStyle}>凭据备份文件</span>
                  <input
                    ref={importInputRef}
                    type="file"
                    accept=".json,application/json"
                    style={{ display: "none" }}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      void handleImportFile(file);
                      e.target.value = "";
                    }}
                  />
                  <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={importBusy}
                      onClick={() => importInputRef.current?.click()}
                    >
                      <Upload size={13} />
                      选择文件
                    </Button>
                    {importFileName && (
                      <Badge variant="outline" size="sm" style={{ fontSize: "0.68rem", maxWidth: "100%" }}>
                        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 320 }}>{importFileName}</span>
                      </Badge>
                    )}
                  </div>
                  <span style={hintStyle}>选择文件后将自动尝试解密；密码错误或文件损坏时会提示原因，不会写入任何密钥。若先选了文件，再输入密码后点击「解密预览」即可。</span>
                </div>

                {pendingEnvelope && !preview && (
                  <div style={{ display: "flex", alignItems: "center", gap: "0.5rem", flexWrap: "wrap" }}>
                    <span style={hintStyle}>已读取凭据文件，请确认密码后解密预览。</span>
                    <Button variant="subtle" size="sm" disabled={importBusy} onClick={() => void handleDecrypt()}>
                      <KeyRound size={13} />
                      解密预览
                    </Button>
                  </div>
                )}

                {preview && (
                  <div
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      gap: "0.5rem",
                      padding: "0.6rem 0.75rem",
                      borderRadius: "0.6rem",
                      border: "1px solid var(--border-subtle)",
                      backgroundColor: "var(--bg-subtle)",
                    }}
                  >
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "0.5rem", flexWrap: "wrap" }}>
                      <span style={labelStyle}>解密成功</span>
                      <Badge variant="subtle" size="sm" style={{ fontSize: "0.68rem" }}>
                        {preview.slotCount} 个密钥槽位
                      </Badge>
                    </div>
                    <span style={hintStyle}>
                      文件导出于 {preview.envelope.exportedAt}。下方选择如何写入本机密钥池；无论哪种方式都不会切换当前供应商。
                    </span>
                    <SegmentGroup<CredentialImportMode>
                      value={importMode}
                      onChange={(value) => setImportMode(value)}
                      options={[
                        { value: "merge", label: "合并（保留本机其他槽位）" },
                        { value: "replace", label: "替换（以文件为准）" },
                      ]}
                      size="sm"
                      fullWidth
                      ariaLabel="凭据导入方式"
                      disabled={importBusy}
                    />
                    <span style={hintStyle}>
                      {importMode === "merge"
                        ? "合并：文件里的槽位覆盖同名槽位，本机独有的槽位保持不变。"
                        : "替换：本机密钥池将被文件内容替换（文件未包含的槽位将被清除）。"}
                    </span>
                  </div>
                )}

                {!preview && !pendingEnvelope && importFileName && !importBusy && (
                  <div style={hintStyle}>
                    若已输入密码仍未解密，请确认文件为 snapripper-credentials 加密备份且密码正确，然后重新选择文件。
                  </div>
                )}
              </>
            )}
          </div>

          <footer
            style={{
              padding: "0.75rem 1.15rem",
              borderTop: "1px solid var(--border-subtle)",
              backgroundColor: "var(--bg-surface)",
              display: "flex",
              justifyContent: "flex-end",
              alignItems: "center",
              gap: "0.5rem",
              flexShrink: 0,
            }}
          >
            <Button variant="ghost" size="sm" onClick={handleClose} disabled={exportBusy || importBusy}>
              取消
            </Button>
            {mode === "export" ? (
              <Button variant="solid" size="sm" onClick={() => void handleExport()} disabled={!canExport}>
                <Download size={13} />
                {exportBusy ? "加密导出中…" : "导出加密凭据"}
              </Button>
            ) : (
              <Button variant="solid" size="sm" onClick={() => void handleImport()} disabled={!preview || importBusy}>
                <Upload size={13} />
                {importBusy ? "导入中…" : "导入凭据"}
              </Button>
            )}
          </footer>
        </Dialog.Content>
      </Dialog.Positioner>
    </Dialog.Root>
  );
}
