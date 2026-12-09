import { Router } from "express";
import {
  AttachmentKind,
  Prisma,
  RequestStatus,
  UserRole,
} from "@prisma/client";
import { z } from "zod";
import { env } from "../config/env";
import { logActivity } from "../lib/activity";
import { formatRupiah, notify } from "../lib/notify";
import { prisma } from "../lib/prisma";
import { requestDetailInclude, serializeRequestDetail } from "../lib/requestView";
import { toNumber } from "../lib/serialize";
import { buildObjectKey, getBucketForKind, uploadToR2 } from "../lib/storage";
import { AuthedRequest, requireAuth, requirePasswordChanged } from "../middleware/auth";
import { HttpError, asyncHandler } from "../middleware/errorHandler";
import { upload } from "../middleware/upload";

export const approvalsRouter = Router();

approvalsRouter.use(
  requireAuth,
  requirePasswordChanged
);

type LoadedRequest = Prisma.RequestGetPayload<{ include: typeof requestDetailInclude }>;

async function claimPendingDecision(tx: Prisma.TransactionClient, request: LoadedRequest, nextStatus: RequestStatus) {
  const claimed = await tx.request.updateMany({ where: { id: request.id, status: request.status }, data: { status: nextStatus } });
  if (claimed.count !== 1) throw new HttpError(409, "Pengajuan sudah diproses. Muat ulang halaman.");
}

function canActAsManager(user: AuthedRequest["user"], request: LoadedRequest) {
  if (user!.role === UserRole.ADMIN) return true;
  return request.managerId === user!.id;
}

function canActAsApprover(user: AuthedRequest["user"], request: LoadedRequest) {
  if (user!.role === UserRole.ADMIN) return true;
  // Pure MANAGER (bukan dual-role approver) tidak boleh approve Finance.
  if (user!.role === UserRole.MANAGER) return false;
  return request.approverId === user!.id;
}

export function canForceApproveManager(
  user: AuthedRequest["user"],
  request: Pick<LoadedRequest, "approverId" | "disbursementOfficerId">
): boolean {
  if (!user) return false;
  if (user.role === UserRole.ADMIN) return true;
  if (user.role === UserRole.MANAGER) return false;
  const isAssignedApproverOrOfficer =
    request.disbursementOfficerId === user.id || request.approverId === user.id;
  return isAssignedApproverOrOfficer && (user.canDisburse || user.role === UserRole.APPROVER);
}

function assertCanManageDisbursement(user: AuthedRequest["user"], request: LoadedRequest): void {
  if (user!.role === UserRole.ADMIN) return;
  if (request.workflowVersion >= 2) {
    if (request.disbursementOfficerId !== user!.id) {
      throw new HttpError(403, "Hanya petugas pencairan yang ditugaskan dapat mengelola bukti transfer");
    }
    return;
  }
  if (user!.role === UserRole.MANAGER || !canActAsApprover(user, request)) {
    throw new HttpError(403, "Anda tidak ditugaskan untuk mencairkan pengajuan ini");
  }
}

async function saveTransferProof(request: LoadedRequest, userId: string, file: Express.Multer.File) {
  const bucket = getBucketForKind(AttachmentKind.BUKTI_TRANSFER);
  const key = buildObjectKey({
    kind: AttachmentKind.BUKTI_TRANSFER,
    requestNumber: request.number,
    originalFilename: file.originalname,
  });
  await uploadToR2({ bucket, key, body: file.buffer, contentType: file.mimetype });
  return prisma.attachment.create({
    data: {
      kind: AttachmentKind.BUKTI_TRANSFER,
      requestId: request.id,
      uploadedById: userId,
      bucket,
      objectKey: key,
      originalFilename: file.originalname,
      mimeType: file.mimetype,
      fileSize: file.size,
    },
  });
}

/** Manager / Finance / Sekretariat hanya boleh menyentuh pengajuan di tahap mereka. */
async function findAssignedRequest(id: string, user: AuthedRequest["user"]) {
  const request = await prisma.request.findUnique({
    where: { id },
    include: requestDetailInclude,
  });
  if (!request) throw new HttpError(404, "Pengajuan tidak ditemukan");

  if (user!.role === UserRole.ADMIN) return request;

  // Penugasan pada pengajuan menentukan hak bertindak, bukan satu kolom role.
  if (request.managerId === user!.id) return request;
  if (request.approverId !== user!.id && request.disbursementOfficerId !== user!.id) {
    throw new HttpError(403, "Pengajuan ini bukan ditujukan kepada Anda");
  }
  return request;
}

