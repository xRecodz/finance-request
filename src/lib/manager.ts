import { User, UserRole } from "@prisma/client";
import {
  BUSINESS_ROLE_MANAGER_NIPS,
  BUSINESS_ROLE_MANAGER_OPTIONS,
  DEPARTMENT_MANAGER_MAP,
  POSITION_MANAGER_RULES,
  managerNipsFromMap,
} from "./managerMap";
import { prisma } from "./prisma";
import { HttpError } from "../middleware/errorHandler";

export { managerNipsFromMap };

/** Daftar penyetuju (manager / opsi penyetuju divisi) yang valid untuk businessRole. */
export async function resolveManagerOptionsForBusinessRole(
  businessRole: string | null | undefined,
  outletCategoryId?: string | null
): Promise<User[]> {
  const role = businessRole?.toUpperCase().trim();
  if (!role) throw new HttpError(400, "Pilih divisi pada profil sebelum mengirim pengajuan");

  const route = (await prisma.managerRoute.findFirst({
    where: { businessRole: role, isActive: true, outletCategoryId: outletCategoryId || null },
    include: { manager: true },
    orderBy: { updatedAt: "desc" },
  })) ?? (await prisma.managerRoute.findFirst({
    where: { businessRole: role, isActive: true, outletCategoryId: null },
    include: { manager: true },
    orderBy: { updatedAt: "desc" },
  }));

  const configuredNips = BUSINESS_ROLE_MANAGER_OPTIONS[role];
  if (configuredNips && configuredNips.length > 0) {
    const users = await prisma.user.findMany({
      where: { nip: { in: [...configuredNips] }, isActive: true },
    });
    const byNip = new Map(users.map((u) => [u.nip, u]));
    const ordered: User[] = [];
    const seenIds = new Set<string>();

    // Jika Portal IT mengatur route aktif khusus, dahulukan bila bukan sudah ada di urutan pertama.
    if (route?.manager && route.manager.isActive && !configuredNips.includes(route.manager.nip)) {
      ordered.push(route.manager);
      seenIds.add(route.manager.id);
    }
    for (const nip of configuredNips) {
      const found = byNip.get(nip);
      if (found && !seenIds.has(found.id)) {
        ordered.push(found);
        seenIds.add(found.id);
      }
    }
    return ordered;
  }

  const manager = route?.manager ?? (BUSINESS_ROLE_MANAGER_NIPS[role]
    ? await prisma.user.findUnique({ where: { nip: BUSINESS_ROLE_MANAGER_NIPS[role] } })
    : null);
  return manager && manager.isActive ? [manager] : [];
}

/** Business role dipilih saat onboarding; route DB dapat menimpa nilai awal. */
export async function resolveManagerForBusinessRole(
  businessRole: string | null | undefined,
  outletCategoryId?: string | null,
  requesterId?: string,
  selectedManagerId?: string | null
) {
  const role = businessRole?.toUpperCase().trim();
  if (!role) throw new HttpError(400, "Pilih divisi pada profil sebelum mengirim pengajuan");
  const options = await resolveManagerOptionsForBusinessRole(role, outletCategoryId);
  if (options.length === 0) {
    throw new HttpError(400, `Manager untuk divisi ${role} belum diatur. Hubungi Portal IT.`);
  }

  let manager = options[0];
  if (selectedManagerId) {
    const matched = options.find((opt) => opt.id === selectedManagerId);
    if (!matched) {
      throw new HttpError(400, "Penyetuju yang dipilih tidak valid untuk divisi Anda");
    }
    manager = matched;
  } else if (requesterId && manager.id === requesterId && options.length > 1) {
    const fallback = options.find((opt) => opt.id !== requesterId);
    if (fallback) manager = fallback;
  }

  if (requesterId && manager.id === requesterId) {
    throw new HttpError(400, "Manager pengajuan tidak boleh sama dengan pemohon. Hubungi Portal IT untuk pengganti.");
  }
  return manager;
}

/**
 * Apakah NIP ini terdaftar sebagai manager di map
 * (boleh role MANAGER atau APPROVER dual-role seperti Sekretariat+GA).
 */
export function isMappedManagerNip(nip: string): boolean {
  return managerNipsFromMap().includes(nip);
}

/**
 * Resolve manager aktif dari departemen / posisi pemohon.
 */
export async function resolveManagerForDepartment(
  department: string | null | undefined,
  position?: string | null
) {
  const dept = department?.trim() || "";
  const pos = position?.trim() || "";

  let nip: string | undefined = dept ? DEPARTMENT_MANAGER_MAP[dept] : undefined;
  let via = nip ? `departemen "${dept}"` : "";

  if (!nip && pos) {
    const lower = pos.toLowerCase();
    for (const rule of POSITION_MANAGER_RULES) {
      if (rule.includes.some((token) => lower.includes(token.toLowerCase()))) {
        nip = rule.nip;
        via = `posisi (${rule.label})`;
        break;
      }
    }
  }

  if (!nip) {
    if (!dept && !pos) {
      throw new HttpError(
        400,
        "Departemen/posisi Anda belum terisi. Hubungi IT untuk melengkapi data sebelum mengajukan ke Finance."
      );
    }
    throw new HttpError(
      400,
      `Belum ada manager untuk unit Anda${dept ? ` (departemen "${dept}")` : ""}. Hubungi IT untuk menambahkan mapping manager.`
    );
  }

  const manager = await prisma.user.findUnique({ where: { nip } });
  if (!manager || !manager.isActive) {
    throw new HttpError(
      400,
      `Manager untuk ${via || "unit Anda"} (NIP ${nip}) tidak ditemukan atau tidak aktif.`
    );
  }

  // MANAGER, ADMIN, atau APPROVER yang ada di map (dual-role, mis. Sekretariat + GA).
  const allowed =
    manager.role === UserRole.MANAGER ||
    manager.role === UserRole.ADMIN ||
    (manager.role === UserRole.APPROVER && isMappedManagerNip(manager.nip));

  if (!allowed) {
    throw new HttpError(
      400,
      `Akun ${manager.name} belum berstatus Manager. Jalankan npm run managers:sync atau hubungi IT.`
    );
  }

  return manager;
}
