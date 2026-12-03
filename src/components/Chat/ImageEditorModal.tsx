import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
  X,
  Crop,
  Pencil,
  Type,
  RotateCw,
  RotateCcw,
  Undo2,
  Send,
  Check,
  Loader2,
  Trash2,
  Reply,
} from 'lucide-react';
import { MessageReplyRef } from '../../types/chat';

interface ImageEditorModalProps {
  imageSrc: string | null;
  onClose: () => void;
  onSend: (finalDataUrl: string, caption: string) => Promise<void> | void;
  replyingTo?: MessageReplyRef | null;
}

type ToolMode = 'none' | 'crop' | 'draw' | 'text';
type CropHandle = 'move' | 'nw' | 'ne' | 'sw' | 'se' | 'n' | 's' | 'e' | 'w';

interface Stroke {
  points: { x: number; y: number }[]; // normalized 0..1 relative to image dimensions
  color: string;
  widthRatio: number;
}

interface TextItem {
  id: string;
  text: string;
  x: number;
  y: number;
  color: string;
  sizeRatio: number;
}

interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const PALETTE_COLORS = ['#FFFFFF', '#2563EB', '#EF4444', '#FACC15', '#22C55E', '#0F172A'];

export const ImageEditorModal: React.FC<ImageEditorModalProps> = ({
  imageSrc,
  onClose,
  onSend,
  replyingTo,
}) => {
  const [workingSrc, setWorkingSrc] = useState<string>('');
  const [imgDimensions, setImgDimensions] = useState<{ w: number; h: number }>({ w: 800, h: 600 });
  const [stageSize, setStageSize] = useState<{ width: number; height: number }>({ width: 320, height: 240 });
  const [activeTool, setActiveTool] = useState<ToolMode>('none');

  // Drawing state
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [currentStroke, setCurrentStroke] = useState<Stroke | null>(null);
  const [brushColor, setBrushColor] = useState<string>('#EF4444');
  const [brushWidth, setBrushWidth] = useState<number>(0.008);

  // Text overlay state
  const [textItems, setTextItems] = useState<TextItem[]>([]);
  const [textDraft, setTextDraft] = useState<string>('');
  const [textColor, setTextColor] = useState<string>('#FFFFFF');
  const [draggingTextId, setDraggingTextId] = useState<string | null>(null);

  // Crop state (0..1 relative to exact image stage)
  const [cropRect, setCropRect] = useState<CropRect>({ x: 0.08, y: 0.08, w: 0.84, h: 0.84 });
  const [activeCropHandle, setActiveCropHandle] = useState<CropHandle | null>(null);
  const cropDragRef = useRef<{
    type: CropHandle;
    startX: number;
    startY: number;
    orig: CropRect;
  } | null>(null);

  // Caption & sending state
  const [caption, setCaption] = useState<string>('');
  const [isSending, setIsSending] = useState<boolean>(false);

  const stageWrapperRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const drawCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Reset editor whenever a new imageSrc arrives
  useEffect(() => {
    if (imageSrc) {
      setWorkingSrc(imageSrc);
      setActiveTool('none');
      setStrokes([]);
      setCurrentStroke(null);
      setTextItems([]);
      setTextDraft('');
      setCropRect({ x: 0.08, y: 0.08, w: 0.84, h: 0.84 });
      setCaption('');
      setIsSending(false);
    }
  }, [imageSrc]);

  // Measure working image natural dimensions
  useEffect(() => {
    if (!workingSrc) return;
    const img = new Image();
    if (!workingSrc.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      setImgDimensions({
        w: img.naturalWidth || 800,
        h: img.naturalHeight || 600,
      });
    };
    img.src = workingSrc;
  }, [workingSrc]);

  // Compute exact pixel dimensions for stageRef so it matches the image aspect ratio 1:1 (zero letterboxing)
  const updateStageSize = useCallback(() => {
    const wrapper = stageWrapperRef.current;
    if (!wrapper) return;

    const pad = 28;
    const availW = Math.max(120, wrapper.clientWidth - pad);
    const availH = Math.max(120, wrapper.clientHeight - pad);
    const ratio = imgDimensions.w / Math.max(1, imgDimensions.h);

    let w = availW;
    let h = w / ratio;
    if (h > availH) {
      h = availH;
      w = h * ratio;
    }

    setStageSize({
      width: Math.max(80, Math.round(w)),
      height: Math.max(80, Math.round(h)),
    });
  }, [imgDimensions.w, imgDimensions.h]);

  useEffect(() => {
    updateStageSize();
    const wrapper = stageWrapperRef.current;
    if (!wrapper) return;

    const ro = new ResizeObserver(() => {
      updateStageSize();
    });
    ro.observe(wrapper);
    window.addEventListener('resize', updateStageSize);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateStageSize);
    };
  }, [updateStageSize, activeTool, imageSrc]);

  // Redraw brush strokes on overlay canvas
  const renderStrokesOnCanvas = useCallback(() => {
    const canvas = drawCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const allStrokes = currentStroke ? [...strokes, currentStroke] : strokes;
    for (const s of allStrokes) {
      if (s.points.length < 2) continue;
      ctx.beginPath();
      ctx.strokeStyle = s.color;
      ctx.lineWidth = Math.max(2, s.widthRatio * w);
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.moveTo(s.points[0].x * w, s.points[0].y * h);
      for (let i = 1; i < s.points.length; i++) {
        ctx.lineTo(s.points[i].x * w, s.points[i].y * h);
      }
      ctx.stroke();
    }
  }, [strokes, currentStroke]);

  useEffect(() => {
    renderStrokesOnCanvas();
  }, [renderStrokesOnCanvas, stageSize]);

  // Global pointer tracking for smooth Crop dragging (never drops even on fast mouse movement)
  useEffect(() => {
    if (!activeCropHandle) return;

    const handleGlobalMove = (e: PointerEvent) => {
      if (!cropDragRef.current || !stageRef.current) return;
      const rect = stageRef.current.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const dx = (e.clientX - cropDragRef.current.startX) / rect.width;
      const dy = (e.clientY - cropDragRef.current.startY) / rect.height;
      const { type, orig } = cropDragRef.current;
      const minSize = 0.1;

      if (type === 'move') {
        const nx = Math.max(0, Math.min(1 - orig.w, orig.x + dx));
        const ny = Math.max(0, Math.min(1 - orig.h, orig.y + dy));
        setCropRect({ ...orig, x: nx, y: ny });
        return;
      }

      let x = orig.x;
      let y = orig.y;
      let w = orig.w;
      let h = orig.h;

      if (type.includes('w')) {
        const maxLeft = orig.x + orig.w - minSize;
        x = Math.max(0, Math.min(maxLeft, orig.x + dx));
        w = orig.x + orig.w - x;
      }
      if (type.includes('e')) {
        w = Math.max(minSize, Math.min(1 - orig.x, orig.w + dx));
      }
      if (type.includes('n')) {
        const maxTop = orig.y + orig.h - minSize;
        y = Math.max(0, Math.min(maxTop, orig.y + dy));
        h = orig.y + orig.h - y;
      }
      if (type.includes('s')) {
        h = Math.max(minSize, Math.min(1 - orig.y, orig.h + dy));
      }

      setCropRect({ x, y, w, h });
    };

    const handleGlobalUp = () => {
      cropDragRef.current = null;
      setActiveCropHandle(null);
    };

    window.addEventListener('pointermove', handleGlobalMove);
    window.addEventListener('pointerup', handleGlobalUp);
    window.addEventListener('pointercancel', handleGlobalUp);
    return () => {
      window.removeEventListener('pointermove', handleGlobalMove);
      window.removeEventListener('pointerup', handleGlobalUp);
      window.removeEventListener('pointercancel', handleGlobalUp);
    };
  }, [activeCropHandle]);

  if (!imageSrc) return null;

  const getNormalizedPoint = (clientX: number, clientY: number): { x: number; y: number } => {
    const el = stageRef.current;
    if (!el) return { x: 0.5, y: 0.5 };
    const rect = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return { x, y };
  };

  // --- Drawing Handlers ---
  const handleStagePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activeTool !== 'draw') return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getNormalizedPoint(e.clientX, e.clientY);
    setCurrentStroke({
      points: [pt, { x: pt.x + 0.0005, y: pt.y + 0.0005 }],
      color: brushColor,
      widthRatio: brushWidth,
    });
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (activeTool !== 'draw' || !currentStroke) return;
    const pt = getNormalizedPoint(e.clientX, e.clientY);
    setCurrentStroke((prev) => (prev ? { ...prev, points: [...prev.points, pt] } : null));
  };

  const handleStagePointerUp = () => {
    if (activeTool !== 'draw' || !currentStroke) return;
    setStrokes((prev) => [...prev, currentStroke]);
    setCurrentStroke(null);
  };

  // --- Text Overlay Handlers ---
  const handleAddText = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = textDraft.trim();
    if (!clean) return;
    setTextItems((prev) => [
      ...prev,
      {
        id: `txt_${Date.now()}`,
        text: clean,
        x: 0.5,
        y: 0.5,
        color: textColor,
        sizeRatio: 0.055,
      },
    ]);
    setTextDraft('');
  };

  const handleTextPointerDown = (e: React.PointerEvent, id: string) => {
    e.stopPropagation();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    setDraggingTextId(id);
  };

  const handleTextPointerMove = (e: React.PointerEvent, id: string) => {
    if (draggingTextId !== id) return;
    const pt = getNormalizedPoint(e.clientX, e.clientY);
    setTextItems((prev) =>
      prev.map((t) => (t.id === id ? { ...t, x: pt.x, y: pt.y } : t))
    );
  };

  const handleTextPointerUp = () => {
    setDraggingTextId(null);
  };

  // --- Crop Handlers ---
  const startCropDrag = (e: React.PointerEvent, type: CropHandle) => {
    e.stopPropagation();
    e.preventDefault();
    cropDragRef.current = {
      type,
      startX: e.clientX,
      startY: e.clientY,
      orig: { ...cropRect },
    };
    setActiveCropHandle(type);
  };

  // Applies current cropRect onto workingSrc and remaps any existing strokes & textItems
  const performCrop = useCallback(
    (src: string, rectToCrop: CropRect): Promise<{ url: string; w: number; h: number }> => {
      return new Promise((resolve) => {
        const img = new Image();
        if (!src.startsWith('data:')) {
          img.crossOrigin = 'anonymous';
        }
        img.onload = () => {
          const sx = Math.max(0, Math.round(rectToCrop.x * img.naturalWidth));
          const sy = Math.max(0, Math.round(rectToCrop.y * img.naturalHeight));
          const sw = Math.max(16, Math.min(img.naturalWidth - sx, Math.round(rectToCrop.w * img.naturalWidth)));
          const sh = Math.max(16, Math.min(img.naturalHeight - sy, Math.round(rectToCrop.h * img.naturalHeight)));

          const canvas = document.createElement('canvas');
          canvas.width = sw;
          canvas.height = sh;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, sw, sh);
            ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
            resolve({ url: canvas.toDataURL('image/jpeg', 0.92), w: sw, h: sh });
          } else {
            resolve({ url: src, w: img.naturalWidth, h: img.naturalHeight });
          }
        };
        img.onerror = () => resolve({ url: src, w: imgDimensions.w, h: imgDimensions.h });
        img.src = src;
      });
    },
    [imgDimensions.w, imgDimensions.h]
  );

  const remapAnnotationsForCrop = (rectToCrop: CropRect) => {
    setStrokes((prev) =>
      prev.map((s) => ({
        ...s,
        points: s.points.map((pt) => ({
          x: (pt.x - rectToCrop.x) / rectToCrop.w,
          y: (pt.y - rectToCrop.y) / rectToCrop.h,
        })),
        widthRatio: s.widthRatio / rectToCrop.w,
      }))
    );

    setTextItems((prev) =>
      prev
        .map((t) => ({
          ...t,
          x: (t.x - rectToCrop.x) / rectToCrop.w,
          y: (t.y - rectToCrop.y) / rectToCrop.h,
        }))
        .filter((t) => t.x >= -0.2 && t.x <= 1.2 && t.y >= -0.2 && t.y <= 1.2)
    );
  };

  const handleApplyCrop = async () => {
    const result = await performCrop(workingSrc, cropRect);
    remapAnnotationsForCrop(cropRect);
    setWorkingSrc(result.url);
    setImgDimensions({ w: result.w, h: result.h });
    setCropRect({ x: 0.08, y: 0.08, w: 0.84, h: 0.84 });
    setActiveTool('none');
  };

  // --- Rotate 90° ---
  const handleRotate = () => {
    const img = new Image();
    if (!workingSrc.startsWith('data:')) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalHeight;
      canvas.height = img.naturalWidth;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.translate(canvas.width / 2, canvas.height / 2);
        ctx.rotate(Math.PI / 2);
        ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
        setWorkingSrc(canvas.toDataURL('image/jpeg', 0.92));
        setImgDimensions({ w: canvas.width, h: canvas.height });

        // Rotate existing strokes & texts 90° clockwise: (x, y) -> (1 - y, x)
        setStrokes((prev) =>
          prev.map((s) => ({
            ...s,
            points: s.points.map((p) => ({ x: 1 - p.y, y: p.x })),
          }))
        );
        setTextItems((prev) =>
          prev.map((t) => ({
            ...t,
            x: 1 - t.y,
            y: t.x,
          }))
        );
      }
    };
    img.src = workingSrc;
  };

  // --- Undo / Reset ---
  const handleUndo = () => {
    if (activeTool === 'text' && textItems.length > 0) {
      setTextItems((prev) => prev.slice(0, -1));
      return;
    }
    if (strokes.length > 0) {
      setStrokes((prev) => prev.slice(0, -1));
    } else if (textItems.length > 0) {
      setTextItems((prev) => prev.slice(0, -1));
    }
  };

  const handleResetAll = () => {
    if (imageSrc) {
      setWorkingSrc(imageSrc);
      setStrokes([]);
      setTextItems([]);
      setCropRect({ x: 0.08, y: 0.08, w: 0.84, h: 0.84 });
      setActiveTool('none');
    }
  };

  // --- Final Composite & Send (auto-applies crop if crop tool was left open!) ---
  const handleConfirmSend = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (isSending) return;
    setIsSending(true);

    try {
      let sourceToRender = workingSrc;
      let strokesToRender = strokes;
      let textsToRender = textItems;

      // Se o usuário ajustou a caixa de corte e clicou direto em Enviar sem clicar em "Aplicar Corte", aplica o corte automaticamente!
      if (activeTool === 'crop') {
        const cropped = await performCrop(workingSrc, cropRect);
        sourceToRender = cropped.url;
        strokesToRender = strokes.map((s) => ({
          ...s,
          points: s.points.map((pt) => ({
            x: (pt.x - cropRect.x) / cropRect.w,
            y: (pt.y - cropRect.y) / cropRect.h,
          })),
          widthRatio: s.widthRatio / cropRect.w,
        }));
        textsToRender = textItems
          .map((t) => ({
            ...t,
            x: (t.x - cropRect.x) / cropRect.w,
            y: (t.y - cropRect.y) / cropRect.h,
          }))
          .filter((t) => t.x >= -0.2 && t.x <= 1.2 && t.y >= -0.2 && t.y <= 1.2);
      }

      const finalDataUrl = await new Promise<string>((resolve, reject) => {
        const img = new Image();
        if (!sourceToRender.startsWith('data:')) {
          img.crossOrigin = 'anonymous';
        }
        img.onload = () => {
          const maxDim = 1280;
          let w = img.naturalWidth || 800;
          let h = img.naturalHeight || 600;
          if (w > maxDim || h > maxDim) {
            if (w > h) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.round((w * maxDim) / h);
              h = maxDim;
            }
          }

          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(sourceToRender);
            return;
          }

          // White background prevents transparent PNGs turning black in JPEG
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);

          // 1. Base image
          ctx.drawImage(img, 0, 0, w, h);

          // 2. Brush strokes
          for (const s of strokesToRender) {
            if (s.points.length < 2) continue;
            ctx.beginPath();
            ctx.strokeStyle = s.color;
            ctx.lineWidth = Math.max(2, s.widthRatio * w);
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.moveTo(s.points[0].x * w, s.points[0].y * h);
            for (let i = 1; i < s.points.length; i++) {
              ctx.lineTo(s.points[i].x * w, s.points[i].y * h);
            }
            ctx.stroke();
          }

          // 3. Text annotations
          for (const item of textsToRender) {
            const fontSize = Math.max(16, Math.round(item.sizeRatio * Math.min(w, h)));
            ctx.font = `700 ${fontSize}px 'Plus Jakarta Sans', system-ui, sans-serif`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';

            const tx = item.x * w;
            const ty = item.y * h;

            ctx.lineWidth = Math.max(3, fontSize * 0.14);
            ctx.strokeStyle =
              item.color === '#0F172A' ? 'rgba(255,255,255,0.85)' : 'rgba(15,23,42,0.75)';
            ctx.strokeText(item.text, tx, ty);

            ctx.fillStyle = item.color;
            ctx.fillText(item.text, tx, ty);
          }

          resolve(canvas.toDataURL('image/jpeg', 0.86));
        };
        img.onerror = () => reject(new Error('Falha ao processar imagem.'));
        img.src = sourceToRender;
      });

      await onSend(finalDataUrl, caption.trim());
    } finally {
      setIsSending(false);
    }
  };

  // Helper to apply quick aspect-ratio preset in crop mode
  const applyAspectPreset = (aspect: 'free' | '1:1' | '4:3' | '16:9') => {
    if (aspect === 'free') {
      setCropRect({ x: 0.06, y: 0.06, w: 0.88, h: 0.88 });
      return;
    }
    const imgRatio = imgDimensions.w / Math.max(1, imgDimensions.h);
    const targetRatio = aspect === '1:1' ? 1 : aspect === '4:3' ? 4 / 3 : 16 / 9;

    let w = 0.86;
    let h = (w * imgRatio) / targetRatio;
    if (h > 0.86) {
      h = 0.86;
      w = (h * targetRatio) / imgRatio;
    }
    setCropRect({
      x: (1 - w) / 2,
      y: (1 - h) / 2,
      w,
      h,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-950/95 backdrop-blur-md text-white animate-modal-backdrop select-none">
      {/* Top Bar */}
      <div className="flex items-center justify-between px-3 sm:px-5 py-3 bg-slate-900/70 border-b border-white/10 shrink-0">
        <button
          type="button"
          onClick={onClose}
          disabled={isSending}
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full hover:bg-white/10 active:scale-95 transition cursor-pointer"
          title="Cancelar"
          aria-label="Fechar editor"
        >
          <X className="w-5 h-5 text-white" />
        </button>

        {/* WhatsApp-style Edit Tools */}
        <div className="flex items-center gap-1 sm:gap-2">
          <button
            type="button"
            onClick={() => {
              if (activeTool === 'crop') {
                setActiveTool('none');
              } else {
                setCropRect({ x: 0.08, y: 0.08, w: 0.84, h: 0.84 });
                setActiveTool('crop');
              }
            }}
            className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
              activeTool === 'crop'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-200 hover:bg-white/10'
            }`}
            title="Cortar imagem"
          >
            <Crop className="w-4 h-4" />
            <span className="hidden sm:inline">Cortar</span>
          </button>

          <button
            type="button"
            onClick={handleRotate}
            className="min-h-[40px] px-3 rounded-xl text-xs font-semibold text-slate-200 hover:bg-white/10 flex items-center gap-1.5 transition cursor-pointer"
            title="Girar 90°"
          >
            <RotateCw className="w-4 h-4" />
            <span className="hidden sm:inline">Girar</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTool(activeTool === 'draw' ? 'none' : 'draw')}
            className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
              activeTool === 'draw'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-200 hover:bg-white/10'
            }`}
            title="Riscar / Desenhar na imagem"
          >
            <Pencil className="w-4 h-4" />
            <span className="hidden sm:inline">Riscar</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTool(activeTool === 'text' ? 'none' : 'text')}
            className={`min-h-[40px] px-3 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
              activeTool === 'text'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-200 hover:bg-white/10'
            }`}
            title="Escrever texto na imagem"
          >
            <Type className="w-4 h-4" />
            <span className="hidden sm:inline">Escrever</span>
          </button>

          {(strokes.length > 0 || textItems.length > 0) && (
            <button
              type="button"
              onClick={handleUndo}
              className="min-h-[40px] px-2.5 rounded-xl text-xs font-semibold text-slate-200 hover:bg-white/10 flex items-center gap-1 transition cursor-pointer"
              title="Desfazer último traço"
            >
              <Undo2 className="w-4 h-4" />
            </button>
          )}

          {workingSrc !== imageSrc && (
            <button
              type="button"
              onClick={handleResetAll}
              className="min-h-[40px] px-2.5 rounded-xl text-xs font-semibold text-amber-300 hover:bg-white/10 flex items-center gap-1 transition cursor-pointer"
              title="Restaurar imagem original"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Contextual Sub-toolbar for Draw / Text / Crop */}
      {activeTool === 'draw' && (
        <div className="flex flex-wrap items-center justify-center gap-3 px-4 py-2 bg-slate-900/90 border-b border-white/10 animate-popover-in">
          <div className="flex items-center gap-2">
            {PALETTE_COLORS.map((col) => (
              <button
                key={col}
                type="button"
                onClick={() => setBrushColor(col)}
                className={`w-6 h-6 rounded-full border-2 transition cursor-pointer ${
                  brushColor === col ? 'border-blue-400 scale-125' : 'border-white/40'
                }`}
                style={{ backgroundColor: col }}
                aria-label={`Cor ${col}`}
              />
            ))}
          </div>
          <div className="h-4 w-px bg-white/15" />
          <div className="flex items-center gap-1.5 text-xs">
            {[
              { label: 'Fino', val: 0.004 },
              { label: 'Médio', val: 0.008 },
              { label: 'Grosso', val: 0.015 },
            ].map((w) => (
              <button
                key={w.label}
                type="button"
                onClick={() => setBrushWidth(w.val)}
                className={`px-2.5 py-1 rounded-lg transition cursor-pointer ${
                  brushWidth === w.val
                    ? 'bg-blue-600 text-white'
                    : 'bg-white/10 text-slate-300 hover:bg-white/20'
                }`}
              >
                {w.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {activeTool === 'text' && (
        <form
          onSubmit={handleAddText}
          className="flex flex-wrap items-center justify-center gap-2.5 px-4 py-2 bg-slate-900/90 border-b border-white/10 animate-popover-in"
        >
          <input
            type="text"
            value={textDraft}
            onChange={(e) => setTextDraft(e.target.value)}
            placeholder="Digite o texto e aperte Enter..."
            className="px-3 py-1.5 bg-white/10 border border-white/20 rounded-xl text-xs text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 w-56 sm:w-64"
            autoFocus
          />
          <div className="flex items-center gap-1.5">
            {PALETTE_COLORS.map((col) => (
              <button
                key={col}
                type="button"
                onClick={() => setTextColor(col)}
                className={`w-5 h-5 rounded-full border-2 transition cursor-pointer ${
                  textColor === col ? 'border-blue-400 scale-125' : 'border-white/40'
                }`}
                style={{ backgroundColor: col }}
              />
            ))}
          </div>
          <button
            type="submit"
            disabled={!textDraft.trim()}
            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white text-xs font-semibold rounded-xl transition cursor-pointer"
          >
            Colocar na foto
          </button>
          <span className="text-[11px] text-slate-400 hidden md:inline">
            Arraste o texto na foto para posicionar
          </span>
        </form>
      )}

      {activeTool === 'crop' && (
        <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3 px-4 py-2 bg-slate-900/90 border-b border-white/10 animate-popover-in">
          <div className="flex items-center gap-1 bg-white/10 p-1 rounded-xl">
            {(['free', '1:1', '4:3', '16:9'] as const).map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => applyAspectPreset(preset)}
                className="px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:bg-white/15 rounded-lg transition cursor-pointer"
              >
                {preset === 'free' ? 'Livre' : preset}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleApplyCrop}
            className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold rounded-xl flex items-center gap-1.5 transition cursor-pointer active:scale-95 shadow-sm"
          >
            <Check className="w-3.5 h-3.5" />
            <span>Aplicar Corte</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTool('none')}
            className="px-3 py-1.5 bg-white/10 hover:bg-white/20 text-slate-200 text-xs font-semibold rounded-xl transition cursor-pointer"
          >
            Cancelar
          </button>
        </div>
      )}

      {/* Main Image Stage Wrapper (measured cleanly via ResizeObserver for 1:1 image match) */}
      <div
        ref={stageWrapperRef}
        className="flex-1 min-h-0 flex items-center justify-center p-3 sm:p-5 overflow-hidden"
      >
        <div
          ref={stageRef}
          style={{
            width: `${stageSize.width}px`,
            height: `${stageSize.height}px`,
          }}
          className="relative shrink-0 shadow-2xl"
        >
          {/* Clipped Image + Draw Canvas Container */}
          <div className="relative w-full h-full rounded-xl overflow-hidden bg-black/40">
            <img
              src={workingSrc}
              alt="Pré-visualização da imagem"
              className="w-full h-full object-fill block pointer-events-none select-none"
              draggable={false}
              referrerPolicy="no-referrer"
            />

            {/* Drawing Canvas Layer */}
            <canvas
              ref={drawCanvasRef}
              width={Math.max(400, Math.min(1200, imgDimensions.w))}
              height={Math.max(400, Math.min(1200, imgDimensions.h))}
              onPointerDown={handleStagePointerDown}
              onPointerMove={handleStagePointerMove}
              onPointerUp={handleStagePointerUp}
              className={`absolute inset-0 w-full h-full touch-none ${
                activeTool === 'draw' ? 'cursor-crosshair z-20' : 'pointer-events-none z-10'
              }`}
            />

            {/* Draggable Text Annotations */}
            {textItems.map((item) => (
              <div
                key={item.id}
                onPointerDown={(e) => handleTextPointerDown(e, item.id)}
                onPointerMove={(e) => handleTextPointerMove(e, item.id)}
                onPointerUp={handleTextPointerUp}
                style={{
                  left: `${item.x * 100}%`,
                  top: `${item.y * 100}%`,
                  color: item.color,
                  textShadow:
                    item.color === '#0F172A'
                      ? '0 1px 4px rgba(255,255,255,0.9)'
                      : '0 2px 6px rgba(0,0,0,0.85)',
                }}
                className="absolute -translate-x-1/2 -translate-y-1/2 z-30 font-bold text-lg sm:text-2xl whitespace-nowrap cursor-move px-2 py-1 rounded-lg hover:bg-black/30 group touch-none"
              >
                <span>{item.text}</span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setTextItems((prev) => prev.filter((t) => t.id !== item.id));
                  }}
                  className="ml-2 opacity-0 group-hover:opacity-100 p-1 bg-rose-600 text-white rounded-full inline-flex items-center justify-center transition"
                  title="Remover texto"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}

            {/* Dark outer mask for crop (rendered cleanly inside rounded image area) */}
            {activeTool === 'crop' && (
              <div
                style={{
                  left: `${cropRect.x * 100}%`,
                  top: `${cropRect.y * 100}%`,
                  width: `${cropRect.w * 100}%`,
                  height: `${cropRect.h * 100}%`,
                  boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.62)',
                }}
                className="absolute z-20 pointer-events-none"
              />
            )}
          </div>

          {/* Interactive Crop Box & Handles (outside overflow-hidden so handles are NEVER clipped!) */}
          {activeTool === 'crop' && (
            <div
              onPointerDown={(e) => startCropDrag(e, 'move')}
              style={{
                left: `${cropRect.x * 100}%`,
                top: `${cropRect.y * 100}%`,
                width: `${cropRect.w * 100}%`,
                height: `${cropRect.h * 100}%`,
              }}
              className="absolute z-30 border-2 border-white cursor-move touch-none"
            >
              {/* Rule of thirds grid */}
              <div className="absolute inset-0 grid grid-cols-3 grid-rows-3 pointer-events-none">
                <div className="border-r border-b border-white/30" />
                <div className="border-r border-b border-white/30" />
                <div className="border-b border-white/30" />
                <div className="border-r border-b border-white/30" />
                <div className="border-r border-b border-white/30" />
                <div className="border-b border-white/30" />
                <div className="border-r border-white/30" />
                <div className="border-r border-white/30" />
                <div />
              </div>

              {/* Edge Handles (Top, Bottom, Left, Right) */}
              <div
                onPointerDown={(e) => startCropDrag(e, 'n')}
                className="absolute -top-3 left-4 right-4 h-6 cursor-ns-resize flex items-center justify-center touch-none"
              >
                <div className="w-8 h-1 bg-white rounded-full shadow-sm" />
              </div>
              <div
                onPointerDown={(e) => startCropDrag(e, 's')}
                className="absolute -bottom-3 left-4 right-4 h-6 cursor-ns-resize flex items-center justify-center touch-none"
              >
                <div className="w-8 h-1 bg-white rounded-full shadow-sm" />
              </div>
              <div
                onPointerDown={(e) => startCropDrag(e, 'w')}
                className="absolute -left-3 top-4 bottom-4 w-6 cursor-ew-resize flex items-center justify-center touch-none"
              >
                <div className="h-8 w-1 bg-white rounded-full shadow-sm" />
              </div>
              <div
                onPointerDown={(e) => startCropDrag(e, 'e')}
                className="absolute -right-3 top-4 bottom-4 w-6 cursor-ew-resize flex items-center justify-center touch-none"
              >
                <div className="h-8 w-1 bg-white rounded-full shadow-sm" />
              </div>

              {/* 4 Big Touch-Friendly Corner Handles with L-Brackets */}
              <div
                onPointerDown={(e) => startCropDrag(e, 'nw')}
                className="absolute -top-4 -left-4 w-9 h-9 cursor-nwse-resize flex items-center justify-center touch-none"
              >
                <div className="w-4 h-4 border-t-[3px] border-l-[3px] border-blue-400 bg-white/10 rounded-tl-xs shadow-sm" />
              </div>
              <div
                onPointerDown={(e) => startCropDrag(e, 'ne')}
                className="absolute -top-4 -right-4 w-9 h-9 cursor-nesw-resize flex items-center justify-center touch-none"
              >
                <div className="w-4 h-4 border-t-[3px] border-r-[3px] border-blue-400 bg-white/10 rounded-tr-xs shadow-sm" />
              </div>
              <div
                onPointerDown={(e) => startCropDrag(e, 'sw')}
                className="absolute -bottom-4 -left-4 w-9 h-9 cursor-nesw-resize flex items-center justify-center touch-none"
              >
                <div className="w-4 h-4 border-b-[3px] border-l-[3px] border-blue-400 bg-white/10 rounded-bl-xs shadow-sm" />
              </div>
              <div
                onPointerDown={(e) => startCropDrag(e, 'se')}
                className="absolute -bottom-4 -right-4 w-9 h-9 cursor-nwse-resize flex items-center justify-center touch-none"
              >
                <div className="w-4 h-4 border-b-[3px] border-r-[3px] border-blue-400 bg-white/10 rounded-br-xs shadow-sm" />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Caption & Send Bar */}
      <div className="px-4 py-3 bg-slate-900/90 border-t border-white/10 shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="max-w-2xl mx-auto space-y-2">
          {replyingTo && (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-white/10 text-xs text-slate-200">
              <Reply className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              <span className="font-semibold text-blue-300 shrink-0">
                Respondendo a {replyingTo.senderName}:
              </span>
              <span className="truncate text-slate-300">
                {replyingTo.type === 'image' ? '📷 Foto' : replyingTo.text}
              </span>
            </div>
          )}

          <form onSubmit={handleConfirmSend} className="flex items-center gap-2.5">
            <input
              type="text"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Adicione uma descrição ou legenda à imagem..."
              className="flex-1 px-4 py-3 bg-white/10 border border-white/15 rounded-2xl text-sm text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:bg-white/15 transition"
            />
            <button
              type="submit"
              disabled={isSending}
              className="min-h-[46px] px-5 bg-blue-600 hover:bg-blue-500 active:scale-95 text-white font-semibold text-sm rounded-2xl shadow-lg shadow-blue-600/30 flex items-center gap-2 transition cursor-pointer disabled:opacity-60 shrink-0"
            >
              {isSending ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Enviando...</span>
                </>
              ) : (
                <>
                  <Send className="w-4 h-4" />
                  <span>Enviar</span>
                </>
              )}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
};
