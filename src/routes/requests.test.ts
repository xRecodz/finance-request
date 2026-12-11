import { describe, expect, it } from "vitest";
import { ApproverTrack, RequestStatus, UserRole } from "@prisma/client";
import { requestBodySchema, skipsManagerApproval } from "./requests";
import { canForceApproveManager, forceApproveManagerSchema } from "./approvals";
import { computeDisbursedAmount } from "../lib/requestView";
import { BUSINESS_ROLE_MANAGER_OPTIONS, MANAGER_NIPS, managerNipsFromMap } from "../lib/managerMap";
import { DEFAULT_OFFICER_NIPS, parseDestination } from "../lib/routing";

const base = { type: "DANA", track: "FINANCE", destination: "HO" };

describe("validasi pengajuan", () => {
  it("menerima draft yang belum lengkap agar bisa dilanjutkan nanti", () => {
    const result = requestBodySchema.safeParse({
      ...base,
      categoryId: null,
      title: "",
      purpose: "",
      items: [{ name: "", quantity: 0, unit: "", unitPrice: 0 }],
      submit: false,
    });
    expect(result.success).toBe(true);
  });

  it("menolak pengiriman draft yang belum lengkap dengan nama kolom", () => {
    const result = requestBodySchema.safeParse({
      ...base,
      categoryId: null,
      title: "A",
      purpose: "B",
      items: [{ name: "", quantity: 0, unit: "", unitPrice: 0 }],
      submit: true,
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.flatten().fieldErrors).toMatchObject({
        title: ["Judul minimal 3 karakter"],
        purpose: ["Keperluan minimal 5 karakter"],
        categoryId: ["Kategori tujuan wajib dipilih"],
      });
      expect(result.error.flatten().fieldErrors.items?.length).toBe(3);
    }
  });

  it("menerima pengajuan lengkap dan menghitung angka dari formulir", () => {
    const result = requestBodySchema.safeParse({
      ...base,
      categoryId: "category-1",
      title: "Dana operasional",
      purpose: "Pembelian keperluan kantor",
      items: [{ name: "Kertas", quantity: "2", unit: "pcs", unitPrice: "10000" }],
      submit: true,
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.items[0]).toMatchObject({ quantity: 2, unitPrice: 10000 });
  });
});

describe("jalur approval manager", () => {
  it("melewati manager untuk semua pengajuan Sekretariat", () => {
    expect(skipsManagerApproval(ApproverTrack.DIREKTUR, "IT")).toBe(true);
  });

  it("melewati manager untuk kategori Opening Outlet", () => {
    expect(skipsManagerApproval(ApproverTrack.FINANCE, "OPEN")).toBe(true);
  });

  it("tetap melalui manager untuk pengajuan Finance lainnya", () => {
    expect(skipsManagerApproval(ApproverTrack.FINANCE, "IT")).toBe(false);
  });

  it("melewati self approval saat manager membuat pengajuan sendiri", () => {
    expect(skipsManagerApproval(ApproverTrack.FINANCE, "GA", "user-sari", "user-sari")).toBe(true);
  });

  it("menyediakan pilihan penyetuju Muhammad Handoyo dan Ani Maslaah untuk IT, AUDIT, dan FINANCE", () => {
    for (const role of ["IT", "AUDIT", "FINANCE"]) {
      expect(BUSINESS_ROLE_MANAGER_OPTIONS[role]).toEqual([
        MANAGER_NIPS.IT_ACC_AUDIT,
        MANAGER_NIPS.IT_AUDIT_FINANCE_ALT,
      ]);
    }
    expect(managerNipsFromMap()).toContain("1511.1.77.00020");
    expect(managerNipsFromMap()).toContain("1407.0.82.00080");
  });

  it("menerima managerId opsional pada skema pengajuan", () => {
    const result = requestBodySchema.safeParse({
      ...base,
      categoryId: "category-1",
      managerId: "user-ani",
      title: "Pembelian lisensi",
      purpose: "Perpanjangan lisensi software",
      items: [{ name: "Lisensi", quantity: 1, unit: "paket", unitPrice: 500000 }],
      submit: true,
    });
    expect(result.success).toBe(true);
    if (result.success) expect(result.data.managerId).toBe("user-ani");
  });
});

describe("paksa approve manager", () => {
  const reqTarget = { approverId: "officer-resi", disbursementOfficerId: "officer-resi" };

  it("mengizinkan approver / petugas pencairan yang ditugaskan", () => {
    expect(
      canForceApproveManager(
        {
          id: "officer-resi",
          nip: "1906.0.96.05580",
          name: "Resi Kurniasih",
          role: UserRole.APPROVER,
          approverTrack: ApproverTrack.FINANCE,
          mustChangePassword: false,
          onboardingComplete: true,
          businessRole: "FINANCE",
          workLocation: "HO",
          homeOutletId: null,
          canApprove: false,
          canDisburse: true,
          canVerifyLpj: false,
        },
        reqTarget
      )
    ).toBe(true);
  });

  it("menolak pure manager atau pihak yang tidak ditugaskan", () => {
    expect(
      canForceApproveManager(
        {
          id: "officer-resi",
          nip: "1511.1.77.00020",
          name: "Manager",
          role: UserRole.MANAGER,
          approverTrack: null,
          mustChangePassword: false,
          onboardingComplete: true,
          businessRole: "IT",
          workLocation: "HO",
          homeOutletId: null,
          canApprove: true,
          canDisburse: false,
          canVerifyLpj: false,
        },
        reqTarget
      )
    ).toBe(false);

    expect(
      canForceApproveManager(
        {
          id: "other-approver",
          nip: "1512.0.94.01171",
          name: "Approver Lain",
          role: UserRole.APPROVER,
          approverTrack: ApproverTrack.FINANCE,
          mustChangePassword: false,
          onboardingComplete: true,
          businessRole: "FINANCE",
          workLocation: "HO",
          homeOutletId: null,
          canApprove: false,
          canDisburse: true,
          canVerifyLpj: false,
        },
        reqTarget
      )
    ).toBe(false);
  });

  it("mewajibkan alasan minimal 3 karakter", () => {
    expect(forceApproveManagerSchema.safeParse({ note: "ok" }).success).toBe(false);
    expect(forceApproveManagerSchema.safeParse({ note: "Dana telah dicairkan", approvedAmount: 100000 }).success).toBe(true);
  });
});

describe("pembedaan dana diajukan dan dicairkan", () => {
  it("mengembalikan null saat dana belum dicairkan", () => {
    expect(
      computeDisbursedAmount({
        status: RequestStatus.DISETUJUI,
        totalAmount: 1000000,
        approvedAmount: 1000000,
        disbursements: [],
      })
    ).toBeNull();
  });

  it("mengembalikan nominal aktual dari transaksi pencairan walau berbeda dari pengajuan", () => {
    expect(
      computeDisbursedAmount({
        status: RequestStatus.DICAIRKAN,
        totalAmount: 1000000,
        approvedAmount: 1000000,
        disbursements: [{ amount: 850000, status: "VALID" }],
      })
    ).toBe(850000);
  });
});

describe("tujuan pengajuan Yayasan & Masjid dan IC", () => {
  it("menerima destination YAYASAN_MASJID dan IC pada skema pengajuan", () => {
    for (const destination of ["YAYASAN_MASJID", "IC"] as const) {
      const result = requestBodySchema.safeParse({
        ...base,
        destination,
        categoryId: "category-1",
        title: `Pengajuan ${destination}`,
        purpose: "Kebutuhan operasional",
        items: [{ name: "Kebutuhan", quantity: 1, unit: "paket", unitPrice: 250000 }],
        submit: true,
      });
      expect(result.success).toBe(true);
      expect(parseDestination(destination)).toBe(destination);
    }
  });

  it("mengarahkan pencairan Finance untuk Yayasan & Masjid dan IC ke Bu Belly", () => {
    expect(DEFAULT_OFFICER_NIPS["FINANCE:YAYASAN_MASJID"]).toBe("1512.0.94.01171");
    expect(DEFAULT_OFFICER_NIPS["FINANCE:IC"]).toBe("1512.0.94.01171");
  });
});