const decisionSchema = z.object({
  approvedAmount: z.coerce.number().min(0).optional(),
  note: z.string().trim().optional().nullable(),
});

approvalsRouter.post(
  "/:id/approve",
  asyncHandler<AuthedRequest>(async (req, res) => {
    const body = decisionSchema.parse(req.body);
    const request = await findAssignedRequest(req.params.id, req.user);

    if (request.status === RequestStatus.MENUNGGU_MANAGER) {
      if (!canActAsManager(req.user, request)) {
        throw new HttpError(403, "Pengajuan masih menunggu keputusan manager");
      }

      const requested = toNumber(request.totalAmount);
      const approvedAmount = body.approvedAmount ?? requested;
      if (approvedAmount > requested) throw new HttpError(400, "Nominal disetujui melebihi pengajuan");
      const nextStatus = request.workflowVersion >= 2 ? RequestStatus.DISETUJUI : RequestStatus.MENUNGGU_APPROVAL;
      const updated = await prisma.$transaction(async tx => {
        await claimPendingDecision(tx, request, nextStatus);
        return tx.request.update({
        where: { id: request.id },
        data: {
          status: nextStatus,
          approvedAmount: request.workflowVersion >= 2 ? new Prisma.Decimal(approvedAmount) : undefined,
          decidedAt: request.workflowVersion >= 2 ? new Date() : undefined,
          decisionNote: body.note || null,
          logs: {
            create: {
              actorId: req.user!.id,
              action: "MANAGER_APPROVE",
              fromStatus: request.status,
              toStatus: nextStatus,
              note: body.note || "Disetujui manager — diteruskan ke pencairan",
            },
          },
        },
        include: requestDetailInclude,
        });
      });

      notify({
        userId: updated.disbursementOfficerId ?? updated.approverId,
        title: request.workflowVersion >= 2 ? "Pengajuan siap dicairkan" : "Pengajuan menunggu approval",
        body: `${updated.number} dari ${updated.requester.name} sudah disetujui manager.`,
        requestId: updated.id,
      });
      notify({
        userId: updated.requesterId,
        title: "Pengajuan disetujui manager",
        body: `${updated.number} disetujui manager. Menunggu pencairan.`,
        requestId: updated.id,
      });

      logActivity({
        actorId: req.user!.id,
        action: "MANAGER_APPROVE",
        entity: "Request",
        entityId: updated.id,
        detail: updated.number,
        ip: req.ip,
      });

      res.json({ data: serializeRequestDetail(updated) });
      return;
    }

    if (request.status !== RequestStatus.MENUNGGU_APPROVAL) {
      throw new HttpError(409, "Pengajuan ini tidak sedang menunggu approval");
    }
    if (!canActAsApprover(req.user, request)) {
      throw new HttpError(403, "Manager tidak dapat melakukan approval Finance");
    }

    const requested = toNumber(request.totalAmount);
    const approvedAmount = body.approvedAmount ?? requested;
    if (approvedAmount > requested) {
      throw new HttpError(400, "Nominal disetujui tidak boleh melebihi nominal pengajuan");
    }

    const updated = await prisma.$transaction(async tx => {
      await claimPendingDecision(tx, request, RequestStatus.DISETUJUI);
      return tx.request.update({
      where: { id: request.id },
      data: {
        status: RequestStatus.DISETUJUI,
        approvedAmount: new Prisma.Decimal(approvedAmount),
        decidedAt: new Date(),
        decisionNote: body.note || null,
        logs: {
          create: {
            actorId: req.user!.id,
            action: "APPROVE",
            fromStatus: request.status,
            toStatus: RequestStatus.DISETUJUI,
            note:
              body.note ||
              (approvedAmount < requested
                ? `Disetujui sebagian: ${formatRupiah(approvedAmount)}`
                : "Pengajuan disetujui"),
          },
        },
      },
      include: requestDetailInclude,
      });
    });

    notify({
      userId: updated.requesterId,
      title: "Pengajuan disetujui",
      body: `${updated.number} disetujui sebesar ${formatRupiah(approvedAmount)}. Menunggu pencairan dana.`,
      requestId: updated.id,
    });

    logActivity({
      actorId: req.user!.id,
      action: "APPROVE",
      entity: "Request",
      entityId: updated.id,
      detail: `${updated.number} — ${formatRupiah(approvedAmount)}`,
      ip: req.ip,
    });

    res.json({ data: serializeRequestDetail(updated) });
  })
);

