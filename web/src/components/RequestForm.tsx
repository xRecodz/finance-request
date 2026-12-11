"use client";

import { FormEvent, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { OutletCombobox } from "@/components/OutletCombobox";
import { api, ApiError } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { type CategoryMode, type SekretariatDest } from "@/lib/approverCategories";
import { formatLocaleInput, formatRupiah, opwilLabel, parseLocaleNumber } from "@/lib/format";
import type {
  ApproverTrack,
  BusinessRoleOption,
  CategoryOption,
  Opwil,
  RequestRow,
} from "@/lib/types";

/** Qty/harga disimpan sebagai teks agar bisa ketik koma/titik saat input. */
type FormItem = {
  name: string;
  spec: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  note: string;
};

const emptyItem = (): FormItem => ({
  name: "",
  spec: "",
  quantity: "1",
  unit: "pcs",
  unitPrice: "",
  note: "",
});

const fieldLabels: Record<string, string> = {
  title: "Judul",
  purpose: "Keperluan",
  categoryId: "Kategori",
  neededDate: "Tanggal dibutuhkan",
  items: "Item",
  track: "Jalur pengajuan",
  destination: "Pengajuan kepada",
};

function formError(err: unknown): string {
  if (!(err instanceof ApiError)) return "Gagal menyimpan pengajuan";
  const details = Object.entries(err.fields || {}).flatMap(([field, messages]) =>
    (messages || []).map((message) => `${fieldLabels[field] || field}: ${message}`)
  );
  return details.length ? details.join(". ") : err.message;
}

function toDateInput(value?: string | null) {
  if (!value) return "";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return "";
  return d.toISOString().slice(0, 10);
}

type Props = {
  mode: "create" | "edit";
  initial?: RequestRow;
  onSave: (payload: Record<string, unknown>, submitNow: boolean, files: File[]) => Promise<void>;
};

export function RequestForm({ mode, initial, onSave }: Props) {
  const { user } = useAuth();
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [businessRole, setBusinessRole] = useState<BusinessRoleOption | null>(null);
  const appliedRoleDefaults = useRef(false);
  const [track, setTrack] = useState<ApproverTrack>(initial?.track || "DIREKTUR");
  const [type, setType] = useState<string>(initial?.type || "DANA");
  /** Head Office | Outlet — label UI; mapping ke approver di belakang layar. */
  const [dest, setDest] = useState<SekretariatDest>(initial?.destination || "HO");
  const [managerName, setManagerName] = useState("Memuat...");
  const [managerOptions, setManagerOptions] = useState<Array<{ id: string; name: string; nip: string }>>([]);
  const [selectedManagerId, setSelectedManagerId] = useState(initial?.manager?.id || "");
  const [officerName, setOfficerName] = useState("Memuat...");
  const [categoryId, setCategoryId] = useState(initial?.category?.id || "");
  const [outletQuery, setOutletQuery] = useState(initial?.category?.name || "");
  const [opwil, setOpwil] = useState<Opwil | "">(
    initial?.category?.opwil === "OPWIL_1" || initial?.category?.opwil === "OPWIL_2"
      ? initial.category.opwil
      : ""
  );
  const [title, setTitle] = useState(initial?.title || "");
  const [purpose, setPurpose] = useState(initial?.purpose || "");
  const [neededDate, setNeededDate] = useState(toDateInput(initial?.neededDate));
  const [bankName, setBankName] = useState(initial?.bankName || "");
  const [bankAccountNumber, setBankAccountNumber] = useState(initial?.bankAccountNumber || "");
  const [bankAccountHolder, setBankAccountHolder] = useState(initial?.bankAccountHolder || "");
  const [items, setItems] = useState<FormItem[]>(
    initial?.items?.length
      ? initial.items.map((item) => ({
          name: item.name,
          spec: item.spec || "",
          quantity: formatLocaleInput(Number(item.quantity)),
          unit: item.unit || "pcs",
          unitPrice: formatLocaleInput(Number(item.unitPrice)),
          note: item.note || "",
        }))
      : [emptyItem()]
  );
  const [reimbursementFiles, setReimbursementFiles] = useState<File[]>([]);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void api<{ data: CategoryOption[] }>("/api/meta/categories")
      .then(result => setCategories(result.data)).catch(() => {});
  }, []);

  useEffect(() => {
    if (!user?.businessRole) return;
    void api<{ data: BusinessRoleOption[] }>("/api/meta/business-roles")
      .then((result) => {
        const configuredRole = result.data.find((role) => role.code === user.businessRole) || null;
        setBusinessRole(configuredRole);
        if (mode === "create" && configuredRole && !appliedRoleDefaults.current) {
          appliedRoleDefaults.current = true;
          setTrack(configuredRole.defaultTrack);
          setDest(configuredRole.defaultDestination);
          setCategoryId("");
          setOutletQuery("");
          setOpwil("");
        }
      })
      .catch(() => {});
  }, [mode, user?.businessRole]);

  useEffect(() => {
    if (!user?.businessRole) return;
    const params = new URLSearchParams({ role: user.businessRole });
    if (user.homeOutletId) params.set("outletId", user.homeOutletId);
    void api<{
      data: { id: string; name: string; nip: string } | null;
      options?: Array<{ id: string; name: string; nip: string }>;
      message?: string;
    }>(`/api/meta/manager-preview?${params}`)
      .then((res) => {
        const opts = res.options && res.options.length > 0 ? res.options : res.data ? [res.data] : [];
        setManagerOptions(opts);
        setSelectedManagerId((prev) => {
          if (prev && opts.some((opt) => opt.id === prev)) return prev;
          return opts[0]?.id || "";
        });
        setManagerName(res.data?.name || res.message || "Belum diatur");
      })
      .catch(() => {
        setManagerOptions([]);
        setManagerName("Belum diatur");
      });
  }, [user?.businessRole, user?.homeOutletId]);

  const categoryMode: CategoryMode = dest === "OUTLET" ? "outlet" : "head_office";

  const visibleCategories = useMemo(() => {
    if (categoryMode === "outlet") {
      return categories.filter((c) => {
        const isOutlet = c.kind === "OUTLET" || c.code.startsWith("OUT_");
        if (!isOutlet) return false;
        if (!opwil) return false;
        return c.opwil === opwil;
      });
    }
    return categories.filter(
      (c) => (c.kind === "STANDARD" || !c.kind || !c.code.startsWith("OUT_")) && c.code !== "OPS"
    );
  }, [categories, categoryMode, opwil]);

  useEffect(() => {
    void api<{ data: { name: string } | null; message?: string }>(`/api/meta/disbursement-preview?track=${track}&destination=${dest}`)
      .then(result => setOfficerName(result.data?.name || result.message || "Belum diatur"))
      .catch(() => setOfficerName("Belum diatur"));
  }, [track, dest]);

  useEffect(() => {
    if (!categoryId || categories.length === 0) return;
    const stillValid = visibleCategories.some((c) => c.id === categoryId);
    if (!stillValid) {
      setCategoryId("");
      setOutletQuery("");
    }
  }, [categoryMode, visibleCategories, categoryId, categories.length]);

  useEffect(() => {
    if (mode !== "edit" || !initial?.category) return;
    const matched = categories.find((c) => c.id === initial.category?.id);
    const isOutlet =
      Boolean(initial.category.code?.startsWith("OUT_")) || matched?.kind === "OUTLET";
    if (!initial.destination) {
      setDest(isOutlet ? "OUTLET" : "HO");
    }
    const nextOpwil = initial.category.opwil || matched?.opwil;
    if (nextOpwil === "OPWIL_1" || nextOpwil === "OPWIL_2") setOpwil(nextOpwil);
  }, [mode, initial?.category, initial?.destination, categories]);

  const total = items.reduce(
    (sum, item) => sum + (parseLocaleNumber(item.quantity) || 0) * (parseLocaleNumber(item.unitPrice) || 0),
    0
  );
  const isRevisi = initial?.status === "REVISI";
  const existingProofs = (initial?.attachments || []).filter((file) => file.kind === "PENDUKUNG");
  const selectedCategory = categories.find((category) => category.id === categoryId);
  const skipsManager = track === "DIREKTUR" || selectedCategory?.code === "OPEN";
  const activeManager =
    managerOptions.find((opt) => opt.id === selectedManagerId) || managerOptions[0] || null;
  const displayedManagerName = activeManager?.name || managerName;

  function updateItem(index: number, patch: Partial<FormItem>) {
    setItems((prev) => prev.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  async function resolveCategoryId(): Promise<string | null> {
    if (categoryMode === "head_office") {
      return categoryId || null;
    }
    if (categoryId) return categoryId;
    const name = outletQuery.trim();
    if (!name) return null;
    if (!opwil) {
      throw new ApiError("Pilih Opwil terlebih dahulu sebelum menambah outlet baru", 400);
    }
    const res = await api<{ data: CategoryOption }>("/api/meta/outlets", {
      method: "POST",
      body: JSON.stringify({ name, opwil }),
    });
    setCategories((prev) =>
      prev.some((c) => c.id === res.data.id)
        ? prev.map((c) => (c.id === res.data.id ? { ...c, ...res.data, kind: "OUTLET" } : c))
        : [...prev, { ...res.data, kind: "OUTLET" }]
    );
    setCategoryId(res.data.id);
    return res.data.id;
  }

  function buildPayload(submitNow: boolean, resolvedCategoryId: string | null) {
    return {
      type,
      track,
      destination: dest,
      managerId: !skipsManager && managerOptions.length > 1 ? selectedManagerId || null : undefined,
      categoryId: resolvedCategoryId,
      title,
      purpose,
      neededDate: neededDate || null,
      bankName: bankName || null,
      bankAccountNumber: bankAccountNumber || null,
      bankAccountHolder: bankAccountHolder || null,
      items: items.map((item) => {
        const quantity = parseLocaleNumber(item.quantity);
        const unitPrice = parseLocaleNumber(item.unitPrice);
        return {
          name: item.name,
          spec: item.spec || null,
          quantity: Number.isFinite(quantity) ? quantity : 0,
          unit: item.unit || "pcs",
          unitPrice: Number.isFinite(unitPrice) ? unitPrice : 0,
          note: item.note || null,
        };
      }),
      submit: submitNow,
    };
  }

  async function submit(submitNow: boolean) {
    setError("");
    setSaving(true);
    try {
      for (const item of items) {
        const qty = parseLocaleNumber(item.quantity);
        const price = parseLocaleNumber(item.unitPrice);
        if (!Number.isFinite(qty) || qty <= 0) {
          throw new ApiError("Qty item harus berupa angka lebih dari 0 (boleh pakai koma)", 400);
        }
        if (!Number.isFinite(price) || price < 0) {
          throw new ApiError("Harga item harus berupa angka (boleh pakai koma/titik ribuan)", 400);
        }
      }
      const resolved = await resolveCategoryId();
      if (submitNow && !resolved) {
        throw new ApiError(
          categoryMode === "outlet" ? "Kategori outlet wajib diisi" : "Kategori wajib dipilih",
          400
        );
      }
      if (
        submitNow &&
        type === "REIMBURSEMENT" &&
        existingProofs.length === 0 &&
        reimbursementFiles.length === 0
      ) {
        throw new ApiError("Bukti pembayaran wajib diunggah untuk reimbursement", 400);
      }
      await onSave(buildPayload(submitNow, resolved), submitNow, reimbursementFiles);
    } catch (err) {
      setError(formError(err));
    } finally {
      setSaving(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void submit(true);
  }

  return (
    <form onSubmit={onSubmit} className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="brand-mark text-3xl font-bold">
            {mode === "create" ? "Buat Pengajuan" : isRevisi ? "Revisi Pengajuan" : "Edit Draft"}
          </h1>
          <p className="text-sli-muted">
            {mode === "create"
              ? "Isi detail permohonan dan item. Sekretariat dan Opening Outlet langsung ke petugas approval."
              : `${initial?.number || ""} — ubah data lalu simpan draft atau kirim ulang.`}
          </p>
        </div>
        {mode === "edit" ? (
          <Link
            href={`/pemohon/requests/${initial?.id}`}
            className="btn-ghost rounded-xl px-4 py-2 text-sm font-semibold"
          >
            Batal
          </Link>
        ) : null}
      </div>

      {isRevisi && initial?.decisionNote ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">Catatan revisi dari approver</p>
          <p className="mt-1 whitespace-pre-wrap">{initial.decisionNote}</p>
        </div>
      ) : null}

      <div className="panel grid gap-4 rounded-2xl p-5 md:grid-cols-2">
        <label className="block md:col-span-2">
          <span className="mb-1.5 block text-sm font-semibold">Judul pengajuan</span>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} minLength={3} required />
        </label>
        <label className="block md:col-span-2">
          <span className="mb-1.5 block text-sm font-semibold">Keperluan / uraian</span>
          <textarea
            className="input min-h-28"
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            minLength={5}
            required
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold">Jenis pengajuan</span>
          <select className="input" value={type} onChange={(e) => setType(e.target.value)}>
            <option value="DANA">Dana</option>
            <option value="BARANG">Barang</option>
            <option value="REIMBURSEMENT">Reimbursement</option>
          </select>
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold">Jalur Pengajuan</span>
          <select
            className="input"
            value={track}
            onChange={(e) => {
              setTrack(e.target.value as ApproverTrack);
              setCategoryId("");
              setOutletQuery("");
            }}
          >
            <option value="DIREKTUR">Sekretariat</option>
            <option value="FINANCE">Finance</option>
          </select>
        </label>

        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold">Pengajuan kepada</span>
          <select
            className="input"
            value={dest}
            onChange={(e) => {
              setDest(e.target.value as SekretariatDest);
              setCategoryId("");
              setOutletQuery("");
              setOpwil("");
            }}
            required
          >
            <option value="OUTLET">
              Outlet
            </option>
            <option value="HO">
              Head Office
            </option>
            <option value="YAYASAN_MASJID">
              Yayasan &amp; Masjid
            </option>
            <option value="IC">
              IC
            </option>
          </select>
          <p className="mt-1 text-xs text-sli-muted">
            {track === "DIREKTUR"
              ? "Pengajuan langsung masuk ke Sekretariat tanpa approval manager."
              : selectedCategory?.code === "OPEN"
                ? "Opening Outlet langsung masuk ke Finance tanpa approval manager."
              : dest === "OUTLET"
                ? "Setelah manager menyetujui, Finance Outlet mencairkan pengajuan."
              : dest === "YAYASAN_MASJID"
                ? "Setelah manager menyetujui, Finance Yayasan & Masjid mencairkan pengajuan."
              : dest === "IC"
                ? "Setelah manager menyetujui, Finance IC mencairkan pengajuan."
                : "Setelah manager menyetujui, Finance Head Office mencairkan pengajuan."}
          </p>
        </label>

        {categoryMode === "outlet" ? (
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold">Opwil (Operasi Wilayah)</span>
            <select
              className="input"
              value={opwil}
              onChange={(e) => {
                setOpwil(e.target.value as Opwil | "");
                setCategoryId("");
                setOutletQuery("");
              }}
              required
            >
              <option value="">— pilih Opwil —</option>
              <option value="OPWIL_1">{opwilLabel("OPWIL_1")}</option>
              <option value="OPWIL_2">{opwilLabel("OPWIL_2")}</option>
            </select>
            <p className="mt-1 text-xs text-sli-muted">
              Pilih wilayah operasi dulu, lalu pilih outlet di dalamnya.
            </p>
          </label>
        ) : null}

        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold">
            {categoryMode === "outlet" ? "Outlet" : dest === "HO" ? "Kategori (Head Office)" : "Kategori"}
          </span>
          {categoryMode === "outlet" ? (
            opwil ? (
              <OutletCombobox
                options={visibleCategories}
                valueId={categoryId}
                query={outletQuery}
                required
                onQueryChange={setOutletQuery}
                onChange={(id, name) => {
                  setCategoryId(id);
                  if (name) setOutletQuery(name);
                }}
              />
            ) : (
              <p className="rounded-xl border border-dashed border-sli-line px-3 py-3 text-sm text-sli-muted">
                Pilih Opwil terlebih dahulu untuk menampilkan daftar outlet.
              </p>
            )
          ) : (
            <select
              className="input"
              value={categoryId}
              onChange={(e) => setCategoryId(e.target.value)}
              required
            >
              <option value="">— pilih kategori —</option>
              {visibleCategories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </label>

        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold">Tanggal dibutuhkan</span>
          <input
            className="input"
            type="date"
            value={neededDate}
            onChange={(e) => setNeededDate(e.target.value)}
          />
        </label>

        {!skipsManager && managerOptions.length > 1 ? (
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold">Approval / Penyetuju</span>
            <select
              className="input"
              value={selectedManagerId}
              onChange={(e) => setSelectedManagerId(e.target.value)}
              required
            >
              {managerOptions.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.name}
                </option>
              ))}
            </select>
            <p className="mt-1 text-xs text-sli-muted">
              Pilih siapa yang akan meng-approve pengajuan ini.
            </p>
          </label>
        ) : null}
      </div>

      {type === "REIMBURSEMENT" ? (
        <div className="panel rounded-2xl p-5">
          <h2 className="font-semibold">Bukti reimbursement</h2>
          <p className="mt-1 text-sm text-sli-muted">
            Unggah nota, struk, invoice, atau bukti pembayaran. Wajib sebelum pengajuan dikirim.
          </p>
          <label className="mt-4 block">
            <span className="mb-1.5 block text-sm font-semibold">File bukti (JPG, PNG, WEBP, HEIC, atau PDF)</span>
            <input
              className="input file:mr-3 file:rounded-lg file:border-0 file:bg-sli-red-soft file:px-3 file:py-1.5 file:font-semibold file:text-sli-red"
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
              multiple
              required={existingProofs.length === 0}
              onChange={(event) => setReimbursementFiles(Array.from(event.target.files || []))}
            />
          </label>
          {existingProofs.length > 0 ? (
            <div className="mt-3 text-sm">
              <p className="font-semibold text-emerald-700">Bukti yang sudah tersimpan:</p>
              <ul className="mt-1 list-inside list-disc text-sli-muted">
                {existingProofs.map((file) => <li key={file.id}>{file.originalFilename}</li>)}
              </ul>
            </div>
          ) : null}
          {reimbursementFiles.length > 0 ? (
            <p className="mt-2 text-sm text-sli-muted">
              {reimbursementFiles.length} file baru dipilih: {reimbursementFiles.map((file) => file.name).join(", ")}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="panel grid gap-4 rounded-2xl p-5 md:grid-cols-3">
        <h2 className="md:col-span-3 font-semibold">Rekening pencairan (opsional)</h2>
        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold">Nama bank</span>
          <input
            className="input"
            placeholder="Contoh: BCA, Mandiri"
            value={bankName}
            onChange={(e) => setBankName(e.target.value)}
            autoComplete="organization"
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold">Nomor rekening</span>
          <input
            className="input"
            placeholder="Nomor rekening"
            inputMode="numeric"
            value={bankAccountNumber}
            onChange={(e) => setBankAccountNumber(e.target.value)}
            autoComplete="off"
          />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-sm font-semibold">Atas nama / penerima</span>
          <input
            className="input"
            placeholder="Nama pemilik rekening"
            value={bankAccountHolder}
            onChange={(e) => setBankAccountHolder(e.target.value)}
            autoComplete="name"
          />
        </label>
      </div>

      <div className="panel rounded-2xl p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold">Item / barang</h2>
          <button
            type="button"
            className="btn-ghost rounded-xl px-3 py-1.5 text-sm font-semibold"
            onClick={() => setItems((prev) => [...prev, emptyItem()])}
          >
            + Item
          </button>
        </div>
        <div className="space-y-3">
          {items.map((item, index) => (
            <div key={index} className="grid gap-2 rounded-xl border border-sli-line p-3 md:grid-cols-6">
              <input
                className="input md:col-span-2"
                placeholder="Nama item"
                value={item.name}
                onChange={(e) => updateItem(index, { name: e.target.value })}
                required
              />
              <input
                className="input"
                placeholder="Qty (contoh 1,5)"
                type="text"
                inputMode="decimal"
                value={item.quantity}
                onChange={(e) => updateItem(index, { quantity: e.target.value })}
                required
              />
              <input
                className="input"
                placeholder="Satuan"
                value={item.unit}
                onChange={(e) => updateItem(index, { unit: e.target.value })}
                required
              />
              <input
                className="input"
                placeholder="Harga (contoh 1.020.003)"
                type="text"
                inputMode="decimal"
                value={item.unitPrice}
                onChange={(e) => updateItem(index, { unitPrice: e.target.value })}
                required
              />
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-sli-red">
                  {formatRupiah(
                    (parseLocaleNumber(item.quantity) || 0) * (parseLocaleNumber(item.unitPrice) || 0)
                  )}
                </span>
                {items.length > 1 ? (
                  <button
                    type="button"
                    className="text-xs font-semibold text-sli-muted hover:text-sli-red"
                    onClick={() => setItems((prev) => prev.filter((_, i) => i !== index))}
                  >
                    Hapus
                  </button>
                ) : null}
              </div>
            </div>
          ))}
        </div>
        <div className="mt-4 flex justify-end border-t border-sli-line pt-4">
          <p className="text-lg font-bold">
            Total: <span className="text-sli-red">{formatRupiah(total)}</span>
          </p>
        </div>
      </div>

      {error ? <div className="rounded-xl bg-sli-red-soft px-3 py-2 text-sm text-sli-red">{error}</div> : null}

      <div className="panel rounded-2xl p-4 text-sm">
        <p>
          <strong>
            {!skipsManager && managerOptions.length > 1
              ? "Penyetuju"
              : businessRole?.supervisorLabel || "Manager"}
            :
          </strong>{" "}
          {skipsManager ? "Tidak diperlukan untuk jalur ini" : displayedManagerName}
        </p>
        <p className="mt-1"><strong>Petugas pencairan:</strong> {officerName}</p>
      </div>

      <div className="flex flex-wrap gap-3">
        <button
          type="button"
          disabled={saving}
          className="btn-ghost rounded-xl px-4 py-2.5 text-sm font-semibold"
          onClick={() => void submit(false)}
        >
          {mode === "edit" ? "Simpan Perubahan" : "Simpan Draft"}
        </button>
        <button type="submit" disabled={saving} className="btn-primary rounded-xl px-4 py-2.5 text-sm font-semibold">
          {saving ? "Mengirim..." : isRevisi ? "Kirim Ulang" : "Kirim Pengajuan"}
        </button>
      </div>
    </form>
  );
}
