import { ApproverTrack, UserRole } from "@prisma/client";

/**
 * NIP yang boleh masuk portal Approval dan muncul di dropdown
 * "pengajuan kepada" pada form /pemohon/requests/new.
 */
export const APPROVER_WHITELIST: Array<{
  nip: string;
  nameHint: string;
  role: UserRole;
  approverTrack: ApproverTrack | null;
}> = [
  {
    nip: "1109.0.86.00052",
    nameHint: "Sari Kumala (Sekretariat)",
    role: UserRole.APPROVER,
    approverTrack: ApproverTrack.DIREKTUR,
  },
  {
    nip: "1512.0.94.01171",
    nameHint: "Belly Suci (Finance)",
    role: UserRole.APPROVER,
    approverTrack: ApproverTrack.FINANCE,
  },
  {
    nip: "1906.0.96.05580",
    nameHint: "Resi Kurnia (Finance)",
    role: UserRole.APPROVER,
    approverTrack: ApproverTrack.FINANCE,
  },
];

/**
 * Verifikator LPJ jalur Finance: boleh melihat pengajuan Finance dan
 * memverifikasi bukti LPJ yang diunggah pemohon, tanpa menjadi approver.
 */
export const LPJ_VERIFIER_WHITELIST: Array<{ nip: string; nameHint: string }> = [
  {
    nip: "1511.0.90.00035",
    nameHint: "Kanti Rahayu (Verifikator LPJ)",
  },
];

/** NIP yang sebelumnya approval dan harus diturunkan ke Pemohon. */
export const DEMOTED_FROM_APPROVER_NIPS = [
  "2510.1.01.79957", // Farhan Nurrahman
  "1511.1.77.00020", // Muhammad Handoyo
] as const;

/** Akun uji lama yang harus dihapus. */
export const LEGACY_TEST_NIPS = ["DIR001", "FIN001", "ADMIN001"] as const;