const rejectSchema = z.object({
  note: z.string().trim().min(3, "Alasan penolakan wajib diisi"),
});

export const forceApproveManagerSchema = z.object({
  approvedAmount: z.coerce.number().min(0).optional(),
  note: z.string().trim().min(3, "Alasan paksa approve manager wajib diisi (minimal 3 karakter)"),
});

/** Paksa approve tahap manager oleh pihak approver / petugas pencairan (mis. manager lama merespons / dana sudah dicairkan). */
approvalsRouter.post(
  "/:id/force-approve-manager",
  asyncHandler<AuthedRequest>(async (req, res) => {
    const body = forceApproveManagerSchema.parse(req.body);
    const request = await findAssignedRequest(req.params.id, req.user);

    if (request.status !== RequestStatus.MENUNGGU_MANAGER) {
      throw new HttpError(409, "Pengajuan tidak sedang menunggu approval manager");
    }
    if (!canForceApproveManager(req.user, request)) {
      throw new HttpError(403, "Hanya pihak approver atau petugas pencairan yang dapat melakukan paksa approve manager");
    }

    const requested = toNumber(request.totalAmount);
    const approvedAmount = body.approvedAmount ?? requested;
    if (approvedAmount > requested) {
      throw new HttpError(400, "Nominal disetujui tidak boleh melebihi nominal pengajuan");
    }

    const managerName = request.manager?.name || "Manager";
    const logNote = `Paksa approve manager oleh ${req.user!.name} (melewati ${managerName}). Alasan: ${body.note}`;

    const updated = await prisma.$transaction(async (tx) => {
      await claimPendingDecision(tx, request, RequestStatus.DISETUJUI);
      return tx.request.update({
        where: { id: request.id },
        data: {
          status: RequestStatus.DISETUJUI,
          approvedAmount: new Prisma.Decimal(approvedAmount),
          decidedAt: new Date(),
          decisionNote: `[Paksa Approve Manager] ${body.note}`,
          logs: {
            create: {
              actorId: req.user!.id,
              action: "FORCE_MANAGER_APPROVE",
              fromStatus: RequestStatus.MENUNGGU_MANAGER,
              toStatus: RequestStatus.DISETUJUI,
              note: logNote,
            },
          },
        },
        include: requestDetailInclude,
      });
    });

    notify({
      userId: updated.requesterId,
      title: "Pengajuan disetujui (Paksa Approve Manager)",
      body: `${updated.number} di-approve paksa oleh ${req.user!.name} tanpa menunggu manager sebesar ${formatRupiah(approvedAmount)}. Alasan: ${body.note}`,
      requestId: updated.id,
    });
    if (request.managerId && request.managerId !== req.user!.id) {
      notify({
        userId: request.managerId,
        title: "Pengajuan di-approve paksa oleh approver/pencairan",
        body: `${updated.number} dari ${updated.requester.name} di-approve paksa oleh ${req.user!.name}. Alasan: ${body.note}`,
        requestId: updated.id,
      });
    }

    logActivity({
      actorId: req.user!.id,
      action: "FORCE_MANAGER_APPROVE",
      entity: "Request",
      entityId: updated.id,
      detail: `${updated.number} — melewati ${managerName}: ${body.note}`,
      ip: req.ip,
    });

    res.json({ data: serializeRequestDetail(updated) });
  })
);

