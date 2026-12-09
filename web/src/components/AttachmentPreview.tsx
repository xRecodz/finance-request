"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Download,
  FileText,
  ImageIcon,
  Loader2,
  Maximize2,
  RotateCcw,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { getToken } from "@/lib/api";

type Attachment = {
  id: string;
  originalFilename: string;
  mimeType: string;
  kind?: string;
};

const MIN_ZOOM = 0.5;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.25;

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(value * 100) / 100));
}

function attachmentKindLabel(kind?: string): string | null {
  if (kind === "BUKTI_TRANSFER") return "Bukti Transfer";
  if (kind === "BUKTI_LPJ") return "Bukti LPJ";
  if (kind === "PENDUKUNG") return "Lampiran Pendukung";
  return null;
}

/** Viewer gambar dengan kontrol zoom in, zoom out, reset, putar, drag-to-pan, dan layar penuh. */
function ZoomableImage({
  url,
  filename,
  kind,
}: {
  url: string;
  filename: string;
  kind?: string;
}) {
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ w: number; h: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);
  const fullscreenViewportRef = useRef<HTMLDivElement>(null);
  const dragState = useRef<{
    active: boolean;
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  }>({ active: false, startX: 0, startY: 0, scrollLeft: 0, scrollTop: 0 });

  useEffect(() => {
    setZoom(1);
    setRotation(0);
    setFullscreen(false);
    setNaturalSize(null);
  }, [url]);

  const zoomIn = useCallback(() => setZoom((z) => clampZoom(z + ZOOM_STEP)), []);
  const zoomOut = useCallback(() => setZoom((z) => clampZoom(z - ZOOM_STEP)), []);
  const resetView = useCallback(() => {
    setZoom(1);
    setRotation(0);
  }, []);
  const rotateRight = useCallback(() => setRotation((r) => (r + 90) % 360), []);

  useEffect(() => {
    if (!fullscreen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setFullscreen(false);
      else if (event.key === "+" || event.key === "=") zoomIn();
      else if (event.key === "-") zoomOut();
      else if (event.key === "0") resetView();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [fullscreen, zoomIn, zoomOut, resetView]);

  function startDrag(event: React.PointerEvent<HTMLDivElement>, target: HTMLDivElement | null) {
    if (zoom <= 1 || !target) return;
    event.preventDefault();
    target.setPointerCapture(event.pointerId);
    dragState.current = {
      active: true,
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: target.scrollLeft,
      scrollTop: target.scrollTop,
    };
    setDragging(true);
  }

  function moveDrag(event: React.PointerEvent<HTMLDivElement>, target: HTMLDivElement | null) {
    if (!dragState.current.active || !target) return;
    const dx = event.clientX - dragState.current.startX;
    const dy = event.clientY - dragState.current.startY;
    target.scrollLeft = dragState.current.scrollLeft - dx;
    target.scrollTop = dragState.current.scrollTop - dy;
  }

  function endDrag() {
    if (!dragState.current.active) return;
    dragState.current.active = false;
    setDragging(false);
  }

  function handleWheel(event: React.WheelEvent<HTMLDivElement>, allowWithoutCtrl: boolean) {
    if (!allowWithoutCtrl && !event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    if (event.deltaY < 0) zoomIn();
    else if (event.deltaY > 0) zoomOut();
  }

  function toggleDoubleClickZoom() {
    setZoom((z) => (z > 1 ? 1 : 2));
  }

  function computeDisplaySize(maxBaseWidth: number, maxBaseHeight: number) {
    if (!naturalSize) return null;
    const ratio = Math.min(maxBaseWidth / naturalSize.w, maxBaseHeight / naturalSize.h, 1);
    const baseW = Math.max(120, Math.round(naturalSize.w * ratio));
    const baseH = Math.max(120, Math.round(naturalSize.h * ratio));
    const scaledW = Math.round(baseW * zoom);
    const scaledH = Math.round(baseH * zoom);
    const isSideways = rotation % 180 !== 0;
    return {
      scaledW,
      scaledH,
      boxW: isSideways ? scaledH : scaledW,
      boxH: isSideways ? scaledW : scaledH,
    };
  }

  const inlineDims = computeDisplaySize(760, 520);
  const fullDims = computeDisplaySize(1100, 760);
  const kindBadge = attachmentKindLabel(kind);

  const toolbar = (isModal: boolean) => (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-sli-line bg-white px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        {kindBadge ? (
          <span className="shrink-0 rounded-full bg-sli-red-soft px-2 py-0.5 text-[11px] font-semibold text-sli-red">
            {kindBadge}
          </span>
        ) : null}
        <span className="truncate text-xs font-medium text-sli-muted" title={filename}>
          {filename}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={zoomOut}
          disabled={zoom <= MIN_ZOOM}
          title="Zoom out"
          aria-label="Zoom out"
          className="btn-ghost inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold disabled:opacity-40"
        >
          <ZoomOut size={15} />
        </button>
        <button
          type="button"
          onClick={resetView}
          title="Reset zoom ke 100%"
          className="min-w-[54px] rounded-lg border border-sli-line bg-sli-cream/60 px-2 py-1 text-center text-xs font-semibold text-sli-ink hover:bg-sli-cream"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          onClick={zoomIn}
          disabled={zoom >= MAX_ZOOM}
          title="Zoom in"
          aria-label="Zoom in"
          className="btn-ghost inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold disabled:opacity-40"
        >
          <ZoomIn size={15} />
        </button>
        <button
          type="button"
          onClick={rotateRight}
          title="Putar 90°"
          aria-label="Putar gambar 90 derajat"
          className="btn-ghost inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold"
        >
          <RotateCw size={15} />
        </button>
        {zoom !== 1 || rotation !== 0 ? (
          <button
            type="button"
            onClick={resetView}
            title="Reset tampilan"
            aria-label="Reset tampilan"
            className="btn-ghost inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold"
          >
            <RotateCcw size={14} />
            <span className="hidden sm:inline">Reset</span>
          </button>
        ) : null}
        <a
          href={url}
          download={filename}
          title="Unduh gambar"
          aria-label="Unduh gambar"
          className="btn-ghost inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold"
        >
          <Download size={14} />
        </a>
        {isModal ? (
          <button
            type="button"
            onClick={() => setFullscreen(false)}
            title="Tutup layar penuh"
            aria-label="Tutup layar penuh"
            className="rounded-lg bg-sli-red-soft px-2 py-1 text-xs font-semibold text-sli-red hover:bg-sli-red hover:text-white"
          >
            <X size={16} />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setFullscreen(true)}
            title="Perbesar layar penuh"
            aria-label="Perbesar layar penuh"
            className="btn-ghost inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold"
          >
            <Maximize2 size={14} />
            <span className="hidden sm:inline">Penuh</span>
          </button>
        )}
      </div>
    </div>
  );

  const renderCanvas = (
    ref: React.RefObject<HTMLDivElement | null>,
    dims: ReturnType<typeof computeDisplaySize>,
    isModal: boolean
  ) => (
    <div
      ref={ref}
      onWheel={(e) => handleWheel(e, isModal)}
      onPointerDown={(e) => startDrag(e, ref.current)}
      onPointerMove={(e) => moveDrag(e, ref.current)}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onDoubleClick={toggleDoubleClickZoom}
      className={`relative overflow-auto bg-neutral-100/90 select-none ${
        isModal ? "h-[calc(100vh-110px)]" : "h-[62vh] min-h-[320px]"
      } ${zoom > 1 ? (dragging ? "cursor-grabbing" : "cursor-grab") : "cursor-zoom-in"}`}
    >
      <div className="flex min-h-full min-w-full items-center justify-center p-4">
        {dims ? (
          <div
            style={{ width: dims.boxW, height: dims.boxH }}
            className="relative flex shrink-0 items-center justify-center transition-[width,height] duration-150"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={url}
              alt={filename}
              draggable={false}
              style={{
                width: dims.scaledW,
                height: dims.scaledH,
                maxWidth: "none",
                transform: `rotate(${rotation}deg)`,
              }}
              className="rounded-lg bg-white shadow-sm transition-transform duration-150"
            />
          </div>
        ) : (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={url}
            alt={filename}
            draggable={false}
            onLoad={(e) =>
              setNaturalSize({
                w: e.currentTarget.naturalWidth || 800,
                h: e.currentTarget.naturalHeight || 600,
              })
            }
            className="max-h-full max-w-full rounded-lg bg-white object-contain shadow-sm"
          />
        )}
      </div>
    </div>
  );

  return (
    <>
      <div className="overflow-hidden rounded-xl border border-sli-line bg-white">
        {toolbar(false)}
        {renderCanvas(viewportRef, inlineDims, false)}
        <div className="border-t border-sli-line bg-neutral-50 px-3 py-1.5 text-[11px] text-sli-muted">
          Klik 2x pada gambar atau gunakan tombol +/- untuk zoom ({Math.round(MIN_ZOOM * 100)}%–{Math.round(MAX_ZOOM * 100)}%). Saat diperbesar, geser gambar untuk melihat detail.
        </div>
      </div>

      {fullscreen ? (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-black/80 p-3 backdrop-blur-xs md:p-5"
          role="dialog"
          aria-modal="true"
          aria-label={`Preview ${filename}`}
        >
          <div className="mx-auto flex h-full w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-sli-line bg-white shadow-2xl">
            {toolbar(true)}
            {renderCanvas(fullscreenViewportRef, fullDims, true)}
          </div>
        </div>
      ) : null}
    </>
  );
}

/** Preview lampiran PDF/gambar via blob URL ber-auth. */
export function AttachmentPreview({
  file,
  active,
}: {
  file: Attachment;
  active?: boolean;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (active === false) return;
    let objectUrl: string | null = null;
    let cancelled = false;
    setUrl(null);
    setError("");

    async function load() {
      try {
        const token = getToken();
        const res = await fetch(`/api/attachments/${file.id}/file`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (!res.ok) throw new Error("Gagal memuat file");
        const blob = await res.blob();
        objectUrl = URL.createObjectURL(blob);
        if (!cancelled) setUrl(objectUrl);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Preview gagal");
      }
    }

    void load();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [file.id, active]);

  const mime = file.mimeType || "";
  const lowerName = file.originalFilename.toLowerCase();
  const isPdf = mime.includes("pdf") || lowerName.endsWith(".pdf");
  const isImage =
    mime.startsWith("image/") ||
    /\.(jpe?g|png|webp|gif|bmp|avif|svg)$/.test(lowerName);

  if (error) {
    return <div className="rounded-xl bg-sli-red-soft p-4 text-sm text-sli-red">{error}</div>;
  }

  if (!url) {
    return (
      <div className="flex h-64 items-center justify-center gap-2 text-sli-muted">
        <Loader2 className="animate-spin" size={18} /> Memuat preview...
      </div>
    );
  }

  if (isPdf) {
    return (
      <iframe
        title={file.originalFilename}
        src={url}
        className="h-[70vh] w-full rounded-xl border border-sli-line bg-white"
      />
    );
  }

  if (isImage) {
    return <ZoomableImage key={file.id} url={url} filename={file.originalFilename} kind={file.kind} />;
  }

  return (
    <div className="rounded-xl border border-sli-line bg-white p-6 text-sm text-sli-muted">
      <p>Format ini belum bisa di-preview di browser. Unduh untuk membuka.</p>
      <a
        href={url}
        download={file.originalFilename}
        className="btn-ghost mt-3 inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
      >
        <Download size={14} /> Unduh {file.originalFilename}
      </a>
    </div>
  );
}

export function AttachmentThumb({
  file,
  selected,
  onSelect,
}: {
  file: Attachment;
  selected: boolean;
  onSelect: () => void;
}) {
  const isPdf = file.mimeType.includes("pdf") || file.originalFilename.toLowerCase().endsWith(".pdf");
  const Icon = isPdf ? FileText : ImageIcon;
  const kindBadge = attachmentKindLabel(file.kind);
  return (
    <button
      type="button"
      onClick={onSelect}
      className={`flex w-full items-start gap-2 rounded-xl border px-3 py-2 text-left text-sm transition ${
        selected
          ? "border-sli-red bg-sli-red-soft text-sli-red"
          : "border-sli-line bg-white hover:border-sli-red/40"
      }`}
    >
      <Icon size={16} className="mt-0.5 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{file.originalFilename}</span>
        {kindBadge ? (
          <span className={`block text-[11px] ${selected ? "text-sli-red/80" : "text-sli-muted"}`}>
            {kindBadge}
          </span>
        ) : null}
      </span>
    </button>
  );
}
