-- AlterTable: tambah role verifikator LPJ (akses baca + verifikasi LPJ jalur Finance)
ALTER TABLE `User` MODIFY `role` ENUM('PEMOHON', 'APPROVER', 'MANAGER', 'ADMIN', 'IT', 'VERIFIER_LPJ') NOT NULL DEFAULT 'PEMOHON';
