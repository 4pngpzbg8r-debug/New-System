import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Bookmark, Check, Clock3, Coffee, Move, RotateCcw, Settings2, ZoomIn, ZoomOut } from 'lucide-react';
import { getDefaultTableSlotPercent, orderTablesRtlRows } from './posHelpers.js';

const ACTIVE_ORDER_STATES = ['open', 'sent', 'preparing', 'ready', 'served'];
const MIN_ZOOM = 0.75;
const MAX_ZOOM = 1.85;
const ZOOM_STEP = 0.15;

export interface CafeFloor3DProps {
  tables: any[];
  orderMap: Map<number, any>;
  reservedSet: Set<number>;
  selectedTableId: string;
  onSelectTable: (tableId: string) => void;
  onToggleReserve: (tableId: number) => void;
  fmt: (amount: number, currency?: string) => string;
  currency: string;
  lang: string;
  text: (key: string) => string;
  canEditLayout?: boolean;
  editLayoutMode?: boolean;
  draftPositions?: Record<number, { posX: number; posY: number }>;
  onUpdateTablePos?: (tableId: number, posX: number, posY: number) => void;
  onSaveLayout?: () => void;
  onResetLayout?: () => void;
  onExitEditLayout?: () => void;
  onOpenTableManager?: () => void;
  layoutBusy?: boolean;
}