approvalsRouter.post(
  "/:id/reject",
  asyncHandler<AuthedRequest>(async (req, res) => {
    const body = rejectSchema.parse(req.body);
    const request = await findAssignedRequest(req.params.id, req.user);

    const waitingManager = request.status === RequestStatus.MENUNGGU_MANAGER;
    const waitingApprover = request.status === RequestStatus.MENUNGGU_APPROVAL;

    if (!waitingManager && !waitingApprover) {
      throw new HttpError(409, "Pengajuan ini tidak sedang menunggu approval");
    }
    if (waitingManager && !canActAsManager(req.user, request)) {
      throw new HttpError(403, "Pengajuan masih menunggu keputusan manager");
    }
    if (waitingApprover && !canActAsApprover(req.user, request)) {
      throw new HttpError(403, "Manager tidak dapat menolak di tahap Finance");
    }

    const updated = await prisma.$transaction(async tx => {
      await claimPendingDecision(tx, request, RequestStatus.DITOLAK);
      return tx.request.update({
      where: { id: request.id },
      data: {
        status: RequestStatus.DITOLAK,
        decidedAt: new Date(),
        decisionNote: body.note,
        logs: {
          create: {
            actorId: req.user!.id,
            action: waitingManager ? "MANAGER_REJECT" : "REJECT",
            fromStatus: request.status,
            toStatus: RequestStatus.DITOLAK,
            note: body.note,
          },
        },
      },
      include: requestDetailInclude,
      });
    });

    notify({
      userId: updated.requesterId,
      title: waitingManager ? "Pengajuan ditolak manager" : "Pengajuan ditolak",
      body: `${updated.number} ditolak. Alasan: ${body.note}`,
      requestId: updated.id,
    });

    logActivity({
      actorId: req.user!.id,
      action: waitingManager ? "MANAGER_REJECT" : "REJECT",
      entity: "Request",
      entityId: updated.id,
      detail: updated.number,
      ip: req.ip,
    });

    res.json({ data: serializeRequestDetail(updated) });
  })
);

approvalsRouter.post(
  "/:id/revise",
  asyncHandler<AuthedRequest>(async (req, res) => {
    const body = rejectSchema.parse(req.body);
    const request = await findAssignedRequest(req.params.id, req.user);

    const waitingManager = request.status === RequestStatus.MENUNGGU_MANAGER;
    const waitingApprover = request.status === RequestStatus.MENUNGGU_APPROVAL;

    if (!waitingManager && !waitingApprover) {
      throw new HttpError(409, "Pengajuan ini tidak sedang menunggu approval");
    }
    if (waitingManager && !canActAsManager(req.user, request)) {
      throw new HttpError(403, "Pengajuan masih menunggu keputusan manager");
    }
    if (waitingApprover && !canActAsApprover(req.user, request)) {
      throw new HttpError(403, "Manager tidak dapat minta revisi di tahap Finance");
    }

    const updated = await prisma.$transaction(async tx => {
      await claimPendingDecision(tx, request, RequestStatus.REVISI);
      return tx.request.update({
      where: { id: request.id },
      data: {
        status: RequestStatus.REVISI,
        decisionNote: body.note,
        logs: {
          create: {
            actorId: req.user!.id,
            action: waitingManager ? "MANAGER_REQUEST_REVISION" : "REQUEST_REVISION",
            fromStatus: request.status,
            toStatus: RequestStatus.REVISI,
            note: body.note,
          },
        },
      },
      include: requestDetailInclude,
      });
    });

    notify({
      userId: updated.requesterId,
      title: "Pengajuan perlu revisi",
      body: `${updated.number} dikembalikan untuk diperbaiki. Catatan: ${body.note}`,
      requestId: updated.id,
    });

    res.json({ data: serializeRequestDetail(updated) });
  })
);

const disburseSchema = z.object({
  amount: z.coerce.number().positive().optional(),
  disbursementRef: z.string().trim().optional().nullable(),
  disbursedAt: z.coerce.date().optional(),
  note: z.string().trim().optional().nullable(),
});

