"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { formatRupiah } from "@/lib/format";
import type { DashboardSummary, RequestRow } from "@/lib/types";
import { StatCard } from "@/components/StatCard";
import { StatusBadge } from "@/components/StatusBadge";

const MonthlyRequestChart = dynamic(
  () => import("@/components/DashboardCharts").then((module) => module.MonthlyRequestChart),
  { ssr: false }
);

export default function PemohonDashboard() {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [recent, setRecent] = useState<RequestRow[]>([]);

  useEffect(() => {
    void Promise.all([
      api<{ data: DashboardSummary }>("/api/dashboard/summary?as=requester"),
      api<{ data: RequestRow[] }>("/api/requests?as=requester&pageSize=5"),
    ]).then(([s, r]) => {
      setSummary(s.data);
      setRecent(r.data);
    });
  }, []);

  return (
    <div className="space-y-6">
      <div className="rise-in flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="brand-mark text-3xl font-bold text-sli-ink">Dashboard Pemohon</h1>
          <p className="mt-1 text-sli-muted">Ringkasan pengajuan Anda dan riwayat tujuan approval.</p>
        </div>
        <Link href="/pemohon/requests/new" className="btn-primary rounded-xl px-4 py-2.5 text-sm font-semibold">
          + Pengajuan Baru
        </Link>
      </div>

      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard
            label="Total Pengajuan"
            value={String(summary?.cards.totalRequests ?? "—")}
            hint="Seluruh pengajuan Anda"
          />
          <StatCard
            label="Menunggu Proses"
            value={String(summary?.cards.pending ?? "—")}
            hint="Sedang dalam antrian approval"
            accent="ink"
          />
          <StatCard
            label="Sudah Dicairkan"
            value={String(summary?.cards.disbursedCount ?? "—")}
            hint="Pengajuan telah ditransfer"
            accent="green"
          />
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          <StatCard
            label="Total Dana Diajukan"
            value={summary ? formatRupiah(summary.cards.requestedNominal) : "—"}
            hint="Akumulasi nominal pengajuan"
            accent="red"
            highlight
          />
          <StatCard
            label="Total Dana Dicairkan"
            value={summary ? formatRupiah(summary.cards.disbursedNominal) : "—"}
            hint="Dana yang sudah ditransfer"
            accent="green"
            highlight
          />
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-5">
        <div className="panel rise-in rise-in-delay-1 rounded-2xl p-5 lg:col-span-3">
          <h2 className="font-semibold">Tren Dana Diajukan vs Dicairkan (bulanan)</h2>
          <div className="mt-4 h-64">
            {summary ? <MonthlyRequestChart data={summary.monthlyChart} showDisbursed /> : null}
          </div>
        </div>

        <div className="panel rise-in rise-in-delay-2 rounded-2xl p-5 lg:col-span-2">
          <h2 className="font-semibold">Anda sudah mengajukan ke</h2>
          <ul className="mt-4 space-y-3">
            {(summary?.history || []).length === 0 ? (
              <li className="text-sm text-sli-muted">Belum ada riwayat pengajuan.</li>
            ) : (
              summary?.history.map((item) => (
                <li key={item.user.id} className="flex items-start justify-between gap-3 border-b border-sli-line pb-3">
                  <div>
                    <p className="font-semibold">{item.user.name}</p>
                    <p className="text-xs text-sli-muted">NIP {item.user.nip}</p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-bold text-sli-red">{item.count}x</p>
                    <p className="text-xs text-sli-muted">Diajukan: {formatRupiah(item.totalAmount)}</p>
                    <p className="text-xs font-semibold text-emerald-700">
                      Dicairkan: {formatRupiah(item.disbursedAmount ?? 0)}
                    </p>
                  </div>
                </li>
              ))
            )}
          </ul>
        </div>
      </div>

      <div className="panel rise-in rise-in-delay-3 rounded-2xl p-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold">Pengajuan terbaru</h2>
          <Link href="/pemohon/requests" className="text-sm font-semibold text-sli-red">
            Lihat semua
          </Link>
        </div>
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th>Nomor</th>
                <th>Judul</th>
                <th>Status</th>
                <th>Dana Diajukan</th>
                <th>Dana Dicairkan</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {recent.map((row) => (
                <tr key={row.id}>
                  <td>
                    <Link href={`/pemohon/requests/${row.id}`} className="font-semibold text-sli-red">
                      {row.number}
                    </Link>
                  </td>
                  <td>{row.title}</td>
                  <td>
                    <StatusBadge status={row.status} label={row.statusLabel} />
                  </td>
                  <td className="font-medium text-sli-ink">{formatRupiah(row.totalAmount)}</td>
                  <td>
                    {row.disbursedAmount != null ? (
                      <span className="font-semibold text-emerald-700">
                        {formatRupiah(row.disbursedAmount)}
                      </span>
                    ) : (
                      <span className="text-xs text-sli-muted">Belum cair</span>
                    )}
                  </td>
                  <td className="text-right">
                    {row.status === "DRAFT" || row.status === "REVISI" ? (
                      <Link
                        href={`/pemohon/requests/${row.id}/edit`}
                        className="font-semibold text-sli-red hover:underline"
                      >
                        {row.status === "REVISI" ? "Revisi" : "Edit"}
                      </Link>
                    ) : null}
                  </td>
                </tr>
              ))}
              {recent.length === 0 ? (
                <tr>
                  <td colSpan={6} className="text-sli-muted">
                    Belum ada pengajuan.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
