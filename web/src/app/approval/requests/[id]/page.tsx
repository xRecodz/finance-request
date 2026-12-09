"use client";

import { FormEvent, useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { AlertTriangle, FileUp, ShieldAlert, Upload } from "lucide-react";
import { DocumentPreviewPanel } from "@/components/DocumentPreviewPanel";
import { StatusBadge } from "@/components/StatusBadge";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { formatDateTime, formatLocaleInput, formatRupiah, parseLocaleNumber, trackLabel } from "@/lib/format";
import type { RequestRow } from "@/lib/types";

export default function ApprovalDetailPage() {
  const params = useParams<{ id: string }>();
  const { user } = useAuth();
  const [data, setData] = useState<RequestRow | null>(null);
  const [approvedAmount, setApprovedAmount] = useState("");
  const [note, setNote] = useState("");
  const [forceNote, setForceNote] = useState("");
  const [disbursementRef, setDisbursementRef] = useState("");
  const [disbursementAmount, setDisbursementAmount] = useState("");
  const [proof, setProof] = useState<File | null>(null);
  const [missingProof, setMissingProof] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await api<{ data: RequestRow }>(`/api/requests/${params.id}`);
    setData(res.data);
    setApprovedAmount(formatLocaleInput(res.data.approvedAmount ?? res.data.totalAmount));
    setDisbursementAmount(formatLocaleInput(res.data.approvedAmount ?? res.data.totalAmount));
  }, [params.id]);

  useEffect(() => {
    void load();
  }, [load]);

  async function act(path: string, body?: BodyInit | object, isForm = false) {
    setBusy(true);
    setError("");
    try {
      if (isForm) {
        await api(path, { method: "POST", formData: body as FormData });
      } else {
        await api(path, { method: "POST", body: JSON.stringify(body || {}) });
      }
      await load();
      setNote("");
      return true;
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Aksi gagal");
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function onApprove(e: FormEvent) {
    e.preventDefault();
    if (data?.status !== "MENUNGGU_MANAGER") {
      const amount = parseLocaleNumber(approvedAmount);
      if (!Number.isFinite(amount) || amount < 0) {
        setError("Nominal disetujui harus berupa angka (boleh pakai koma/titik ribuan)");
        return;
      }
      await act(`/api/approvals/${params.id}/approve`, { approvedAmount: amount, note: note || null });
      return;
    }
    await act(`/api/approvals/${params.id}/approve`, { note: note || null });
  }

  async function onForceApproveManager(e: FormEvent) {
    e.preventDefault();
    if (forceNote.trim().length < 3) {
      setError("Alasan paksa approve manager wajib diisi (minimal 3 karakter)");
      return;
    }
    const amount = parseLocaleNumber(approvedAmount);
    if (!Number.isFinite(amount) || amount < 0) {
      setError("Nominal disetujui harus berupa angka (boleh pakai koma/titik ribuan)");
      return;
    }
    const managerName = data?.manager?.name || "Manager";
    if (
      !window.confirm(
        `Yakin ingin memaksa approve tahap ${managerName} dan langsung meneruskan ke tahap pencairan?`
      )
    ) {
      return;
    }
    if (
      await act(`/api/approvals/${params.id}/force-approve-manager`, {
        approvedAmount: amount,
        note: forceNote.trim(),
      })
    ) {
      setForceNote("");
    }
  }

  async function onReject() {
    if (!note.trim()) {
      setError("Alasan penolakan wajib diisi");
      return;
    }
    await act(`/api/approvals/${params.id}/reject`, { note });
  }

  async function onRevise() {
    if (!note.trim()) {
      setError("Catatan revisi wajib diisi");
      return;
    }
    await act(`/api/approvals/${params.id}/revise`, { note });
  }

  async function onDisburse(e: FormEvent) {
    e.preventDefault();
    if (!proof) {
      setError("Bukti transfer wajib dipilih sebelum menandai sudah ditransfer");
      return;
    }
    const amount = parseLocaleNumber(disbursementAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Nominal pencairan harus berupa angka lebih dari 0 (boleh pakai koma/titik ribuan)");
      return;
    }
    const fd = new FormData();
    if (disbursementRef) fd.append("disbursementRef", disbursementRef);
    fd.append("amount", String(amount));
    if (note) fd.append("note", note);
    if (proof) fd.append("proof", proof);
    if (await act(`/api/approvals/${params.id}/disburse`, fd, true)) setProof(null);
  }

  async function onUploadMissingProof(e: FormEvent) {
    e.preventDefault();
    if (!missingProof) {
      setError("Pilih file bukti transfer terlebih dahulu");
      return;
    }
    const fd = new FormData();
    fd.append("proof", missingProof);
    if (await act(`/api/approvals/${params.id}/transfer-proof`, fd, true)) setMissingProof(null);
  }

  async function onVerifyLpj(approve: boolean) {
    if (!data?.lpj) return;
    if (!approve && !note.trim()) {
      setError("Alasan penolakan LPJ wajib diisi");
      return;
    }
    await act(`/api/lpj/${data.lpj.id}/verify`, { approve, note: note || null });
  }

  if (!data) return <div className="text-sli-muted">Memuat...</div>;

  const isPureManager = user?.role === "MANAGER";
  const canActAsAssignedManager =
    user?.role === "ADMIN" || Boolean(data.manager && user && data.manager.id === user.id);

  const stageLabel =
    data.status === "MENUNGGU_MANAGER"
      ? "Tahap Manager"
      : data.status === "MENUNGGU_APPROVAL"
        ? data.track === "DIREKTUR"
          ? "Tahap Sekretariat"
          : "Tahap Finance"
        : null;

  const showManagerDecision = data.status === "MENUNGGU_MANAGER" && canActAsAssignedManager;
  const assignedOfficer = user?.role === "ADMIN" || (data.workflowVersion && data.workflowVersion >= 2
    ? data.disbursementOfficer?.id === user?.id : data.approver?.id === user?.id);
  const canForceApproveManager =
    data.status === "MENUNGGU_MANAGER" &&
    !isPureManager &&
    (user?.role === "ADMIN" ||
      ((data.disbursementOfficer?.id === user?.id || data.approver?.id === user?.id) &&
        Boolean(user?.canDisburse || user?.role === "APPROVER")));
  const showForceManagerApprove =
    canForceApproveManager &&
    (!showManagerDecision || user?.role === "ADMIN");
  const showFinanceDecision = data.status === "MENUNGGU_APPROVAL" && !isPureManager && assignedOfficer;
  const showDisburse = data.status === "DISETUJUI" && assignedOfficer;
  const canVerifyLpj =
    assignedOfficer || (user?.canVerifyLpj && data.track === "FINANCE");
  const showLpjVerify = data.status === "LPJ_MENUNGGU" && data.lpj && canVerifyLpj;
  const hasTransferProof = (data.attachments || []).some((file) => file.kind === "BUKTI_TRANSFER");
  const showMissingTransferProof =
    assignedOfficer &&
    ["DICAIRKAN", "LPJ_MENUNGGU", "LPJ_DITOLAK", "SELESAI"].includes(data.status) &&
    !hasTransferProof;
  const parsedDisbursement = parseLocaleNumber(disbursementAmount);
  const disburseDiff =
    Number.isFinite(parsedDisbursement) ? parsedDisbursement - data.totalAmount : 0;

  return (
    <div className="space-y-5">
      <div>
        <p className="text-xs font-semibold uppercase tracking-[0.16em] text-sli-muted">{data.number}</p>
        <h1 className="brand-mark mt-1 text-3xl font-bold">{data.title}</h1>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <StatusBadge status={data.status} label={data.statusLabel} />
          {stageLabel ? (
            <span className="rounded-full bg-sli-red-soft px-2.5 py-0.5 text-xs font-semibold text-sli-red">
              {stageLabel}
            </span>
          ) : null}
          <span className="text-sm text-sli-muted">
            {data.requester.name} · {trackLabel(data.track)}
          </span>
        </div>
        {data.manager ? (
          <p className="mt-1 text-sm text-sli-muted">Penyetuju: {data.manager.name}</p>
        ) : null}
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Box label="Dana Diajukan" value={formatRupiah(data.totalAmount)} tone="requested" />
        <Box
          label="Dana Disetujui"
          value={data.approvedAmount != null ? formatRupiah(data.approvedAmount) : "Belum diputuskan"}
        />
        <Box
          label="Dana Dicairkan"
          value={data.disbursedAmount != null ? formatRupiah(data.disbursedAmount) : "Belum dicairkan"}
          tone={data.disbursedAmount != null ? "disbursed" : "default"}
          hint={
            data.disbursedAmount != null && data.disbursedAmount !== data.totalAmount
              ? `Selisih dari pengajuan: ${formatRupiah(data.disbursedAmount - data.totalAmount)}`
              : data.disbursedAt
                ? `Dicairkan ${formatDateTime(data.disbursedAt)}`
                : undefined
          }
        />
        <Box label="Dikirim" value={formatDateTime(data.submittedAt)} />
      </div>

      <DocumentPreviewPanel data={data} onChanged={() => void load()} />

      {error ? <div className="rounded-xl bg-sli-red-soft px-3 py-2 text-sm text-sli-red">{error}</div> : null}

      {showManagerDecision ? (
        <form onSubmit={onApprove} className="panel space-y-3 rounded-2xl p-5">
          <h2 className="font-semibold">Keputusan manager</h2>
          <p className="text-sm text-sli-muted">
            Setujui untuk meneruskan ke petugas pencairan, atau minta revisi / tolak.
          </p>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold">Catatan</span>
            <textarea className="input min-h-20" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className="btn-primary rounded-xl px-4 py-2 text-sm font-semibold">
              Setujui & teruskan ke pencairan
            </button>
            <button
              type="button"
              disabled={busy}
              className="btn-ghost rounded-xl px-4 py-2 text-sm font-semibold"
              onClick={() => void onRevise()}
            >
              Minta Revisi
            </button>
            <button
              type="button"
              disabled={busy}
              className="rounded-xl bg-sli-red-soft px-4 py-2 text-sm font-semibold text-sli-red"
              onClick={() => void onReject()}
            >
              Tolak
            </button>
          </div>
        </form>
      ) : null}

      {showForceManagerApprove ? (
        <form
          onSubmit={onForceApproveManager}
          className="panel space-y-3 rounded-2xl border-2 border-amber-300 bg-amber-50/70 p-5"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 shrink-0 text-amber-700" size={22} />
            <div>
              <h2 className="font-semibold text-amber-950">Paksa Approve Manager</h2>
              <p className="mt-1 text-sm text-amber-900">
                Pengajuan ini masih menunggu persetujuan{" "}
                <strong>{data.manager?.name || "Manager"}</strong>. Jika dana sudah dicairkan atau
                manager lupa / terlalu lama merespons, Anda dapat memaksa approve tahap ini untuk
                langsung melanjutkan ke pencairan. Tindakan ini dicatat di riwayat audit.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {[
              "Dana telah dicairkan",
              "Manager lupa / terlalu lama merespons",
              "Kebutuhan mendesak",
            ].map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setForceNote(preset)}
                className="rounded-full border border-amber-300 bg-white px-3 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100"
              >
                {preset}
              </button>
            ))}
          </div>

          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-amber-950">Nominal disetujui</span>
            <input
              className="input bg-white"
              type="text"
              inputMode="decimal"
              placeholder="Contoh 1.020.003"
              value={approvedAmount}
              onChange={(e) => setApprovedAmount(e.target.value)}
              required
            />
          </label>

          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold text-amber-950">
              Alasan paksa approve (wajib)
            </span>
            <textarea
              className="input min-h-20 bg-white"
              placeholder="Contoh: Dana sudah ditransfer / manager belum merespons..."
              value={forceNote}
              onChange={(e) => setForceNote(e.target.value)}
              minLength={3}
              required
            />
          </label>

          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-amber-700 disabled:opacity-60"
          >
            <ShieldAlert size={16} />
            Paksa Approve Manager & Lanjut ke Pencairan
          </button>
        </form>
      ) : null}

      {showFinanceDecision ? (
        <form onSubmit={onApprove} className="panel space-y-3 rounded-2xl p-5">
          <h2 className="font-semibold">Keputusan approval</h2>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold">Nominal disetujui</span>
            <input
              className="input"
              type="text"
              inputMode="decimal"
              placeholder="Contoh 1.020.003"
              value={approvedAmount}
              onChange={(e) => setApprovedAmount(e.target.value)}
              required
            />
          </label>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold">Catatan</span>
            <textarea className="input min-h-20" value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className="btn-primary rounded-xl px-4 py-2 text-sm font-semibold">
              Setujui
            </button>
            <button
              type="button"
              disabled={busy}
              className="btn-ghost rounded-xl px-4 py-2 text-sm font-semibold"
              onClick={() => void onRevise()}
            >
              Minta Revisi
            </button>
            <button
              type="button"
              disabled={busy}
              className="rounded-xl bg-sli-red-soft px-4 py-2 text-sm font-semibold text-sli-red"
              onClick={() => void onReject()}
            >
              Tolak
            </button>
          </div>
        </form>
      ) : null}

      {showDisburse ? (
        <form onSubmit={onDisburse} className="panel space-y-3 rounded-2xl p-5">
          <h2 className="font-semibold">Pencairan dana</h2>
          <label className="block"><span className="mb-1 block text-sm font-semibold">Nominal aktual dicairkan</span>
            <input className="input" type="text" inputMode="decimal" placeholder="Contoh 1.020.003"
              value={disbursementAmount} onChange={(e) => setDisbursementAmount(e.target.value)} required />
            <span className="mt-1 block text-xs text-sli-muted">
              Dana diajukan: <strong>{formatRupiah(data.totalAmount)}</strong>
              {Number.isFinite(parsedDisbursement) && disburseDiff !== 0 ? (
                <span className="ml-2 font-semibold text-amber-700">
                  (Selisih: {formatRupiah(disburseDiff)})
                </span>
              ) : null}
            </span>
          </label>
          <input
            className="input"
            placeholder="Referensi transfer (opsional)"
            value={disbursementRef}
            onChange={(e) => setDisbursementRef(e.target.value)}
          />
          <textarea
            className="input min-h-20"
            placeholder="Catatan pencairan"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <label className="block rounded-xl border-2 border-dashed border-sli-red/35 bg-sli-red-soft/40 p-4">
            <span className="flex items-center gap-2 font-semibold text-sli-red">
              <Upload size={19} /> Bukti transfer (wajib)
            </span>
            <span className="mt-1 block text-xs text-sli-muted">JPG, PNG, WEBP, HEIC, atau PDF. Pastikan file benar sebelum menyelesaikan transfer.</span>
            <input
              className="input mt-3 bg-white"
              type="file"
              accept=".jpg,.jpeg,.png,.webp,.heic,.pdf,image/jpeg,image/png,image/webp,image/heic,application/pdf"
              required
              onChange={(e) => setProof(e.target.files?.[0] || null)}
            />
            {proof ? <span className="mt-2 block text-xs font-semibold text-emerald-700">Dipilih: {proof.name}</span> : null}
          </label>
          <button type="submit" disabled={busy} className="btn-primary rounded-xl px-4 py-2 text-sm font-semibold">
            <span className="inline-flex items-center gap-2"><FileUp size={17} /> Tandai Sudah Ditransfer</span>
          </button>
        </form>
      ) : null}

      {showMissingTransferProof ? (
        <form onSubmit={onUploadMissingProof} className="panel space-y-3 rounded-2xl border-2 border-amber-300 bg-amber-50 p-5">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 shrink-0 text-amber-700" size={22} />
            <div>
              <h2 className="font-semibold text-amber-950">Bukti transfer belum dilampirkan</h2>
              <p className="mt-1 text-sm text-amber-900">Dana sudah ditandai dicairkan. Lengkapi bukti agar dokumen pengajuan dan audit transaksi lengkap.</p>
            </div>
          </div>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold">Perbaiki / upload bukti transfer</span>
            <input
              className="input bg-white"
              type="file"
              accept=".jpg,.jpeg,.png,.webp,.heic,.pdf,image/jpeg,image/png,image/webp,image/heic,application/pdf"
              required
              onChange={(e) => setMissingProof(e.target.files?.[0] || null)}
            />
          </label>
          <button type="submit" disabled={busy} className="btn-primary inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold">
            <Upload size={17} /> Upload Bukti Transfer
          </button>
        </form>
      ) : null}

      {showLpjVerify ? (
        <div className="panel space-y-3 rounded-2xl p-5">
          <h2 className="font-semibold">Verifikasi LPJ</h2>
          <p className="text-sm text-sli-muted">
            Realisasi {formatRupiah(data.lpj!.totalRealisasi)} · Sisa {formatRupiah(data.lpj!.sisaDana)}
          </p>
          <ul className="space-y-2 text-sm">
            {(data.lpj!.items || []).map((item) => (
              <li key={item.id} className="flex justify-between gap-3 border-b border-sli-line pb-2">
                <span>{item.description}</span>
                <span className="font-semibold">{formatRupiah(item.amount)}</span>
              </li>
            ))}
          </ul>
          <textarea
            className="input min-h-20"
            placeholder="Catatan verifikasi"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <div className="flex gap-2">
            <button
              type="button"
              disabled={busy}
              className="btn-primary rounded-xl px-4 py-2 text-sm font-semibold"
              onClick={() => void onVerifyLpj(true)}
            >
              Setujui LPJ
            </button>
            <button
              type="button"
              disabled={busy}
              className="btn-ghost rounded-xl px-4 py-2 text-sm font-semibold"
              onClick={() => void onVerifyLpj(false)}
            >
              Tolak LPJ
            </button>
          </div>
        </div>
      ) : null}

      <div className="panel rounded-2xl p-5">
        <h2 className="mb-3 font-semibold">Timeline</h2>
        <ul className="space-y-3">
          {(data.logs || []).map((log) => (
            <li key={log.id} className="border-b border-sli-line pb-3 text-sm">
              <p className="font-semibold">
                {log.action} · {log.actor?.name || "Sistem"}
              </p>
              <p className="text-sli-muted">{formatDateTime(log.createdAt)}</p>
              {log.note ? <p className="mt-1">{log.note}</p> : null}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function Box({
  label,
  value,
  hint,
  tone = "default",
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "default" | "requested" | "disbursed";
}) {
  const toneClass =
    tone === "disbursed"
      ? "border-emerald-200 bg-emerald-50/70"
      : tone === "requested"
        ? "border-sli-red/25 bg-sli-red-soft/35"
        : "";
  const valueClass =
    tone === "disbursed"
      ? "text-emerald-800"
      : tone === "requested"
        ? "text-sli-red"
        : "";
  return (
    <div className={`panel rounded-2xl p-4 ${toneClass}`}>
      <p className="text-xs uppercase tracking-[0.12em] text-sli-muted">{label}</p>
      <p className={`mt-1 text-lg font-bold ${valueClass}`}>{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-sli-muted">{hint}</p> : null}
    </div>
  );
}