approvalsRouter.post(
  "/:id/disburse",
  upload.single("proof"),
  asyncHandler<AuthedRequest>(async (req, res) => {
    const body = disburseSchema.parse(req.body);
    const request = await findAssignedRequest(req.params.id, req.user);

    assertCanManageDisbursement(req.user, request);

    if (request.status !== RequestStatus.DISETUJUI) {
      throw new HttpError(409, "Dana hanya bisa dicairkan untuk pengajuan yang sudah disetujui");
    }
    const requested = toNumber(request.totalAmount);
    const maximum = toNumber(request.approvedAmount ?? request.totalAmount);
    const amount = body.amount ?? maximum;
    if (amount <= 0) {
      throw new HttpError(400, "Nominal pencairan harus lebih dari 0");
    }
    if (amount > maximum) {
      throw new HttpError(400, "Nominal pencairan tidak boleh melebihi nominal yang disetujui");
    }

    const disbursedAt = body.disbursedAt ?? new Date();
    const lpjDueDate = new Date(disbursedAt);
    lpjDueDate.setDate(lpjDueDate.getDate() + env.LPJ_DUE_DAYS);

    const file = req.file;
    if (!file) throw new HttpError(400, "Bukti transfer wajib dilampirkan sebelum menandai sudah ditransfer");
    await saveTransferProof(request, req.user!.id, file);

    const amountNote =
      amount !== requested
        ? `Dana ditransfer sebesar ${formatRupiah(amount)} (diajukan ${formatRupiah(requested)})`
        : `Dana ditransfer sebesar ${formatRupiah(amount)}`;
    const defaultDisburseNote = `${amountNote}${body.disbursementRef ? ` — ref ${body.disbursementRef}` : ""}`;

    const updated = await prisma.$transaction(async (tx) => {
      const claimed = await tx.request.updateMany({
        where: { id: request.id, status: RequestStatus.DISETUJUI },
        data: { status: RequestStatus.DICAIRKAN },
      });
      if (claimed.count !== 1) throw new HttpError(409, "Pengajuan sudah diproses sebelumnya");
      await tx.disbursement.create({
        data: { requestId: request.id, officerId: req.user!.id, amount: new Prisma.Decimal(amount),
          reference: body.disbursementRef || null, disbursedAt, status: "VALID" },
      });
      return tx.request.update({
      where: { id: request.id },
      data: {
        status: RequestStatus.DICAIRKAN,
        disbursedAt,
        disbursementRef: body.disbursementRef || null,
        disbursementNote: body.note || null,
        lpjDueDate,
        logs: {
          create: {
            actorId: req.user!.id,
            action: "DISBURSE",
            fromStatus: request.status,
            toStatus: RequestStatus.DICAIRKAN,
            note: body.note ? `${amountNote} · ${body.note}` : defaultDisburseNote,
          },
        },
      },
      include: requestDetailInclude,
    });
    });

    notify({
      userId: updated.requesterId,
      title: "Dana telah ditransfer",
      body: `Dana untuk ${updated.number} sudah ditransfer. LPJ ditunggu paling lambat ${lpjDueDate.toLocaleDateString("id-ID")}.`,
      requestId: updated.id,
    });

    logActivity({
      actorId: req.user!.id,
      action: "DISBURSE",
      entity: "Request",
      entityId: updated.id,
      detail: updated.number,
      ip: req.ip,
    });

    res.json({ data: serializeRequestDetail(updated) });
  })
);

/** Pemulihan untuk transaksi lama yang sudah dicairkan tetapi bukti transfernya belum tersimpan. */
approvalsRouter.post(
  "/:id/transfer-proof",
  upload.single("proof"),
  asyncHandler<AuthedRequest>(async (req, res) => {
    const request = await findAssignedRequest(req.params.id, req.user);
    assertCanManageDisbursement(req.user, request);

    const allowedStatuses: RequestStatus[] = [
      RequestStatus.DICAIRKAN,
      RequestStatus.LPJ_MENUNGGU,
      RequestStatus.LPJ_DITOLAK,
      RequestStatus.SELESAI,
    ];
    if (!allowedStatuses.includes(request.status)) {
      throw new HttpError(409, "Perbaikan bukti transfer hanya tersedia setelah dana dicairkan");
    }
    const file = req.file;
    if (!file) throw new HttpError(400, "Pilih file bukti transfer terlebih dahulu");

    const existing = await prisma.attachment.count({
      where: { requestId: request.id, kind: AttachmentKind.BUKTI_TRANSFER },
    });
    if (existing > 0) {
      throw new HttpError(409, "Bukti transfer sudah terlampir pada pengajuan ini");
    }

    await saveTransferProof(request, req.user!.id, file);
    await prisma.approvalLog.create({
      data: {
        requestId: request.id,
        actorId: req.user!.id,
        action: "UPLOAD_TRANSFER_PROOF",
        fromStatus: request.status,
        toStatus: request.status,
        note: `Bukti transfer dilengkapi: ${file.originalname}`,
      },
    });
    logActivity({
      actorId: req.user!.id,
      action: "UPLOAD_TRANSFER_PROOF",
      entity: "Request",
      entityId: request.id,
      detail: request.number,
      ip: req.ip,
    });
    notify({
      userId: request.requesterId,
      title: "Bukti transfer telah dilengkapi",
      body: `Bukti transfer untuk ${request.number} sudah tersedia.`,
      requestId: request.id,
    });

    const updated = await prisma.request.findUnique({
      where: { id: request.id },
      include: requestDetailInclude,
    });
    res.status(201).json({ data: serializeRequestDetail(updated!) });
  })
);