function tableNumberText(table: any, fallbackIndex?: number): string {
  const raw = String(table?.tableNumber ?? table?.label ?? table?.id ?? '').trim();
  if (/^\d+$/.test(raw)) return raw;
  const match = raw.match(/^(?:table|طاولة|t)\s*#?\s*(\d+)$/i);
  if (match) return match[1];
  if (raw) return raw;
  return String((fallbackIndex ?? 0) + 1);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function CafeFloor3D({
  tables,
  orderMap,
  reservedSet,
  selectedTableId,
  onSelectTable,
  onToggleReserve,
  fmt,
  currency,
  lang,
  text,
  canEditLayout = false,
  editLayoutMode = false,
  draftPositions,
  onUpdateTablePos,
  onSaveLayout,
  onResetLayout,
  onExitEditLayout,
  onOpenTableManager,
  layoutBusy = false,
}: CafeFloor3DProps) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [draggingTableId, setDraggingTableId] = useState<number | null>(null);

  const floorRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
  } | null>(null);
  const tableDragRef = useRef<{
    pointerId: number;
    tableId: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const zoomPercent = Math.round(zoom * 100);
  const orderedTables = orderTablesRtlRows(tables);
  const hasSavedCustomCoords = orderedTables.some(
    (t) => t?.posX != null && t?.posY != null && Number.isFinite(Number(t.posX)) && Number.isFinite(Number(t.posY)),
  );
  const useFreeCanvas = editLayoutMode || hasSavedCustomCoords;

  const handleZoomChange = (delta: number) => {
    setZoom((prev) => Number(clamp(prev + delta, MIN_ZOOM, MAX_ZOOM).toFixed(2)));
  };

  const handleResetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || draggingTableId !== null || editLayoutMode) return;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: pan.x,
      originY: pan.y,
      moved: false,
    };
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const tDrag = tableDragRef.current;
    if (tDrag && tDrag.pointerId === event.pointerId && floorRef.current && onUpdateTablePos) {
      const rect = floorRef.current.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        tDrag.moved = true;
        const rawX = ((event.clientX - rect.left) / rect.width) * 100;
        const rawY = ((event.clientY - rect.top) / rect.height) * 100;
        onUpdateTablePos(
          tDrag.tableId,
          Number(clamp(rawX, 5, 95).toFixed(2)),
          Number(clamp(rawY, 14, 88).toFixed(2)),
        );
      }
      return;
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.clientX - drag.startX;
    const dy = event.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > 6) {
      drag.moved = true;
      setIsDragging(true);
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        /* pointer capture optional */
      }
    }
    if (drag.moved) {
      const limitX = 280 * zoom;
      const limitY = 170 * zoom;
      setPan({
        x: clamp(drag.originX + dx, -limitX, limitX),
        y: clamp(drag.originY + dy, -limitY, limitY),
      });
    }
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const tDrag = tableDragRef.current;
    if (tDrag && tDrag.pointerId === event.pointerId) {
      if (tDrag.moved) {
        suppressClickRef.current = true;
        window.setTimeout(() => {
          suppressClickRef.current = false;
        }, 80);
      }
      tableDragRef.current = null;
      setDraggingTableId(null);
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        /* ignore */
      }
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.moved) {
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 60);
      try {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      } catch {
        /* ignore release failure */
      }
    }
    dragRef.current = null;
    setIsDragging(false);
  };

  const startTableDrag = (event: ReactPointerEvent<HTMLDivElement>, tableId: number) => {
    if (!editLayoutMode || event.button !== 0) return;
    event.stopPropagation();
    tableDragRef.current = { pointerId: event.pointerId, tableId, moved: false };
    setDraggingTableId(tableId);
    try {
      event.currentTarget.closest('.cafe-3d-viewport')?.setPointerCapture(event.pointerId);
    } catch {
      /* optional */
    }
  };

  const renderTableStation = (table: any, idx: number, freeCoords?: { posX: number; posY: number }) => {
    const tid = Number(table.id);
    const optOrder = orderMap.get(tid);
    const occupied = optOrder
      ? Boolean(ACTIVE_ORDER_STATES.includes(optOrder.status) && (optOrder.items?.length || 0) > 0)
      : Boolean(table.status === 'occupied' || table.occupied);
    const isReserved = !occupied && Boolean(table.active) && (reservedSet.has(tid) || Boolean(table.reserved));
    const isSelected = selectedTableId === String(table.id);
    const numLabel = tableNumberText(table, idx);
    const tableState = occupied ? 'occupied' : isReserved ? 'reserved' : 'free';
    const orderTotal = optOrder
      ? Number(optOrder.totalMinor || 0)
      : Number(table.orderTotalMinor ?? table.activeOrderTotalMinor ?? table.orderDueMinor ?? 0);
    const itemCount = optOrder
      ? (optOrder.items || []).reduce((sum: number, item: any) => sum + Number(item.quantity || 0), 0)
      : Number(table.activeOrderItemCount || 0);

    // Split 8-column row visually around the central bar aisle in standard 16-table RTL view
    const colIdx = idx % 8;
    const wingClass = !freeCoords
      ? colIdx === 3
        ? ' aisle-edge-right'
        : colIdx === 4
          ? ' aisle-edge-left'
          : ''
      : '';

    const wrapStyle = freeCoords
      ? { left: `${freeCoords.posX}%`, top: `${freeCoords.posY}%` }
      : undefined;

    return (
      <div
        key={table.id}
        style={wrapStyle}
        onPointerDown={(e) => startTableDrag(e, tid)}
        className={`cafe-3d-round-wrap${wingClass}${freeCoords ? ' is-free-pos' : ''}${editLayoutMode ? ' is-editable' : ''}${draggingTableId === tid ? ' is-dragging-table' : ''}`}
      >
        <button
          type="button"
          disabled={!table.active}
          onClick={() => {
            if (suppressClickRef.current || editLayoutMode) return;
            onSelectTable(String(table.id));
          }}
          aria-pressed={isSelected}
          aria-label={`${lang === 'ar' ? 'طاولة' : 'Table'} ${numLabel} - ${occupied ? text('occupiedTable') : isReserved ? text('reservedTable') : text('availableTable')}`}
          className={`cafe-3d-round-station state-${tableState}${isSelected ? ' is-selected' : ''}${!table.active ? ' is-inactive' : ''}`}
        >
          {/* Floating Navy Rectangular Number Badge Matching Reference */}
          <span className={`cafe-3d-num-badge state-${tableState}${isSelected ? ' is-selected' : ''}`}>
            <i className={`cafe-3d-status-dot state-${tableState}`} aria-hidden="true" />
            <span>{numLabel}</span>
            {isReserved && !occupied && <Clock3 size={9} aria-hidden="true" />}
          </span>

          {/* Luminous Blue/Cyan Selection Floor Halo */}
          {isSelected && <span className="cafe-3d-selection-halo" aria-hidden="true" />}

          {/* Round Oak Pedestal Table + 4 Upholstered Chairs */}
          <div className="cafe-3d-round-assembly" aria-hidden="true">
            <span className="cafe-3d-chair-pos pos-nw" />
            <span className="cafe-3d-chair-pos pos-ne" />
            <span className={`cafe-3d-round-top state-${tableState}${isSelected ? ' is-selected' : ''}`}>
              <span className="cafe-3d-round-inner" />
              {occupied && <span className="cafe-3d-cup" />}
            </span>
            <span className="cafe-3d-round-pedestal" />
            <span className="cafe-3d-chair-pos pos-sw" />
            <span className="cafe-3d-chair-pos pos-se" />
          </div>

          {/* Compact Live Order / Status Footer */}
          <span className={`cafe-3d-meta state-${tableState}`}>
            {occupied
              ? `${itemCount ? `${itemCount}× · ` : ''}${fmt(orderTotal, table.currency || currency)}`
              : isReserved
                ? text('reservedTable')
                : table.active
                  ? text('availableTable')
                  : text('inactive')}
          </span>
        </button>

        {!occupied && table.active && !editLayoutMode && (
          <button
            type="button"
            className={`cafe-3d-reserve-btn${isReserved ? ' is-reserved' : ''}`}
            aria-label={isReserved ? text('releaseReserved') : text('markReserved')}
            title={isReserved ? text('releaseReserved') : text('markReserved')}
            onClick={(e) => {
              e.stopPropagation();
              if (suppressClickRef.current) return;
              onToggleReserve(tid);
            }}
          >
            <Bookmark size={10} />
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="cafe-3d-stage" role="region" aria-label={lang === 'ar' ? 'مخطط طاولات المقهى ثلاثي الأبعاد' : '3D Interactive Café Floor Plan'}>
      <div className="cafe-3d-controls-bar">
        <div className="cafe-3d-legend-group">
          <span className="cafe-3d-legend-item">
            <i className="cafe-3d-legend-dot free" />
            {text('availableTable')}
          </span>
          <span className="cafe-3d-legend-item">
            <i className="cafe-3d-legend-dot occupied" />
            {text('occupiedTable')}
          </span>
          <span className="cafe-3d-legend-item">
            <i className="cafe-3d-legend-dot selected" />
            {lang === 'ar' ? 'محددة' : 'Selected'}
          </span>
          {!editLayoutMode && (
            <span className="cafe-3d-pan-hint">
              <Move size={13} />
              {lang === 'ar' ? 'اسحب للتحريك' : 'Drag to pan'}
            </span>
          )}
        </div>

        {editLayoutMode && canEditLayout ? (
          <div className="cafe-3d-layout-edit-actions">
            <span className="cafe-3d-edit-tip">
              <Move size={13} />
              {lang === 'ar' ? 'اسحب أي طاولة لتغيير مكانها' : 'Drag any table to reposition'}
            </span>
            {onOpenTableManager && (
              <button type="button" className="cafe-3d-tool-btn" onClick={onOpenTableManager} disabled={layoutBusy}>
                <Settings2 size={14} />
                <span>{text('manageTables')}</span>
              </button>
            )}
            {onResetLayout && (
              <button type="button" className="cafe-3d-tool-btn" onClick={onResetLayout} disabled={layoutBusy}>
                <RotateCcw size={14} />
                <span>{text('resetLayout')}</span>
              </button>
            )}
            {onSaveLayout && (
              <button type="button" className="cafe-3d-tool-btn primary" onClick={onSaveLayout} disabled={layoutBusy}>
                <Check size={14} />
                <span>{text('saveLayout')}</span>
              </button>
            )}
            {onExitEditLayout && (
              <button type="button" className="cafe-3d-tool-btn" onClick={onExitEditLayout} disabled={layoutBusy}>
                <span>{text('doneEditing')}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="cafe-3d-zoom-group" role="group" aria-label={lang === 'ar' ? 'عناصر التكبير والتحريك' : 'Zoom & Pan controls'}>
            <button
              type="button"
              className="cafe-3d-tool-btn"
              aria-label={lang === 'ar' ? 'تصغير المخطط' : 'Zoom out'}
              disabled={zoom <= MIN_ZOOM}
              onClick={() => handleZoomChange(-ZOOM_STEP)}
            >
              <ZoomOut size={15} />
            </button>
            <span className="cafe-3d-zoom-readout" aria-live="polite">{zoomPercent}%</span>
            <button
              type="button"
              className="cafe-3d-tool-btn"
              aria-label={lang === 'ar' ? 'تكبير المخطط' : 'Zoom in'}
              disabled={zoom >= MAX_ZOOM}
              onClick={() => handleZoomChange(ZOOM_STEP)}
            >
              <ZoomIn size={15} />
            </button>
            <button
              type="button"
              className="cafe-3d-tool-btn reset"
              aria-label={lang === 'ar' ? 'إعادة ضبط العرض' : 'Reset view'}
              onClick={handleResetView}
              disabled={zoom === 1 && pan.x === 0 && pan.y === 0}
            >
              <RotateCcw size={14} />
              <span>{lang === 'ar' ? 'إعادة ضبط' : 'Reset'}</span>
            </button>
          </div>
        )}
      </div>

      <div
        className={`cafe-3d-viewport${isDragging ? ' is-dragging' : ''}${editLayoutMode ? ' is-edit-mode' : ''}`}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
      >
        <div
          className="cafe-3d-canvas"
          style={{ transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})` }}
        >
          <div className="cafe-3d-room-shell">
            {/* Warm Slatted Wood Back Wall + Central PLAYPAUSE Bar Counter */}
            <div className="cafe-3d-backwall" aria-hidden="true">
              <div className="cafe-3d-wood-wing wing-left">
                <span className="cafe-3d-soffit-glow" />
                <span className="cafe-3d-plant pot-sm" />
                <span className="cafe-3d-plant pot-md" />
              </div>

              <div className="cafe-3d-central-bar">
                <div className="cafe-3d-bar-equipment">
                  <span className="cafe-3d-espresso-unit"><Coffee size={13} /></span>
                  <span className="cafe-3d-bar-shelf" />
                  <span className="cafe-3d-espresso-unit alt" />
                </div>
                <div className="cafe-3d-bar-front">
                  <span className="cafe-3d-bar-sign">PLAYPAUSE</span>
                </div>
              </div>

              <div className="cafe-3d-wood-wing wing-right">
                <span className="cafe-3d-soffit-glow" />
                <span className="cafe-3d-plant pot-md" />
                <span className="cafe-3d-plant pot-sm" />
              </div>
            </div>

            {/* Cutaway Side Walls w/ Framed Minimalist Art + Oak Floor */}
            <div className="cafe-3d-room-body">
              <div className="cafe-3d-sidewall side-left" aria-hidden="true">
                <span className="cafe-3d-wall-frame" />
                <span className="cafe-3d-wall-frame" />
                <span className="cafe-3d-plant corner-front" />
              </div>

              <div className="cafe-3d-floor" ref={floorRef}>
                <div className="cafe-3d-sunwash wash-left" aria-hidden="true" />
                <div className="cafe-3d-sunwash wash-right" aria-hidden="true" />

                {orderedTables.length === 0 ? (
                  <div className="cafe-3d-empty">
                    {lang === 'ar' ? 'لا توجد طاولات مطابقة للتصفية الحالية.' : 'No tables match the selected status filter.'}
                  </div>
                ) : useFreeCanvas ? (
                  <div className={`cafe-3d-free-canvas${editLayoutMode ? ' show-grid' : ''}`}>
                    {orderedTables.map((table, idx) => {
                      const fallback = getDefaultTableSlotPercent(idx);
                      const custom = draftPositions?.[Number(table.id)];
                      const posX = custom?.posX ?? (table.posX != null ? Number(table.posX) : fallback.posX);
                      const posY = custom?.posY ?? (table.posY != null ? Number(table.posY) : fallback.posY);
                      return renderTableStation(table, idx, { posX, posY });
                    })}
                  </div>
                ) : (
                  /* Strict RTL 2-Row x 8-Column Grid: Back Row R->L 1..8, Front Row R->L 9..16 */
                  <div className="cafe-3d-grid" dir="rtl">
                    {orderedTables.map((table, idx) => renderTableStation(table, idx))}
                  </div>
                )}
              </div>

              <div className="cafe-3d-sidewall side-right" aria-hidden="true">
                <span className="cafe-3d-wall-frame" />
                <span className="cafe-3d-wall-frame" />
                <span className="cafe-3d-plant corner-front" />
              </div>
            </div>

            <div className="cafe-3d-cutaway-lip" aria-hidden="true" />
          </div>
        </div>
      </div>
    </div>
  );
}
