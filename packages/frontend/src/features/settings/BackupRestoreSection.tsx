import { useEffect, useRef, useState } from 'react';
import { settingsApi } from '@/services/api';
import { useAuthStore } from '@/store/auth.store';
import type { BackupPreview, EntityCounts, ServerBackupEntry } from '@nommable/shared';
import { Callout } from '@/components/Callout';
import { Download, Upload, Database, AlertTriangle, CheckCircle2, RefreshCw, History, Lock } from 'lucide-react';

/**
 * Backup & Restore section (issue #71, server list in #74) — the UI for the
 * #16 backup API.
 *
 * Rendered inside DataManagement (Settings → Data Management), which
 * SettingsPage only shows to admins — but this component also refuses
 * non-admins itself, so it is safe to render standalone.
 *
 * Flow:
 * - Export: GET /settings/backup/export → blob download (filename from
 *   Content-Disposition, e.g. nommable-backup-<ts>.zip).
 * - Server backups: GET /settings/backup/list → per-entry Download
 *   (GET /settings/backup/download/:name) and Restore (POST
 *   /settings/backup/restore/preview-server → the same preview → confirm
 *   flow below). Safety backups are written by the server before a restore.
 * - Restore: upload a .zip → POST /settings/backup/restore/preview →
 *   preview (manifest + counts + validation) → explicit checkbox +
 *   confirm → POST /settings/backup/restore/confirm { token, confirmed: true }.
 *   The server takes a safety backup of the current data before swapping.
 */

const COUNT_LABELS: Array<[keyof EntityCounts, string]> = [
  ['recipes', 'Recipes'],
  ['images', 'Images'],
  ['users', 'Users'],
  ['mealPlans', 'Meal plans'],
  ['shoppingLists', 'Shopping lists'],
  ['pantryItems', 'Pantry items'],
  ['batchPlans', 'Batch plans'],
];

