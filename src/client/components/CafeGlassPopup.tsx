import React, { useEffect } from "react";
import { X } from "lucide-react";

export interface CafeGlassPopupProps {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  icon?: React.ReactNode;
  headerExtra?: React.ReactNode;
  size?: "invoice" | "sm" | "md" | "lg" | "xl" | "full";
  zIndex?: number;
  dir?: "rtl" | "ltr";
  ariaLabel?: string;
  footer?: React.ReactNode;
  bodyClassName?: string;
  closeOnBackdrop?: boolean;
  closeOnEsc?: boolean;
  children: React.ReactNode;
}

const SIZE_CLASSES: Record<NonNullable<CafeGlassPopupProps["size"]>, string> = {
  invoice: "pp-glass-popup-invoice",
  sm: "pp-glass-popup-sm",
  md: "pp-glass-popup-md",
  lg: "pp-glass-popup-lg",
  xl: "pp-glass-popup-xl",
  full: "pp-glass-popup-full",
};

/**
 * Animated floating glassmorphism popup window for the Café POS.
 * - Preserves the underlying 3D café floorplan and active table state
 * - Supports ESC dismissal, outside-click dismissal, and nested popup stacking
 * - Stops interior pointer/click propagation so parent popups never close accidentally
 */
export const CafeGlassPopup: React.FC<CafeGlassPopupProps> = ({
  open,
  onClose,
  title,
  subtitle,
  icon,
  headerExtra,
  size = "lg",
  zIndex = 120,
  dir = "rtl",
  ariaLabel,
  footer,
  bodyClassName = "",
  closeOnBackdrop = true,
  closeOnEsc = true,
  children,
}) => {
  useEffect(() => {
    if (!open || !closeOnEsc) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [open, closeOnEsc, onClose]);

  if (!open) return null;

  return (
    <div
      className="pp-glass-popup-backdrop"
      style={{ zIndex }}
      dir={dir}
      role="presentation"
      onClick={(e) => {
        if (closeOnBackdrop && e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <section
        className={`pp-glass-popup-card ${SIZE_CLASSES[size]}`}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <header className="pp-glass-popup-header">
          <div className="pp-glass-popup-title-wrap">
            {icon && (
              <span className="pp-glass-popup-icon" aria-hidden="true">
                {icon}
              </span>
            )}
            <div className="pp-glass-popup-heading-text">
              <h2>{title}</h2>
              {subtitle && <p>{subtitle}</p>}
            </div>
          </div>
          <div className="pp-glass-popup-header-actions">
            {headerExtra}
            <button
              type="button"
              className="pp-glass-popup-close"
              onClick={onClose}
              aria-label={dir === "rtl" ? "إغلاق" : "Close"}
              title={dir === "rtl" ? "إغلاق (Esc)" : "Close (Esc)"}
            >
              <X size={18} strokeWidth={2.4} />
            </button>
          </div>
        </header>

        <div className={`pp-glass-popup-body ${bodyClassName}`}>{children}</div>

        {footer && <footer className="pp-glass-popup-footer">{footer}</footer>}
      </section>
    </div>
  );
};

export default CafeGlassPopup;
