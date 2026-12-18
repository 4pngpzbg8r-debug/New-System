import React from "react";
import type { TableSeatingType } from "./cafeFloorGeometry.js";

export interface Cafe3DTableObjectProps {
  /** Unique table id used to scope SVG gradient IDs */
  tableId: string;
  type: TableSeatingType;
  seats: number;
  rotation: number;
  /** True when the table sits cleanly on its original 16-table slot in the café base photo */
  isDefaultSlot: boolean;
  isSelected: boolean;
  isHovered: boolean;
  isDragging: boolean;
  isInvalidDrag: boolean;
  isUnavailable: boolean;
}

/**
 * Formats a clean table display code (e.g. "1" -> "T1", "13" -> "T13", "VIP-1" -> "VIP-1")
 * matching the PLAYPAUSE 3D floor plan identification specification.
 */
export function formatTableCode(label: string, tableNumber?: number): string {
  const raw = String(label ?? "").trim();
  if (!raw) return tableNumber ? `T${tableNumber}` : "T1";
  const alreadyPrefixed = raw.match(/^t\s*[-#:]?\s*(\d+)$/i);
  if (alreadyPrefixed && alreadyPrefixed[1]) return `T${Number(alreadyPrefixed[1])}`;
  if (/^\d+$/.test(raw)) return `T${Number(raw)}`;
  return raw;
}

/**
 * Computes evenly spaced chair coordinates & facing angles around a round or rectangular tabletop.
 * Alternates authentic PLAYPAUSE navy-blue and warm taupe-grey upholstery.
 */
function computeChairLayout(
  type: TableSeatingType,
  seats: number,
  extraOnly: boolean,
): Array<{ x: number; y: number; angleDeg: number; color: "blue" | "grey" }> {
  const count = Math.max(0, Math.min(12, Math.round(seats)));
  if (count === 0) return [];

  const isRect = type === "rectangular" || type === "booth";

  if (isRect) {
    // Booth tables sit against the blue sofa on the right; chairs line the aisle (left) side
    // and top/bottom ends if more seats are added.
    const aisleSeats = type === "booth" ? Math.min(count, 4) : Math.ceil(count / 2);
    const result: Array<{ x: number; y: number; angleDeg: number; color: "blue" | "grey" }> = [];
    if (extraOnly) {
      // Default booth photo already has 2 chairs on the aisle side; render extra chairs beyond 4
      const extraCount = Math.max(0, count - 4);
      const spots = [
        { x: 50, y: 12, angleDeg: 180 },
        { x: 50, y: 128, angleDeg: 0 },
        { x: 16, y: 70, angleDeg: 90 },
        { x: 16, y: 34, angleDeg: 90 },
        { x: 16, y: 106, angleDeg: 90 },
        { x: 84, y: 70, angleDeg: 270 },
      ];
      for (let i = 0; i < Math.min(extraCount, spots.length); i++) {
        result.push({
          ...spots[i],
          color: i % 2 === 0 ? "blue" : "grey",
        });
      }
      return result;
    }

    for (let i = 0; i < aisleSeats; i++) {
      const frac = aisleSeats === 1 ? 0.5 : i / (aisleSeats - 1);
      const y = 32 + frac * 76;
      result.push({
        x: 19,
        y,
        angleDeg: 90,
        color: i % 2 === 0 ? "grey" : "blue",
      });
    }
    if (type !== "booth") {
      const rightSeats = count - aisleSeats;
      for (let i = 0; i < rightSeats; i++) {
        const frac = rightSeats === 1 ? 0.5 : i / (rightSeats - 1);
        const y = 32 + frac * 76;
        result.push({
          x: 81,
          y,
          angleDeg: 270,
          color: i % 2 === 0 ? "blue" : "grey",
        });
      }
    } else if (count > 4) {
      const extraEnds = count - 4;
      if (extraEnds >= 1) result.push({ x: 50, y: 13, angleDeg: 180, color: "blue" });
      if (extraEnds >= 2) result.push({ x: 50, y: 127, angleDeg: 0, color: "grey" });
    }
    return result;
  }

  // Round table: when extraOnly=true (default slot with >4 chairs), place extra chairs in the
  // open cardinal slots (top, bottom, left, right) between the 4 diagonal baked café chairs.
  if (extraOnly) {
    const extraCount = Math.max(0, count - 4);
    const cardinalAngles = [0, 180, 90, 270, 22, 158, 202, 338];
    const rx = 43;
    const ry = 37;
    return cardinalAngles.slice(0, extraCount).map((deg, idx) => {
      const rad = ((deg - 90) * Math.PI) / 180;
      return {
        x: 60 + Math.cos(rad) * rx,
        y: 56 + Math.sin(rad) * ry,
        angleDeg: deg + 180,
        color: idx % 2 === 0 ? "blue" : "grey",
      };
    });
  }

  // Full independent 3D chair arrangement around round tabletop (matches isometric 45° diagonals for 4 seats)
  const startAngle = count === 4 ? 45 : 0;
  const rx = count > 6 ? 45 : 41;
  const ry = count > 6 ? 39 : 35;
  const chairs: Array<{ x: number; y: number; angleDeg: number; color: "blue" | "grey" }> = [];
  for (let i = 0; i < count; i++) {
    const deg = startAngle + (360 / count) * i;
    const rad = ((deg - 90) * Math.PI) / 180;
    // Mirror café style: left-side chairs blue, right-side chairs alternating grey/blue
    const color: "blue" | "grey" =
      count === 4
        ? i === 0 || i === 1
          ? "grey"
          : "blue"
        : i % 2 === 0
          ? "blue"
          : "grey";
    chairs.push({
      x: 60 + Math.cos(rad) * rx,
      y: 56 + Math.sin(rad) * ry,
      angleDeg: deg + 180,
      color,
    });
  }
  return chairs;
}

/**
 * Renders an individual isometric 3D bucket chair in PLAYPAUSE navy-blue or warm taupe-grey
 * with backrest wrap, seat cushion shading, dark legs, and contact shadow.
 */
const Chair3D: React.FC<{
  x: number;
  y: number;
  angleDeg: number;
  color: "blue" | "grey";
  uid: string;
}> = ({ x, y, angleDeg, color, uid }) => {
  const isBlue = color === "blue";
  const seatFill = isBlue ? `url(#chair-blue-seat-${uid})` : `url(#chair-grey-seat-${uid})`;
  const backFill = isBlue ? `url(#chair-blue-back-${uid})` : `url(#chair-grey-back-${uid})`;
  const rimStroke = isBlue ? "#163A5C" : "#5F5C5A";

  return (
    <g transform={`translate(${x.toFixed(1)}, ${y.toFixed(1)}) rotate(${angleDeg.toFixed(1)})`}>
      {/* Soft contact shadow on wooden herringbone floor */}
      <ellipse cx="0" cy="4.5" rx="14.5" ry="12" fill="rgba(22, 14, 7, 0.34)" />
      {/* Tapered dark wooden legs peeking underneath */}
      <line x1="-8" y1="6" x2="-11" y2="12" stroke="#2D221A" strokeWidth="2.1" strokeLinecap="round" />
      <line x1="8" y1="6" x2="11" y2="12" stroke="#2D221A" strokeWidth="2.1" strokeLinecap="round" />
      <line x1="-8" y1="-6" x2="-10.5" y2="-11" stroke="#2D221A" strokeWidth="1.9" strokeLinecap="round" />
      <line x1="8" y1="-6" x2="10.5" y2="-11" stroke="#2D221A" strokeWidth="1.9" strokeLinecap="round" />
      {/* Seat cushion */}
      <ellipse cx="0" cy="1.2" rx="11.5" ry="9.5" fill={seatFill} stroke={rimStroke} strokeWidth="0.9" />
      {/* Wrap-around curved upholstered backrest */}
      <path
        d="M -12.5 3.5 C -14.2 -6.5, -8.5 -12.5, 0 -12.5 C 8.5 -12.5, 14.2 -6.5, 12.5 3.5 C 11.2 5.4, 8.6 5.2, 8.3 2.5 C 7.8 -4.4, 5.2 -7.6, 0 -7.6 C -5.2 -7.6, -7.8 -4.4, -8.3 2.5 C -8.6 5.2, -11.2 5.4, -12.5 3.5 Z"
        fill={backFill}
        stroke={rimStroke}
        strokeWidth="0.95"
      />
      {/* Top backrest specular highlight */}
      <path
        d="M -8.2 -8.2 C -4.2 -11.2, 4.2 -11.2, 8.2 -8.2"
        fill="none"
        stroke={isBlue ? "rgba(186, 224, 255, 0.42)" : "rgba(255, 255, 255, 0.42)"}
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </g>
  );
};



/**
 * Seamless warm-oak herringbone floor patch placed over a vacated default table slot
 * when a user drags an original table to a new location.
 */
export const VacatedFloorPatch: React.FC<{
  xPercent: number;
  yPercent: number;
  isBooth?: boolean;
}> = ({ xPercent, yPercent, isBooth }) => (
  <div
    aria-hidden="true"
    className="pointer-events-none absolute"
    style={{
      left: `${xPercent}%`,
      top: `${yPercent}%`,
      transform: "translate(-50%, -50%)",
      width: isBooth ? "8.8%" : "11.2%",
      height: isBooth ? "16.5%" : "14.2%",
      zIndex: 4,
      borderRadius: isBooth ? "14%" : "50%",
      background:
        "radial-gradient(ellipse at center, #c88d59 0%, #c0834f 52%, rgba(192,131,79,0.72) 74%, rgba(192,131,79,0) 100%)",
      backgroundImage:
        "repeating-linear-gradient(45deg, rgba(145,86,40,0.14) 0px, rgba(145,86,40,0.14) 5px, transparent 5px, transparent 10px), repeating-linear-gradient(-45deg, rgba(235,186,136,0.15) 0px, rgba(235,186,136,0.15) 5px, transparent 5px, transparent 10px), radial-gradient(ellipse at center, #c88d59 0%, #bf834e 58%, rgba(191,131,78,0.65) 78%, rgba(191,131,78,0) 100%)",
    }}
  />
);

/**
 * Realistic 3D Interactive Café Table Unit.
 *
 * - On untouched default slots (1..16 with 4 seats & 0° rotation): cleanly renders the beveled
 *   natural oak wooden tabletop + white-pot green plant flush over the legacy printed blue number
 *   disc, preserving 100% of the photographic PlayPause chairs and lighting.
 * - On customized, rotated, moved, or newly added tables (or when chairs are added/removed):
 *   renders a complete independent realistic 3D furniture unit with beveled wood tabletop,
 *   potted plant, contact shadows, and dynamically positioned 3D blue & grey upholstered chairs.
 * - When selected: projects a luminous cyan/turquoise circular floor highlight beneath the table
 *   matching the PLAYPAUSE reference design.
 */
export const Cafe3DTableObject: React.FC<Cafe3DTableObjectProps> = ({
  tableId,
  type,
  seats,
  rotation,
  isDefaultSlot,
  isSelected,
  isHovered,
  isDragging,
  isInvalidDrag,
  isUnavailable,
}) => {
  const uid = tableId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const isRect = type === "rectangular" || type === "booth";

  // Determine rendering fidelity mode:
  // 1) Pure tabletop upgrade on untouched default slot (4 seats, 0° rot): blends seamlessly with baked café chairs
  // 2) Default slot with extra chairs (>4 seats, 0° rot): upgrades tabletop + adds realistic 3D extra chairs
  // 3) Full independent 3D furniture unit (moved, added, rotated, or <4 seats): renders full table + all N chairs
  const renderFullFurniture = !isDefaultSlot || Math.abs(rotation) >= 1 || seats < 4;
  const renderExtraChairsOnly = !renderFullFurniture && seats > 4;

  const chairs =
    renderFullFurniture
      ? computeChairLayout(type, seats, false)
      : renderExtraChairsOnly
        ? computeChairLayout(type, seats, true)
        : [];

  return (
    <div
      className="relative pointer-events-none select-none flex items-center justify-center"
      style={{
        width: isRect
          ? "clamp(64px, 7.6vw, 112px)"
          : "clamp(78px, 9.6vw, 144px)",
        height: isRect
          ? "clamp(92px, 11.4vw, 168px)"
          : "clamp(70px, 8.6vw, 128px)",
        opacity: isUnavailable ? 0.62 : 1,
        filter: isUnavailable ? "grayscale(0.38)" : undefined,
        transform: isDragging
          ? "scale(1.06) translateY(-2px)"
          : isHovered
            ? "scale(1.03)"
            : "scale(1)",
        transition: "transform 160ms cubic-bezier(0.16, 1, 0.3, 1), opacity 160ms ease",
      }}
    >
      {/* Selected Cyan / Turquoise Floor Illumination Ring (Matches Reference T13 Exactly) */}
      {(isSelected || isInvalidDrag) && (
        <div
          aria-hidden="true"
          className="absolute inset-0 flex items-center justify-center"
          style={{
            transform: isRect ? "scale(1.05, 1.02)" : "scale(1.08, 1.02)",
          }}
        >
          {/* Outer luminous cyan halo ring on floor */}
          <div
            className={isRect ? "w-[92%] h-[92%] rounded-3xl" : "w-[94%] h-[90%] rounded-full"}
            style={{
              border: isInvalidDrag
                ? "2.5px solid #F87171"
                : "2.5px solid rgba(56, 224, 255, 0.96)",
              background: isInvalidDrag
                ? "radial-gradient(ellipse at center, rgba(239,68,68,0.28) 0%, rgba(239,68,68,0.08) 65%, transparent 100%)"
                : "radial-gradient(ellipse at center, rgba(34,211,238,0.32) 0%, rgba(14,165,233,0.12) 62%, rgba(6,182,212,0.02) 100%)",
              boxShadow: isInvalidDrag
                ? "0 0 20px rgba(239,68,68,0.72), inset 0 0 14px rgba(239,68,68,0.35)"
                : "0 0 22px rgba(34,211,238,0.85), 0 0 6px rgba(125,211,252,0.9), inset 0 0 16px rgba(56,189,248,0.42)",
            }}
          />
        </div>
      )}

      {/* Subtle Hover Ring on Non-Selected Tables */}
      {isHovered && !isSelected && !isInvalidDrag && (
        <div
          aria-hidden="true"
          className={`absolute ${isRect ? "w-[86%] h-[88%] rounded-2xl" : "w-[88%] h-[84%] rounded-full"}`}
          style={{
            border: "1.5px solid rgba(255,255,255,0.68)",
            boxShadow: "0 0 14px rgba(255,255,255,0.28)",
          }}
        />
      )}

      {/* High-Craft 3D Isometric SVG Furniture Unit */}
      <svg
        viewBox={isRect ? "0 0 100 140" : "0 0 120 112"}
        className="w-full h-full overflow-visible"
        style={{
          transform: `rotate(${rotation}deg)`,
          transition: isDragging ? "none" : "transform 220ms cubic-bezier(0.16, 1, 0.3, 1)",
        }}
        aria-hidden="true"
      >
        <defs>
          {/* Warm Natural Oak Wood Tabletop Gradient */}
          <radialGradient id={`wood-top-${uid}`} cx="36%" cy="30%" r="72%">
            <stop offset="0%" stopColor="#EFD1A7" />
            <stop offset="48%" stopColor="#DEB580" />
            <stop offset="86%" stopColor="#C7965E" />
            <stop offset="100%" stopColor="#B38049" />
          </radialGradient>
          <linearGradient id={`wood-rim-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#B8834B" />
            <stop offset="100%" stopColor="#7C5128" />
          </linearGradient>
          <linearGradient id={`wood-rect-${uid}`} x1="15%" y1="5%" x2="85%" y2="95%">
            <stop offset="0%" stopColor="#EED1A8" />
            <stop offset="50%" stopColor="#DAB17B" />
            <stop offset="100%" stopColor="#C19058" />
          </linearGradient>
          {/* PlayPause Navy-Blue Chair Upholstery */}
          <radialGradient id={`chair-blue-seat-${uid}`} cx="40%" cy="35%" r="65%">
            <stop offset="0%" stopColor="#3B79B0" />
            <stop offset="65%" stopColor="#265A8A" />
            <stop offset="100%" stopColor="#1B4369" />
          </radialGradient>
          <linearGradient id={`chair-blue-back-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#4685BE" />
            <stop offset="55%" stopColor="#265B8C" />
            <stop offset="100%" stopColor="#193E63" />
          </linearGradient>
          {/* PlayPause Warm Taupe-Grey Chair Upholstery */}
          <radialGradient id={`chair-grey-seat-${uid}`} cx="40%" cy="35%" r="65%">
            <stop offset="0%" stopColor="#B1ABA6" />
            <stop offset="65%" stopColor="#8F8A86" />
            <stop offset="100%" stopColor="#6D6966" />
          </radialGradient>
          <linearGradient id={`chair-grey-back-${uid}`} x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stopColor="#BDB8B3" />
            <stop offset="55%" stopColor="#8E8985" />
            <stop offset="100%" stopColor="#6A6663" />
          </linearGradient>
        </defs>

        {/* When seats < 4 on a default slot, blend a soft warm-oak base beneath the reduced chairs */}
        {isDefaultSlot && seats < 4 && (
          <ellipse
            cx={isRect ? 50 : 60}
            cy={isRect ? 70 : 56}
            rx={isRect ? 46 : 56}
            ry={isRect ? 62 : 50}
            fill="#C58B56"
            opacity="0.92"
          />
        )}

        {/* Dynamic 3D Chairs Layer (Behind Tabletop) */}
        {chairs.map((chair, idx) => (
          <Chair3D
            key={`${uid}-c-${idx}`}
            x={chair.x}
            y={chair.y}
            angleDeg={chair.angleDeg}
            color={chair.color}
            uid={uid}
          />
        ))}

        {/* Tabletop Geometry: Round vs Rectangular / Booth */}
        {isRect ? (
          <g>
            {/* Floor / pedestal shadow */}
            {renderFullFurniture && (
              <rect
                x="28"
                y="24"
                width="48"
                height="96"
                rx="6"
                fill="rgba(22, 14, 7, 0.34)"
              />
            )}
            {/* 3D Tabletop Thickness Rim */}
            <rect
              x="26"
              y="22"
              width="48"
              height="96"
              rx="4.5"
              fill={`url(#wood-rim-${uid})`}
            />
            {/* Clean Oak Rectangular Tabletop (Covers Legacy Printed "16" Discs Completely) */}
            <rect
              x="26"
              y="18.5"
              width="48"
              height="95"
              rx="4"
              fill={`url(#wood-rect-${uid})`}
              stroke="rgba(128, 84, 42, 0.65)"
              strokeWidth="1.2"
            />
            {/* Subtle wood grain lines */}
            <line x1="34" y1="21" x2="34" y2="111" stroke="rgba(145, 92, 42, 0.16)" strokeWidth="1" />
            <line x1="45" y1="21" x2="45" y2="111" stroke="rgba(145, 92, 42, 0.12)" strokeWidth="1.2" />
            <line x1="57" y1="21" x2="57" y2="111" stroke="rgba(145, 92, 42, 0.14)" strokeWidth="1" />
            <line x1="66" y1="21" x2="66" y2="111" stroke="rgba(255, 240, 215, 0.22)" strokeWidth="1" />
            {/* Inner bevel highlight */}
            <rect
              x="27.5"
              y="20"
              width="45"
              height="92"
              rx="3"
              fill="none"
              stroke="rgba(255, 246, 228, 0.45)"
              strokeWidth="0.85"
            />
            {/* Selected soft cyan tint sheen */}
            {isSelected && (
              <rect
                x="26"
                y="18.5"
                width="48"
                height="95"
                rx="4"
                fill="rgba(56, 189, 248, 0.14)"
                stroke="rgba(125, 211, 252, 0.8)"
                strokeWidth="1.3"
              />
            )}

          </g>
        ) : (
          <g>
            {/* Floor shadow beneath round table when independent */}
            {renderFullFurniture && (
              <ellipse cx="60" cy="61" rx="33" ry="28.5" fill="rgba(22, 14, 7, 0.34)" />
            )}
            {/* 3D Round Tabletop Thickness Rim */}
            <ellipse
              cx="60"
              cy="58.5"
              rx="31.5"
              ry="26.8"
              fill={`url(#wood-rim-${uid})`}
            />
            {/* Clean Beveled Oak Round Tabletop (Covers Old Blue Printed Disc 100% Cleanly) */}
            <ellipse
              cx="60"
              cy="55.2"
              rx="31.2"
              ry="26.2"
              fill={`url(#wood-top-${uid})`}
              stroke="rgba(130, 86, 44, 0.62)"
              strokeWidth="1.2"
            />
            {/* Subtle wood grain arcs */}
            <path
              d="M 35 50 Q 60 44 85 50"
              fill="none"
              stroke="rgba(148, 96, 44, 0.15)"
              strokeWidth="1.1"
            />
            <path
              d="M 33 58 Q 60 53 87 58"
              fill="none"
              stroke="rgba(148, 96, 44, 0.13)"
              strokeWidth="1"
            />
            <path
              d="M 38 66 Q 60 62 82 66"
              fill="none"
              stroke="rgba(148, 96, 44, 0.12)"
              strokeWidth="1"
            />
            {/* Specular inner rim bevel */}
            <ellipse
              cx="60"
              cy="54.8"
              rx="29.4"
              ry="24.4"
              fill="none"
              stroke="rgba(255, 246, 230, 0.48)"
              strokeWidth="0.9"
            />
            {/* Selected soft cyan tint sheen */}
            {isSelected && (
              <ellipse
                cx="60"
                cy="55.2"
                rx="31.2"
                ry="26.2"
                fill="rgba(56, 189, 248, 0.14)"
                stroke="rgba(125, 211, 252, 0.82)"
                strokeWidth="1.4"
              />
            )}

          </g>
        )}
      </svg>
    </div>
  );
};

export default Cafe3DTableObject;