function filenameFromDisposition(header: string | undefined, fallbackExt = '.zip'): string {
  const match = header?.match(/filename="([^"]+)"/);
  if (match?.[1]) return match[1];
  return `nommable-backup-${new Date().toISOString().replace(/[:.]/g, '-')}${fallbackExt}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Encrypted backups use the .zip.enc extension (the server also detects them by content). */
function isEncryptedFileName(name: string): boolean {
  return name.toLowerCase().endsWith('.zip.enc') || name.toLowerCase().endsWith('.enc');
}

export function BackupRestoreSection() {
  const { user } = useAuthStore();
  const isAdmin = user?.role === 'admin';

  const [lastBackupAt, setLastBackupAt] = useState<string | null>(null);
  const [lastRestoreAt, setLastRestoreAt] = useState<string | null>(null);

  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [exportSuccess, setExportSuccess] = useState('');
  const [encryptExport, setEncryptExport] = useState(false);
  const [exportPassphrase, setExportPassphrase] = useState('');

  const [serverBackups, setServerBackups] = useState<ServerBackupEntry[]>([]);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState('');
  const [downloadingName, setDownloadingName] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState('');

  const [restoreFile, setRestoreFile] = useState<File | null>(null);
  const [restorePassphrase, setRestorePassphrase] = useState('');
  const [preview, setPreview] = useState<BackupPreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const [restoreDone, setRestoreDone] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Best-effort: show when the last backup / restore happened.
    settingsApi
      .getSystemStatus()
      .then((res) => {
        setLastBackupAt(res.data.lastBackup.at);
        setLastRestoreAt(res.data.lastBackup.lastRestoreAt);
      })
      .catch(() => {});
  }, []);

  const refreshServerBackups = async () => {
    setListError('');
    setListLoading(true);
    try {
      const res = await settingsApi.listServerBackups();
      setServerBackups(res.data.backups ?? []);
    } catch {
      // A failed list degrades gracefully: the export/upload paths still work.
      setListError('Could not load server backups. Export and upload-restore still work.');
    } finally {
      setListLoading(false);
    }
  };

  useEffect(() => {
    void refreshServerBackups();
  }, []);

  if (!isAdmin) {
    return <p className="text-sm text-muted-foreground">Only admins can manage backups.</p>;
  }

  const handleExport = async () => {
    setExportError('');
    setExportSuccess('');
    if (encryptExport && !exportPassphrase) {
      setExportError('Enter a passphrase to encrypt the backup, or turn encryption off.');
      return;
    }
    setExporting(true);
    try {
      const res = encryptExport
        ? await settingsApi.exportBackupEncrypted(exportPassphrase)
        : await settingsApi.exportBackup();
      const blob = res.data as unknown as Blob;
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      const fallbackName = encryptExport ? '.zip.enc' : '.zip';
      link.download = filenameFromDisposition(
        res.headers?.['content-disposition'],
        fallbackName
      );
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setExportSuccess(
        encryptExport ? 'Encrypted backup downloaded.' : 'Backup downloaded.'
      );
      setLastBackupAt(new Date().toISOString());
      if (encryptExport) setExportPassphrase('');
    } catch (err: unknown) {
      const message =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Failed to export backup.';
      setExportError(message);
    } finally {
      setExporting(false);
    }
  };

  const downloadBlob = (blob: Blob, filename: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadServerBackup = async (name: string) => {
    setDownloadError('');
    setDownloadingName(name);
    try {
      const res = await settingsApi.downloadServerBackup(name);
      downloadBlob(res.data as unknown as Blob, name);
    } catch (err: unknown) {
      const message =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Failed to download backup.';
      setDownloadError(message);
    } finally {
      setDownloadingName(null);
    }
  };

  /** Preview a restore from a server-side backup — same preview → confirm flow as uploads. */
  const handlePreviewServerBackup = async (name: string, passphrase?: string) => {
    setPreviewError('');
    setPreview(null);
    setConfirmChecked(false);
    setConfirmError('');
    setRestoreDone(false);
    setPreviewing(true);
    try {
      const res = await settingsApi.previewServerRestore(name, passphrase || undefined);
      setPreview(res.data);
    } catch (err: unknown) {
      const message =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Failed to preview backup.';
      setPreviewError(message);
    } finally {
      setPreviewing(false);
    }
  };

  const handleSelectFile = (file: File | null) => {
    setRestoreFile(file);
    setRestorePassphrase('');
    setPreview(null);
    setPreviewError('');
    setConfirmChecked(false);
    setConfirmError('');
    setRestoreDone(false);
  };

  const handlePreview = async () => {
    if (!restoreFile) return;
    setPreviewError('');
    setPreview(null);
    setPreviewing(true);
    try {
      const formData = new FormData();
      formData.append('archive', restoreFile);
      if (isEncryptedFileName(restoreFile.name) && restorePassphrase) {
        formData.append('passphrase', restorePassphrase);
      }
      const res = await settingsApi.previewRestore(formData);
      setPreview(res.data);
    } catch (err: unknown) {
      const message =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Failed to preview backup. Is it a valid Nommable backup (.zip / .zip.enc)?';
      setPreviewError(message);
    } finally {
      setPreviewing(false);
    }
  };

  const handleConfirmRestore = async () => {
    if (!preview || !confirmChecked) return;
    setConfirmError('');
    setConfirming(true);
    try {
      await settingsApi.confirmRestore(preview.token);
      setRestoreDone(true);
      setPreview(null);
      setRestoreFile(null);
      setConfirmChecked(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err: unknown) {
      const message =
        (err as { response?: { data?: { error?: string } } })?.response?.data?.error ||
        'Failed to apply restore. The preview may have expired — upload the backup and preview it again.';
      setConfirmError(message);
    } finally {
      setConfirming(false);
    }
  };

  return (
    <div id="backup" className="border border-border bg-card rounded-2xl p-5 mb-6 scroll-mt-4">
      <h3 className="text-sm font-medium text-foreground flex items-center gap-2">
        <Database className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />
        Backup &amp; restore
      </h3>
      <p className="text-xs text-muted-foreground mt-0.5 mb-4">
        A backup contains the full database (recipes, pantry, meal plans, shopping lists,
        users) plus uploaded images. Before a restore is applied, the server takes a safety
        backup of the current data.
      </p>

      {(lastBackupAt || lastRestoreAt) && (
        <p className="text-xs tabular-nums text-muted-foreground mb-4">
          {lastBackupAt && (
            <>
              Last backup: {new Date(lastBackupAt).toLocaleString()}
              <br />
            </>
          )}
          {lastRestoreAt && <>Last restore: {new Date(lastRestoreAt).toLocaleString()}</>}
        </p>
      )}

      {/* Export */}
      <div className="mb-5">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <button
            type="button"
            onClick={handleExport}
            disabled={exporting}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium bg-primary text-primary-foreground rounded-xl hover:bg-primary/90 transition-colors disabled:opacity-50 shrink-0"
          >
            <Download className="w-4 h-4" />
            {exporting ? 'Exporting' : 'Download backup'}
          </button>
          <label className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={encryptExport}
              onChange={(e) => setEncryptExport(e.target.checked)}
            />
            <Lock className="w-3.5 h-3.5 text-muted-foreground" />
            Encrypt with a passphrase
          </label>
        </div>
        {encryptExport && (
          <div className="mt-3">
            <input
              type="password"
              value={exportPassphrase}
              onChange={(e) => setExportPassphrase(e.target.value)}
              placeholder="Backup passphrase"
              aria-label="Backup passphrase"
              autoComplete="new-password"
              className="w-full sm:w-80 px-3 py-2 text-xs border border-input bg-background text-foreground rounded-xl"
            />
            <p className="mt-2 text-xs text-muted-foreground flex items-start gap-1.5">
              <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
              <span>
                The backup is encrypted with AES-256-GCM using a key derived
                from this passphrase. <strong>There is no recovery</strong> — if
                the passphrase is lost, the backup cannot be restored. Store it
                somewhere safe, separate from the backup file.
              </span>
            </p>
          </div>
        )}
        {exportError && (
          <div className="mt-3">
            <Callout tone="error" role="alert">
              {exportError}
            </Callout>
          </div>
        )}
        {exportSuccess && (
          <div className="mt-3">
            <Callout tone="success">{exportSuccess}</Callout>
          </div>
        )}
      </div>

      {/* Server backups (issue #74) */}
      <div className="border-t border-border pt-4 mb-5">
        <div className="flex items-center justify-between gap-2 mb-2">
          <h4 className="text-xs font-medium text-foreground flex items-center gap-2">
            <History className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />
            Backups on this server
          </h4>
          <button
            type="button"
            onClick={() => void refreshServerBackups()}
            disabled={listLoading}
            className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium border border-input bg-background text-foreground rounded-lg hover:bg-muted transition-colors disabled:opacity-50"
          >
            <RefreshCw className="w-3 h-3" />
            {listLoading ? 'Loading' : 'Refresh'}
          </button>
        </div>
        <p className="text-xs text-muted-foreground mb-3">
          Safety backups are written by the server before a restore. Download or
          restore any backup from here — restoring goes through the same preview
          and confirmation as an upload.
        </p>
        {listError && (
          <div className="mb-3">
            <Callout tone="warning">{listError}</Callout>
          </div>
        )}
        {downloadError && (
          <div className="mb-3">
            <Callout tone="error" role="alert">
              {downloadError}
            </Callout>
          </div>
        )}
        {!listLoading && !listError && serverBackups.length === 0 && (
          <p className="text-xs text-muted-foreground">
            No backups on this server yet. Download one above, or restore from an
            uploaded archive below.
          </p>
        )}
        {serverBackups.length > 0 && (
          <ul className="space-y-2">
            {serverBackups.map((entry) => (
              <li
                key={entry.name}
                className="flex flex-col sm:flex-row sm:items-center gap-2 border border-border rounded-xl px-3 py-2"
              >
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-medium text-foreground truncate" title={entry.name}>
                    {entry.name}
                  </p>
                  <p className="text-xs tabular-nums text-muted-foreground">
                    {entry.status === 'ok'
                      ? `${formatBytes(entry.sizeBytes)} · ${new Date(entry.createdAt).toLocaleString()}`
                      : `Unreadable · ${entry.error ?? 'Unknown error'}`}
                  </p>
                </div>
                <span
                  className={`shrink-0 self-start sm:self-center text-xs font-medium px-2 py-0.5 rounded-full ${
                    entry.kind === 'safety'
                      ? 'bg-muted text-muted-foreground'
                      : 'bg-muted text-muted-foreground'
                  }`}
                >
                  {entry.kind === 'safety' ? 'Safety' : 'Export'}
                </span>
                {entry.status === 'ok' ? (
                  <div className="flex gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleDownloadServerBackup(entry.name)}
                      disabled={downloadingName === entry.name}
                      className="px-3 py-1.5 text-xs font-medium border border-input bg-background text-foreground rounded-lg hover:bg-muted transition-colors disabled:opacity-50"
                    >
                      {downloadingName === entry.name ? 'Downloading' : 'Download'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handlePreviewServerBackup(entry.name)}
                      disabled={previewing}
                      className="px-3 py-1.5 text-xs font-medium bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors disabled:opacity-50"
                    >
                      {previewing ? 'Previewing' : 'Restore'}
                    </button>
                  </div>
                ) : (
                  <span className="shrink-0 text-xs font-medium text-destructive">
                    Unreadable
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Restore */}
      <div className="border-t border-border pt-4">
        <h4 className="text-xs font-medium text-foreground flex items-center gap-2 mb-2">
          <Upload className="w-4 h-4 text-muted-foreground" strokeWidth={1.5} />
          Restore from an uploaded backup
        </h4>
        <p className="text-xs text-muted-foreground mb-3">
          Upload a backup archive (.zip, or .zip.enc for an encrypted backup).
          Nothing is changed until you preview it and explicitly confirm the restore.
        </p>

        <div className="flex flex-col sm:flex-row gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,.zip.enc"
            aria-label="Backup archive (.zip)"
            onChange={(e) => handleSelectFile(e.target.files?.[0] ?? null)}
            className="text-xs text-foreground file:mr-3 file:px-3 file:py-2 file:text-xs file:font-medium file:bg-muted file:text-foreground file:rounded-lg file:border file:border-input hover:file:bg-muted/80"
          />
          <button
            type="button"
            onClick={handlePreview}
            disabled={!restoreFile || previewing}
            className="px-4 py-2 text-xs font-medium border border-input bg-background text-foreground rounded-xl hover:bg-muted transition-colors disabled:opacity-50 shrink-0"
          >
            {previewing ? 'Previewing' : 'Preview restore'}
          </button>
        </div>

        {restoreFile && isEncryptedFileName(restoreFile.name) && (
          <div className="mt-3">
            <input
              type="password"
              value={restorePassphrase}
              onChange={(e) => setRestorePassphrase(e.target.value)}
              placeholder="Backup passphrase"
              aria-label="Backup passphrase for restore"
              autoComplete="off"
              className="w-full sm:w-80 px-3 py-2 text-xs border border-input bg-background text-foreground rounded-xl"
            />
            <p className="mt-1 text-xs text-muted-foreground">
              This is an encrypted backup — enter its passphrase to preview it.
            </p>
          </div>
        )}

        {previewError && (
          <div className="mt-3">
            <Callout tone="error" role="alert">
              {previewError}
            </Callout>
          </div>
        )}

        {preview && (
          <div className="mt-4 space-y-3">
            <Callout tone="info" title="Backup preview">
              <dl className="space-y-1">
                <div className="flex justify-between gap-4">
                  <dt>Created</dt>
                  <dd className="font-medium tabular-nums">
                    {new Date(preview.manifest.createdAt).toLocaleString()}
                  </dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt>App version</dt>
                  <dd className="font-medium">{preview.manifest.appVersion}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt>Format version</dt>
                  <dd className="font-medium tabular-nums">{preview.manifest.formatVersion}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt>Archive size</dt>
                  <dd className="font-medium tabular-nums">{formatBytes(preview.archiveSizeBytes)}</dd>
                </div>
                <div className="flex justify-between gap-4">
                  <dt>Upload files</dt>
                  <dd className="font-medium tabular-nums">{preview.manifest.uploadFileCount}</dd>
                </div>
              </dl>
              <div className="mt-3">
                <p className="font-medium mb-1">Contents (verified against the backup database):</p>
                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-1">
                  {COUNT_LABELS.map(([key, label]) => (
                    <div key={key} className="flex justify-between gap-2">
                      <dt>{label}</dt>
                      <dd className="font-medium tabular-nums">{preview.counts[key]}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              <p className="mt-2 text-xs tabular-nums">
                Preview expires {new Date(preview.expiresAt).toLocaleString()}.
              </p>
            </Callout>

            {preview.validation.warnings.length > 0 && (
              <Callout tone="warning" title="Warnings">
                <ul className="list-disc pl-4 space-y-0.5">
                  {preview.validation.warnings.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ul>
              </Callout>
            )}

            {!preview.validation.valid ? (
              <Callout tone="error" role="alert" title="This backup failed validation">
                <ul className="list-disc pl-4 space-y-0.5">
                  {preview.validation.errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
                <p className="mt-2">
                  The restore cannot be applied. Choose a different backup archive.
                </p>
              </Callout>
            ) : (
              <>
                <Callout tone="warning" title="Restore replaces all current data">
                  Restoring will replace the current database and uploads with this
                  backup&apos;s contents. The server takes a safety backup of the current
                  data first, and then restarts on the restored data.
                </Callout>
                <label className="flex items-start gap-2 text-xs font-medium text-foreground cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmChecked}
                    onChange={(e) => setConfirmChecked(e.target.checked)}
                    className="mt-0.5"
                  />
                  I understand this will replace all current data with the backup&apos;s
                  contents.
                </label>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleConfirmRestore}
                    disabled={!confirmChecked || confirming}
                    className="px-4 py-2 text-xs font-medium bg-destructive text-destructive-foreground rounded-xl hover:bg-destructive/90 transition-colors disabled:opacity-50"
                  >
                    {confirming ? 'Restoring' : 'Restore backup'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPreview(null);
                      setRestoreFile(null);
                      setConfirmChecked(false);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    className="px-4 py-2 text-xs font-medium border border-input bg-background text-foreground rounded-xl hover:bg-muted transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {confirmError && (
          <div className="mt-3">
            <Callout tone="error" role="alert">
              {confirmError}
            </Callout>
          </div>
        )}

        {restoreDone && (
          <div className="mt-3">
            <Callout tone="success" title="Restore applied">
              <p className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 flex-shrink-0 mt-0.5" />
                <span>
                  The server is restarting on the restored data. Wait a few seconds,
                  then reload the page.
                </span>
              </p>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="mt-3 px-4 py-2 text-xs font-medium bg-primary text-primary-foreground rounded-xl hover:bg-primary/90 transition-colors"
              >
                Reload page
              </button>
            </Callout>
          </div>
        )}
      </div>

      <p className="text-xs text-muted-foreground mt-4 flex items-start gap-1.5">
        <AlertTriangle className="w-3.5 h-3.5 flex-shrink-0 mt-0.5" />
        <span>
          Safety backups taken before a restore are kept on the server and listed
          above. They accumulate over time — delete unneeded ones from the
          server&apos;s backups directory if disk space matters.
        </span>
      </p>
    </div>
  );
}
